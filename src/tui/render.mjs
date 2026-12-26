import os from 'node:os';
import path from 'node:path';
import { getProjectLabel, isSameProjectScope } from '../project.mjs';
import { stripControlChars } from '../protocol.mjs';
import { approvalLines } from '../session/approval-request.mjs'
import { PACKAGE_VERSION } from '../version.mjs';

const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const GRAPHEME_SEG = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function stripAnsi(str) {
  return String(str ?? '').replace(ANSI_RE, '');
}

function isZeroWidthCodePoint(cp) {
  return (
    cp === 0 ||
    cp < 0x20 ||
    (cp >= 0x7f && cp < 0xa0) ||
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x200b && cp <= 0x200f) ||
    (cp >= 0x202a && cp <= 0x202e) ||
    (cp >= 0x2060 && cp <= 0x206f) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    cp === 0xfeff
  );
}

function isWideCodePoint(cp) {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    cp === 0x2329 ||
    cp === 0x232a ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3041 && cp <= 0x33ff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0xa4cf) ||
    (cp >= 0xa960 && cp <= 0xa97c) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe19) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff01 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  );
}

export function charWidth(grapheme) {
  if (!grapheme) return 0;
  let w = 0;
  for (const ch of grapheme) {
    const cp = ch.codePointAt(0);
    if (cp === undefined || isZeroWidthCodePoint(cp)) continue;
    w = Math.max(w, isWideCodePoint(cp) ? 2 : 1);
  }
  return w;
}

export function visualWidth(str) {
  const plain = stripAnsi(str);
  let total = 0;
  for (const { segment } of GRAPHEME_SEG.segment(plain)) {
    total += charWidth(segment);
  }
  return total;
}

// Every external string (peer name, summary, path, status text) reaches the screen through here before
// styling, so control characters are removed here.
export function truncateVisual(str, maxWidth, ellipsis = '...') {
  const plain = stripControlChars(str).replace(/\s+/g, ' ');
  if (maxWidth <= 0) return '';
  if (visualWidth(plain) <= maxWidth) return plain;

  const ellW = visualWidth(ellipsis);
  if (maxWidth <= ellW) {
    let out = '';
    let w = 0;
    for (const { segment } of GRAPHEME_SEG.segment(plain)) {
      const cw = charWidth(segment);
      if (w + cw > maxWidth) break;
      out += segment;
      w += cw;
    }
    return out;
  }

  const limit = maxWidth - ellW;
  let out = '';
  let w = 0;
  for (const { segment } of GRAPHEME_SEG.segment(plain)) {
    const cw = charWidth(segment);
    if (w + cw > limit) break;
    out += segment;
    w += cw;
  }
  return `${out.trimEnd()}${ellipsis}`;
}

export function padEndVisual(str, targetWidth) {
  const w = visualWidth(str);
  if (w >= targetWidth) return str;
  return `${str}${' '.repeat(targetWidth - w)}`;
}

export function padStartVisual(str, targetWidth) {
  const w = visualWidth(str);
  if (w >= targetWidth) return str;
  return `${' '.repeat(targetWidth - w)}${str}`;
}

export function formatRelativeAge(updatedMs, nowMs = Date.now()) {
  const ts = Number(updatedMs);
  if (!Number.isFinite(ts) || ts <= 978393600000) return '-';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay >= 365) return `${Math.floor(diffDay / 365)}y`;
  return `${diffDay}d`;
}

export function shortenHomePath(cwd, homeDir = os.homedir()) {
  if (!cwd) return '~';
  const resolved = path.resolve(cwd);
  const home = path.resolve(homeDir);
  if (resolved === home) return '~';
  if (resolved.startsWith(`${home}${path.sep}`)) {
    return `~${resolved.slice(home.length)}`;
  }
  return resolved;
}

const STATE_RANK = {
  needs_input: 0,
  working: 1,
  error: 2,
  unknown: 3,
  done: 4,
  stopped: 5,
};

