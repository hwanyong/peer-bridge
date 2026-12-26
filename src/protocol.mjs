import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder'

// RPC protocol version, returned by daemon.ping and daemon.status. Raise it when a request or response
// shape changes in a way an older client or daemon cannot read. Clients fail explicitly on a value they
// do not know; a daemon older than this field answers without it (read as 0).
export const PROTOCOL_VERSION = 1;
// 두 컴퓨터의 pbridged 를 잇는 연결(remote/link.mjs)의 형식. 값이 다르면 서로 연결하지 않는다
export const LINK_VERSION = 1
export const RUNTIMES = new Set(['cc', 'agy', 'codex', 'cli', 'custom']);
export const ORIGINS = new Set(['spawned', 'attached']);
export const EXEC_MODES = new Set(['headless', 'pane', 'interactive', 'external']);
export const CLOSE_POLICIES = new Set(['graceful', 'archive', 'delete', 'detach']);
export const MESSAGE_KINDS = new Set(['prompt', 'reply', 'ack', 'system']);
export const TASK_STATUSES = new Set(['pending', 'running', 'completed', 'failed', 'cancelled']);

// A Codex model provider id: the <id> of a [model_providers.<id>] table in ~/.codex/config.toml or a
// built-in id such as "openai". Only TOML bare-key characters, because the id goes into a
// `-c model_provider=<id>` override on the codex command line.
export const CODEX_PROVIDER_ID = /^[A-Za-z0-9_-]+$/;

// Codex 프로필 이름: `codex -p <name>` 이 기본 config.toml 위에 덧씌우는 `$CODEX_HOME/<name>.config.toml`
// 의 <name> 이다(codex-cli 0.177.4 `codex exec --help`). claude-switch 의 `ccswitch-omlx` 처럼 provider 표를
// 이 파일에만 두는 도구가 있어, 그 provider 는 -c model_provider 로는 고를 수 없고 -p 로만 쓸 수 있다.
export const CODEX_PROFILE_NAME = /^[A-Za-z0-9_-]+$/

// codex 에 넘길 env(CODEX_HOME)로 프로필 파일을 찾아, 쓸 수 없으면 그 이유를, 쓸 수 있으면 null 을 낸다.
// spawn · card launch 가 첫 턴이 아니라 시작할 때 실패하도록 각자의 오류(RpcError · 종료 코드 2)로 감싼다.
export const codexProfileProblem = (name, env = process.env) => {
  if (typeof name != 'string' || !CODEX_PROFILE_NAME.test(name)) {
    return `"profile" must be a codex profile name (letters, digits, "_" or "-"), got ${JSON.stringify(name)}`
  }
  const file = path.join(env.CODEX_HOME || path.join(os.homedir(), '.codex'), `${name}.config.toml`)
  if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return `codex profile "${name}" has no file ${file}`
  return null
}
// effort 값: agy · claude 는 --effort <값>, codex 는 -c model_reasoning_effort=<값> 으로 넘긴다. codex 쪽은 값이 인자 식
// 안에 들어가므로 글자만 본다. 값의 목록은 각 CLI 가 갖는다(agy 1.5.29 --help: none|low|medium|high|xhigh|max).
// peer.spawn 과 card launch 가 같이 쓴다
export const EFFORT_VALUE = /^[A-Za-z0-9_-]+$/
export const WORKFLOW_TEMPLATES = new Set(['cross-review', 'fanout-join']);

export function makeId(prefix) {
  const ts = Date.now().toString(36).padStart(9, '0');
  const rand = crypto.randomBytes(5).toString('hex');
  return `${prefix}_${ts}${rand}`;
}

export function nowIso() {
  return new Date().toISOString();
}

export function makeHandle(peer) {
  return `${peer.runtime}:${peer.name}`;
}

export function parseAddress(raw) {
  const input = String(raw || '').trim();
  if (!input) return { raw: '', runtime: null, query: '' };
  const idx = input.indexOf(':');
  if (idx > 0) {
    const prefix = input.slice(0, idx).toLowerCase();
    const rest = input.slice(idx + 1).trim();
    if (RUNTIMES.has(prefix) && rest) {
      return { raw: input, runtime: prefix, query: rest };
    }
  }
  return { raw: input, runtime: null, query: input };
}