export function groupPeersForView(peers = [], { homeDir = os.homedir(), priorityCwd = null } = {}) {
  const byCwd = new Map();
  for (const peer of peers) {
    const label = shortenHomePath(peer.cwd, homeDir);
    let group = byCwd.get(label);
    if (!group) {
      group = {
        label,
        sampleCwd: peer.cwd || null,
        isPriority: Boolean(priorityCwd && peer.cwd && isSameProjectScope(peer.cwd, priorityCwd)),
        peers: [],
        maxUpdated: 0,
        hasActive: false,
      };
      byCwd.set(label, group);
    }
    group.peers.push(peer);
    if (!group.isPriority && priorityCwd && peer.cwd && isSameProjectScope(peer.cwd, priorityCwd)) {
      group.isPriority = true;
    }
    if ((peer.updated_ms || 0) > group.maxUpdated) {
      group.maxUpdated = peer.updated_ms || 0;
    }
    if (peer.display_state !== 'stopped') {
      group.hasActive = true;
    }
  }

  const groups = [...byCwd.values()].sort((a, b) => {
    if (a.isPriority !== b.isPriority) return a.isPriority ? -1 : 1;
    if (a.hasActive !== b.hasActive) return a.hasActive ? -1 : 1;
    if (b.maxUpdated !== a.maxUpdated) return b.maxUpdated - a.maxUpdated;
    return a.label.localeCompare(b.label);
  });

  const flatRows = [];
  for (const g of groups) {
    g.peers.sort((a, b) => {
      const ra = STATE_RANK[a.display_state] ?? 9;
      const rb = STATE_RANK[b.display_state] ?? 9;
      if (ra !== rb) return ra - rb;
      if ((b.updated_ms || 0) !== (a.updated_ms || 0)) {
        return (b.updated_ms || 0) - (a.updated_ms || 0);
      }
      return String(a.name || '').localeCompare(String(b.name || ''));
    });
    for (const peer of g.peers) {
      flatRows.push(peer);
    }
  }

  return { groups, flatRows };
}

function makeStyle(color) {
  const wrap = (code) => (txt) => (color ? `\x1b[${code}m${txt}\x1b[0m` : txt);
  return {
    bold: wrap('1'),
    dim: wrap('2'),
    green: wrap('32'),
    yellow: wrap('33'),
    blue: wrap('34'),
    magenta: wrap('35'),
    cyan: wrap('36'),
    white: wrap('97'),
    gray: wrap('90'),
    red: wrap('31'),
    bgSelected: (txt) => {
      if (!color) return txt;
      // Re-apply selection background after any inner ANSI reset so highlight spans the entire row
      return `\x1b[48;5;238m${String(txt).replace(/\x1b\[0m/g, '\x1b[0m\x1b[48;5;238m')}\x1b[0m`;
    },
  };
}

// Badge text: the runtime, or for a registered custom peer the engine it reported (claude-peer).
function badgeText(peer) {
  const label = peer.runtime === 'custom' && peer.engine ? peer.engine : peer.runtime;
  return peer.origin === 'spawned' ? `[${label}+]` : `[${label}]`;
}

// peer 행의 provider · model · effort 열(그 peer 의 model 요청을 처리한 곳과 설정). 기록이 없는 값은 "-" 다.
// 세 열은 화면의 모든 peer 에서 가장 긴 값에 맞춰 폭을 정하되, 값 하나가 요약 열을 다 차지하지 않게 max 를 둔다
const MODEL_COLUMNS = [
  { key: 'provider', max: 16, min: 4 },
  { key: 'model', max: 22, min: 4 },
  { key: 'effort', max: 6, min: 3 },
]
// 터미널이 좁아도 요약 열에 남기는 칸 수
const MIN_SUMMARY_WIDTH = 8

// budget: 세 열과 열 사이 공백이 쓸 수 있는 칸 수. 모자라면 provider · model 가운데 넓은 쪽부터 한 칸씩 줄이고,
// 둘 다 min 이면 effort 를 줄인다. 행이 터미널 폭을 넘으면 터미널이 줄을 바꿔 화면이 밀리기 때문이다.
// 세 열을 min 으로 줄여도 들어가지 않는 폭이면 null 을 돌려주고, 그 프레임은 세 열을 그리지 않는다
const modelColumnWidths = (peers, budget) => {
  const minTotal = MODEL_COLUMNS.reduce((sum, { min }) => sum + min, 0) + MODEL_COLUMNS.length - 1
  if (budget < minTotal) return null
  const widths = MODEL_COLUMNS.map(({ key, max }) => Math.min(max, Math.max(1, ...peers.map((peer) => visualWidth(peer[key] || '-')))))
  const shrinkable = (index) => widths[index] > MODEL_COLUMNS[index].min
  let excess = widths.reduce((sum, width) => sum + width, 0) + widths.length - 1 - budget
  while (excess > 0) {
    const wide = [0, 1].filter(shrinkable).sort((a, b) => widths[b] - widths[a])
    const index = wide.length > 0 ? wide[0] : shrinkable(2) ? 2 : null
    if (index == null) break
    widths[index] -= 1
    excess -= 1
  }
  return widths
}

const formatModelCells = (peer, widths) =>
  MODEL_COLUMNS.map(({ key }, index) => padEndVisual(truncateVisual(peer[key] || '-', widths[index]), widths[index])).join(' ')

function formatBadge(peer, S, width) {
  const padded = padEndVisual(badgeText(peer), width);
  switch (peer.runtime) {
    case 'cc':
      return S.yellow(padded);
    case 'agy':
      return S.cyan(padded);
    case 'codex':
      return S.green(padded);
    // claude-peer 카드 세션의 행은 broker 에 등록한 claude-peer(custom, 배지는 engine 값)와 같은 배지 글자라 같은 색이다
    case 'custom':
    case 'claude-peer':
      return S.magenta(padded);
    default:
      return S.gray(padded);
  }
}

function formatGlyphAndState(peer, S) {
  switch (peer.display_state) {
    case 'working':
      return {
        glyph: S.white('*'),
        label: S.bold(S.white(padEndVisual('Working', 11))),
      };
    case 'needs_input':
      return {
        glyph: S.yellow('*'),
        label: S.bold(S.yellow(padEndVisual('Needs input', 11))),
      };
    case 'error':
      return {
        glyph: S.bold(S.red('!')),
        label: S.bold(S.red(padEndVisual('Error', 11))),
      };
    // 등록한 컴퓨터에 띄운 카드 세션의 상태를 지금 확인할 수 없다
    case 'unknown':
      return {
        glyph: S.yellow('?'),
        label: S.yellow(padEndVisual('Unknown', 11)),
      };
    case 'done':
      return {
        glyph: S.green('•'),
        label: S.green(padEndVisual('Done', 11)),
      };
    default:
      return {
        glyph: S.gray('•'),
        label: S.gray(padEndVisual('Stopped', 11)),
      };
  }
}

// 한 줄을 화면 폭마다 나눈다. 승인하기 전에 전부 읽어야 하는 글이라 자르지 않는다
const wrapVisual = (text, width) => {
  const lines = ['']
  for (const { segment } of GRAPHEME_SEG.segment(text)) {
    if (visualWidth(lines.at(-1) + segment) > width) lines.push('')
    lines[lines.length - 1] += segment
  }
  return lines
}

// [w] 가 여는 승인 요청의 화면. state.approvalView 는 { id, scroll } 이다. 끝까지 보여 준 뒤에만 승인할 수 있다(canApprove)
const renderApproval = (approval, { scroll, total, cols, budget, S }) => {
  const lines = approvalLines(approval).flatMap((line) => wrapVisual(line, cols))
  const maxScroll = Math.max(0, lines.length - budget)
  const top = Math.min(Math.max(0, scroll), maxScroll)
  const canApprove = top == maxScroll
  const position = lines.length > budget ? `  lines ${top + 1}-${Math.min(top + budget, lines.length)} of ${lines.length}` : ''
  return {
    bodyLines: lines.slice(top, top + budget),
    view: { id: approval.id, scroll: top, canApprove },
    footerLines: [
      S.bold(S.yellow(truncateVisual(`${approval.id}${total > 1 ? ` (${total} waiting)` : ''}${position}`, cols))),
      S.bold(S.yellow(truncateVisual(`${canApprove ? '[Shift+Y] Approve once' : '[j] Read to the end to approve'}  [Shift+N] Deny  [j/k] Scroll  [w] Next request  [Esc] Close`, cols))),
    ],
  }
}