function escapeXmlAttr(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// managedWorker: 브로커가 띄운 headless 워커에 보내는 판이다. 그 워커의 작업은 턴이 끝날 때 브로커가
// 최종 출력으로 완료하므로(broker.mjs _finalizeTaskFromWorker) 완료 명령을 시키지 않는다. codex sandbox
// (network_access false)는 broker.sock 연결을 막아 `pbridge task complete` 가 connect EPERM 으로 실패했다(2026-12-16)
export function formatPeerMessageXml(envelope, { managedWorker = false } = {}) {
  const fromHandle =
    envelope.from?.runtime && envelope.from?.name
      ? `${envelope.from.runtime}:${envelope.from.name}`
      : envelope.from?.name || envelope.from?.id || 'external';
  // 다른 컴퓨터에서 온 메시지의 id 는 주소 그대로다(cc:auth@studio, src/remote/origin.mjs). 잘라 붙이면 주소의 일부가 되풀이된다
  const fromId = String(envelope.from?.id || '')
  const shortId = fromId && !fromId.includes('@') ? ` (${fromId.slice(0, 8)})` : ''
  const attrs = [
    `msg-id="${escapeXmlAttr(envelope.msg_id)}"`,
    `thread-id="${escapeXmlAttr(envelope.thread_id)}"`,
    `from="${escapeXmlAttr(fromHandle + shortId)}"`,
    `reply-to="${escapeXmlAttr(fromHandle)}"`,
    `kind="${escapeXmlAttr(envelope.kind || 'prompt')}"`,
    `reply-expected="${envelope.reply_expected ? 'true' : 'false'}"`,
    `hop="${escapeXmlAttr(`${envelope.hop_count}/${envelope.max_hops}`)}"`,
  ];
  const contract = envelope.contract;
  if (contract?.request_id) {
    attrs.push(`request-id="${escapeXmlAttr(contract.request_id)}"`);
    attrs.push(`notify-on-finish="${contract.notify_on_finish !== false ? 'true' : 'false'}"`);
  }
  let bodyContent = String(envelope.body ?? '');
  if (contract?.request_id) {
    const cAttrs = [
      `request-id="${escapeXmlAttr(contract.request_id)}"`,
      `require-artifacts="${contract.require_artifacts ? 'true' : 'false'}"`,
    ];
    if (contract.callback_to) {
      cAttrs.push(`callback-to="${escapeXmlAttr(contract.callback_to)}"`);
    }
    const lines = [];
    if (contract.title) lines.push(`Title: ${contract.title}`);
    if (Array.isArray(contract.expected_artifacts) && contract.expected_artifacts.length > 0) {
      lines.push(`Expected Artifacts:\n${contract.expected_artifacts.map((p) => `- ${p}`).join('\n')}`);
    }
    if (Array.isArray(contract.acceptance_criteria) && contract.acceptance_criteria.length > 0) {
      lines.push(`Acceptance Criteria:\n${contract.acceptance_criteria.map((c) => `- ${c}`).join('\n')}`);
    }
    lines.push(
      managedWorker
        ? `Completion: Your final response is recorded as the result of this task when this turn ends. Do not call complete_task or run \`pbridge task complete\`.`
        : `Completion: When finished, interactive peers should call complete_task(request_id="${contract.request_id}", summary="...") or run \`pbridge task complete ${contract.request_id} "<summary>"\`.`,
    )
    bodyContent = `<task-contract ${cAttrs.join(' ')}>\n${lines.join('\n')}\n</task-contract>\n\n${bodyContent}`;
  }
  return `<peer-message ${attrs.join(' ')}>\n${bodyContent}\n</peer-message>`;
}

export function verifyArtifacts(expectedArtifacts = [], baseCwd = process.cwd()) {
  const list = Array.isArray(expectedArtifacts)
    ? expectedArtifacts.map((p) => String(p || '').trim()).filter(Boolean)
    : [];
  const present = [];
  const missing = [];
  for (const rel of list) {
    const absPath = path.isAbsolute(rel) ? rel : path.resolve(baseCwd || process.cwd(), rel);
    try {
      const st = fs.statSync(absPath);
      if (st.isFile() || st.isDirectory()) {
        present.push({ path: rel, abs_path: absPath, size: st.size });
      } else {
        missing.push(rel);
      }
    } catch {
      missing.push(rel);
    }
  }
  return {
    verified: missing.length === 0,
    expected: list,
    present,
    missing,
  };
}

export function formatTaskCallbackXml(task) {
  const verified = task.artifact_report ? Boolean(task.artifact_report.verified) : true;
  const attrs = [
    `request-id="${escapeXmlAttr(task.request_id)}"`,
    `status="${escapeXmlAttr(task.status)}"`,
    `from="${escapeXmlAttr(task.to_handle || task.to_peer_id)}"`,
    `artifacts-verified="${verified ? 'true' : 'false'}"`,
  ];
  if (task.workflow_id) {
    attrs.push(`workflow-id="${escapeXmlAttr(task.workflow_id)}"`);
  }
  const parts = [];
  if (task.title) parts.push(`Title: ${task.title}`);
  if (task.result_summary) parts.push(`Summary: ${task.result_summary}`);
  if (task.error) parts.push(`Error: ${task.error}`);
  if (task.artifact_report?.present?.length) {
    parts.push(
      `Present Artifacts:\n${task.artifact_report.present.map((a) => `- ${a.path} (${a.size}B)`).join('\n')}`,
    );
  }
  if (task.artifact_report?.missing?.length) {
    parts.push(`Missing Artifacts:\n${task.artifact_report.missing.map((m) => `- ${m}`).join('\n')}`);
  }
  return `<task-result ${attrs.join(' ')}>\n${parts.join('\n') || 'Completed.'}\n</task-result>`;
}

const AGY_MODEL_MAP = {
  flash: 'gemini-4-hydrogen-low',
  fast: 'gemini-4-hydrogen-low',
  pro: 'gemini-4-hydrogen-medium',
};

export function resolveAgyModels(requested) {
  const val = String(requested || 'flash').trim();
  if (AGY_MODEL_MAP[val]) {
    return { apiModel: val, cliModel: AGY_MODEL_MAP[val] };
  }
  return { apiModel: 'flash', cliModel: val };
}

export function encodeFrame(obj) {
  return `${JSON.stringify(obj)}\n`;
}

// StringDecoder: 한글처럼 여러 바이트인 글자가 두 chunk 로 나뉘어 와도 깨지지 않는다
export function createLineSplitter(onLine) {
  const decoder = new StringDecoder('utf8')
  let buf = '';
  return (chunk) => {
    buf += typeof chunk === 'string' ? chunk : decoder.write(chunk);
    let nl;
    while ((nl = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) onLine(line);
    }
  };
}

export class RpcError extends Error {
  constructor(code, message, data = undefined) {
    super(message);
    this.name = 'RpcError';
    this.code = code;
    this.data = data;
  }
}

// JSON-RPC 응답의 error 칸. RpcError 가 아닌 예외는 INTERNAL_ERROR 로 낸다
export const toRpcErrorFields = (err) => {
  if (!(err instanceof RpcError)) return { code: 'INTERNAL_ERROR', message: err.message }
  return { code: err.code, message: err.message, ...(err.data != undefined ? { data: err.data } : {}) }
}

// Text from sessions, transcripts and peers is printed to terminals. An ESC or C1 byte in it would run as a
// terminal control sequence (OSC 52 writes the clipboard, CSI moves the cursor), so it is removed.
// Whitespace controls become spaces.
// 줄바꿈 밖의 제어 문자와, 보이지 않거나 글의 방향을 바꾸는 문자(유니코드 분류 Cc · Cf · Zl · Zp)를 \x1b · \u202e 같은 글자로 바꾼다.
// 다른 컴퓨터나 세션이 정한 글을 사용자가 보고 판단하는 자리에 쓴다. 지우면 화면의 글과 실제 값이 달라진 것을 알 수 없다.
// U+200D 는 이모지를 잇는 데 쓰이므로 둔다
export const showControlChars = (text) =>
  text.replaceAll('\r\n', '\n').replace(/(?![\n\u200d])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (char) => {
    const code = char.codePointAt(0).toString(16)
    return code.length > 2 ? `\\u${code.padStart(4, '0')}` : `\\x${code.padStart(2, '0')}`
  })

export function stripControlChars(text) {
  return String(text ?? '')
    .replace(/[\t\n\v\f\r]/g, ' ')
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, '');
}

export function cleanSummary(text, maxLen = 120, { preferLast = false } = {}) {
  if (!text) return '';
  let s = String(text).replace(/\r?\n/g, '\n').split('\n').map(stripControlChars).join('\n');
  // Strip peer-bridge XML wrapper tags while preserving inner text
  s = s.replace(/<\/?(?:peer-message|task-contract|task-result|workflow-result|expected-artifacts|acceptance-criteria)(?:\s[^>]*)?>/gi, ' ');
  const lines = s
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length > 0 && !/^[-=`*#]{3,}$/.test(line));
  if (!lines.length) return '';
  let chosen = preferLast ? lines[lines.length - 1] : lines[0];
  chosen = chosen.replace(/\s+/g, ' ').trim();
  if (chosen.length > maxLen) {
    return `${chosen.slice(0, Math.max(1, maxLen - 3)).trimEnd()}...`;
  }
  return chosen;
}