export function renderFrame(
  state = {},
  {
    width = 100,
    height = 30,
    color = true,
    compact = false,
    nowMs = Date.now(),
    homeDir = os.homedir(),
    version = PACKAGE_VERSION,
  } = {},
) {
  const cols = Math.max(56, Number(width) || 100);
  const rows = Math.max(10, Number(height) || 30);
  const S = makeStyle(color);

  const peers = Array.isArray(state.peers) ? state.peers : [];
  const counts = state.counts || {
    needs_input: 0,
    working: 0,
    done: 0,
    error: 0,
    stopped: 0,
    spawned: 0,
    total: peers.length,
  };
  const runtimeFilter = state.runtimeFilter || 'all';
  const hideStopped = Boolean(state.hideStopped);
  const activeWorkflows = Number(state.activeWorkflows || 0);
  const daemonOnline = Boolean(state.daemon);
  const scopeMode = state.scopeMode === 'project' && state.projectCwd ? 'project' : 'all';
  const projectLabel = state.projectCwd ? getProjectLabel(state.projectCwd) : null;

  // Header lines (3 lines)
  const wfLabel = activeWorkflows === 1 ? '1 workflow' : `${activeWorkflows} workflows`;
  const titleLeft = `${S.bold(S.white(`peer-bridge v${version}`))}  ${
    daemonOnline ? S.green('daemon online') : S.gray('host-only mode')
  }${activeWorkflows > 0 ? S.cyan(` · ${wfLabel}`) : ''}`;
  const scopeTag =
    scopeMode === 'project' && projectLabel
      ? `project: ${truncateVisual(projectLabel, cols >= 84 ? 22 : 12)}`
      : cols >= 72
        ? 'all projects'
        : 'all';
  const filterTags = `[${scopeTag} · ${runtimeFilter}${hideStopped ? ' · active' : ''}]`;
  const titleGap = Math.max(1, cols - visualWidth(titleLeft) - visualWidth(filterTags));
  const header1 = `${titleLeft}${' '.repeat(titleGap)}${S.dim(filterTags)}`;

  const approvals = state.approvals ?? []
  const countParts = [
    ...(approvals.length ? [S.bold(S.yellow(`${approvals.length} awaiting approval`))] : []),
    counts.needs_input > 0
      ? S.yellow(`${counts.needs_input} awaiting input`)
      : S.dim(`${counts.needs_input} awaiting input`),
    counts.working > 0 ? S.white(`${counts.working} working`) : S.dim(`${counts.working} working`),
    S.dim(`${counts.done} completed`),
  ];
  if (counts.error > 0) {
    countParts.push(S.bold(S.red(`${counts.error} error`)));
  }
  countParts.push(S.dim(`${counts.stopped} stopped`));
  if (counts.spawned > 0) {
    countParts.push(S.cyan(`${counts.spawned} spawned`));
  }
  const header2 = countParts.join(S.dim(' · '));

  const { groups, flatRows } = groupPeersForView(peers, {
    homeDir,
    priorityCwd: scopeMode === 'all' ? state.projectCwd || null : null,
  });
  const selectedIndex =
    flatRows.length === 0
      ? -1
      : Math.max(0, Math.min(Number(state.selectedIndex ?? 0), flatRows.length - 1));

  // Build display lines (group headers + peer rows)
  const displayItems = [];
  let peerIdx = 0;
  const badgeWidth = Math.max(9, ...peers.map((p) => visualWidth(badgeText(p))));
  const nameColWidth = cols >= 96 ? 18 : 14;
  // 행에서 세 열을 뺀 고정 칸: "<c> <g> <badge> <name> <state(11)> " 와 " · " 와 " <age(4)>"
  const rowFixedWidth = 1 + 1 + 1 + 1 + badgeWidth + 1 + nameColWidth + 1 + 11 + 1 + 3 + 1 + 4
  const modelWidths = modelColumnWidths(peers, cols - rowFixedWidth - MIN_SUMMARY_WIDTH)
  // 상태 열 뒤의 공백 한 칸과 세 열. 세 열을 그리지 않는 프레임은 0 이다
  const modelBlockWidth = modelWidths ? modelWidths.reduce((sum, width) => sum + width, 0) + modelWidths.length : 0
  for (let gIdx = 0; gIdx < groups.length; gIdx++) {
    const group = groups[gIdx];
    if (gIdx > 0) {
      displayItems.push({ kind: 'blank', text: '' });
    }
    displayItems.push({
      kind: 'group',
      text: S.dim(truncateVisual(group.label, cols)),
    });

    for (const peer of group.peers) {
      const idx = peerIdx++;
      const isSelected = idx === selectedIndex;
      const cursor = isSelected ? S.bold(S.white('>')) : ' ';
      const { glyph, label: stateLabel } = formatGlyphAndState(peer, S);
      const badge = formatBadge(peer, S, badgeWidth);
      const nameStr = padEndVisual(truncateVisual(peer.name || 'peer', nameColWidth), nameColWidth);
      const styledName =
        peer.display_state === 'stopped' ? S.gray(nameStr) : isSelected ? S.bold(S.white(nameStr)) : nameStr;
      const ageRaw = formatRelativeAge(peer.updated_ms, nowMs);
      const ageColWidth = Math.max(4, visualWidth(ageRaw));
      const ageStr = padStartVisual(ageRaw, ageColWidth);
      const styledAge = S.dim(ageStr);

      // Layout: "<c> <g> <badge(badgeWidth)> <name(nameColWidth)> <state(11)> <provider> <model> <effort> · <summary> <age(ageColWidth)>"
      // 한 peer 가 한 줄이다. 터미널이 좁으면 요약 열이 줄어든다(최소 4칸)
      const prefixPlainWidth = 1 + 1 + 1 + 1 + badgeWidth + 1 + nameColWidth + 1 + 11 + modelBlockWidth + 3;
      const suffixPlainWidth = 1 + ageColWidth;
      const availSummary = Math.max(4, cols - prefixPlainWidth - suffixPlainWidth);
      const rawSummary = peer.summary || (peer.display_state === 'stopped' ? 'stopped' : '');
      const sepChar = rawSummary ? S.dim('·') : ' ';
      const summaryClipped = padEndVisual(truncateVisual(rawSummary, availSummary), availSummary);
      const styledSummary =
        peer.display_state === 'error'
          ? S.red(summaryClipped)
          : peer.display_state === 'stopped'
            ? S.gray(summaryClipped)
            : isSelected
              ? S.white(summaryClipped)
              : S.dim(summaryClipped);

      const modelCells = modelWidths ? formatModelCells(peer, modelWidths) : ''
      const styledModel =
        peer.display_state == 'stopped' ? S.gray(modelCells) : isSelected ? S.white(modelCells) : S.dim(modelCells)
      const modelBlock = modelWidths ? ` ${styledModel}` : ''

      const rowBody = `${cursor} ${glyph} ${badge} ${styledName} ${stateLabel}${modelBlock} ${sepChar} ${styledSummary} ${styledAge}`;
      displayItems.push({
        kind: 'peer',
        peerIndex: idx,
        text: isSelected ? S.bgSelected(rowBody) : rowBody,
      });
      // Second line, only when the worker wrote to stderr: its last line (warnings the CLI writes nowhere else).
      const stderrLast = peer.stderr_lines?.at(-1);
      if (stderrLast) {
        const stderrLine = padEndVisual(`    ${truncateVisual(`stderr ${stderrLast}`, cols - 4)}`, cols);
        displayItems.push({
          kind: 'peer-stderr',
          peerIndex: idx,
          text: isSelected ? S.bgSelected(S.yellow(stderrLine)) : S.yellow(stderrLine),
        });
      }
    }
  }

  // Footer takes 2 lines (status/confirm + keybind hints)
  const footerLines = [];
  if (state.confirmDeletion) {
    const p = state.confirmDeletion.plan.peer;
    const lines = state.confirmDeletion.lines;
    const archive = state.confirmDeletion.plan.action == 'archive';
    const external = p.origin !== 'spawned';
    const live = p.display_state !== 'stopped';
    const what = archive
      ? `Archive card session ${p.handle}`
      : external
        ? `${live ? 'Force stop & permanently delete' : 'Permanently delete'} external session ${p.handle}`
        : `${live ? 'Stop & delete' : 'Delete'} spawned worker ${p.handle}`;
    const paint = external && live && !archive ? S.red : S.yellow;
    footerLines.push(S.bold(paint(truncateVisual(`${what}: ${lines.length} step(s)`, cols))));
    const shown = lines.slice(0, 8);
    for (const line of shown) footerLines.push(truncateVisual(`  - ${line}`, cols));
    if (lines.length > shown.length) {
      footerLines.push(truncateVisual(`  … ${lines.length - shown.length} more step(s)`, cols));
    }
    const confirmKey = archive ? '[Shift+Y] Archive  [any other key] Cancel' : '[Shift+Y] Delete permanently  [any other key] Cancel';
    footerLines.push(S.bold(paint(truncateVisual(confirmKey, cols))));
  } else if (state.statusMessage?.text) {
    const lvl = state.statusMessage.level || 'info';
    const txt = truncateVisual(state.statusMessage.text, cols);
    footerLines.push(
      lvl === 'warn' ? S.yellow(txt) : lvl === 'error' ? S.red(txt) : S.green(txt),
    );
  } else {
    footerLines.push(approvals.length ? S.yellow(truncateVisual(`[w] Review ${approvals.length} request(s) waiting for approval`, cols)) : '');
  }
  const ageToggleLabel = hideStopped ? '[a] +History' : '[a] Active only';
  const keyHints =
    cols >= 122
      ? `[↑/↓,j/k] Navigate  [c/Enter] Copy cmd  [x] Delete/Archive  [p] Project/All  [f] Runtime  ${ageToggleLabel}  [r] Refresh  [q] Quit`
      : '[j/k] Move [c] Copy [x] Delete/Archive [p] Project/All [f] Runtime [a] History [r] Refresh [q] Quit';
  footerLines.push(S.dim(truncateVisual(keyHints, cols)));

  // Viewport slicing
  const headerLines = [header1, header2, ''];
  const viewed = approvals.find(({ id }) => id == state.approvalView?.id)
  if (viewed && !compact) {
    const budget = Math.max(1, rows - headerLines.length - 2)
    const { bodyLines, view, footerLines: approvalFooter } = renderApproval(viewed, { scroll: state.approvalView.scroll, total: approvals.length, cols, budget, S })
    const padding = Array(Math.max(0, budget - bodyLines.length)).fill('')
    return { lines: [...headerLines, ...bodyLines, ...padding, ...approvalFooter], flatRows, selectedIndex, approvalView: view }
  }
  const bodyBudget = Math.max(1, rows - headerLines.length - footerLines.length);

  const emptyMessage =
    scopeMode === 'project' && projectLabel
      ? `  No peers in project "${projectLabel}". (Press [p] or pass --all to view all projects)`
      : '  No peers to display. (p: project/all · f: runtime · a: toggle stopped)';

  let bodyLines = [];
  if (displayItems.length === 0) {
    bodyLines = [S.dim(truncateVisual(emptyMessage, cols))];
  } else {
    const selectedLineIdx = displayItems.findIndex(
      (it) => it.kind === 'peer' && it.peerIndex === selectedIndex,
    );
    let scrollOffset = Math.max(0, Number(state.scrollOffset ?? 0));
    if (selectedLineIdx >= 0) {
      // Keep group header visible when first item in group is selected
      const desiredTop =
        selectedLineIdx > 0 && displayItems[selectedLineIdx - 1]?.kind === 'group'
          ? selectedLineIdx - 1
          : selectedLineIdx;
      // The selected peer takes two lines, three with a stderr line. When more lines follow it,
      // the last body line shows "↓ N more", so the peer's lines must end one line above it.
      let blockEnd = selectedLineIdx;
      while (displayItems[blockEnd + 1]?.kind.startsWith('peer-') && displayItems[blockEnd + 1].peerIndex === selectedIndex) {
        blockEnd += 1;
      }
      const bottomRoom = bodyBudget - (blockEnd < displayItems.length - 1 ? 1 : 0);
      if (desiredTop < scrollOffset) {
        scrollOffset = desiredTop;
      } else if (blockEnd >= scrollOffset + bottomRoom) {
        scrollOffset = blockEnd - bottomRoom + 1;
      }
    }
    const maxScroll = Math.max(0, displayItems.length - bodyBudget);
    scrollOffset = Math.min(scrollOffset, maxScroll);

    bodyLines = displayItems.slice(scrollOffset, scrollOffset + bodyBudget).map((it) => it.text);
    const hiddenAbove = scrollOffset;
    const hiddenBelow = Math.max(0, displayItems.length - (scrollOffset + bodyBudget));
    if (hiddenAbove > 0 && bodyLines.length > 0) {
      bodyLines[0] = S.dim(`↑ ${hiddenAbove} more`);
    }
    if (hiddenBelow > 0 && bodyLines.length > 1) {
      bodyLines[bodyLines.length - 1] = S.dim(`↓ ${hiddenBelow} more`);
    }
  }

  if (compact) {
    const body = displayItems.length
      ? displayItems.map((it) => it.text)
      : [S.dim(truncateVisual(emptyMessage, cols))];
    return {
      lines: [...headerLines, ...body, '', footerLines[footerLines.length - 1]],
      flatRows,
      selectedIndex,
    };
  }

  while (bodyLines.length < bodyBudget) {
    bodyLines.push('');
  }

  return {
    lines: [...headerLines, ...bodyLines, ...footerLines],
    flatRows,
    selectedIndex,
  };
}
