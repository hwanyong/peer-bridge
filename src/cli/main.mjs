import fs from 'node:fs';
import path from 'node:path';
import {
  callRpc,
  isDaemonRunning,
  startDaemonDetached,
  stopDaemon,
} from '../client/rpc.mjs';
import { getConfig } from '../config.mjs';
import {
  detectDefaultProjectCwd,
  getProjectLabel,
  normalizeProjectPath,
  resolveFolder,
} from '../project.mjs';
import { BrokerServer } from '../daemon/server.mjs';
import { RpcError } from '../protocol.mjs';
import { startMcpServer } from '../mcp/server.mjs';
import { runClaudeHook } from '../adapters/claude/hooks.mjs';
import { runAntigravityHook } from '../adapters/antigravity/hooks.mjs';
import { runCodexHook } from '../adapters/codex/hooks.mjs';
import { installAdapter } from '../adapters/installer.mjs';
import {
  getGlobalSkillsStatus,
  installGlobalSkills,
  uninstallGlobalSkills,
} from '../skills.mjs';
import { runTuiViewer } from '../tui/viewer.mjs';
import { doctorExitCode, runDoctor } from '../runtime/doctor.mjs';
import { describeUsage, readUsage } from '../runtime/usage.mjs'
import { runCardCommand } from '../card/cli.mjs';
import { parseAllowFlag, parseAskFlag } from '../session/permission.mjs'
import { readPreferences, savePreferences } from '../preferences.mjs';
import { PACKAGE_VERSION } from '../version.mjs';

// 선호 설정이 없을 때 사용자에게 보이는 안내. 그 요청을 받은 AI 가 skills/peer-bridge/SKILL.md 의 설정 질문 절차를 따른다
const PREFERENCES_SETUP_HINT =
  'Ask your AI: "Set up peer-bridge for me." It asks which AIs you use, what each one is for, and which to prefer, then saves the answers here.'

// pbridge preferences save 의 입력. --file 이 없으면 stdin 을 끝까지 읽는다. stdin 이 터미널이면 입력을 기다리며 멈추므로 거절한다
const readPreferencesInput = (flags) => {
  if ('file' in flags && typeof flags.file != 'string') throw new Error('--file needs a path.')
  if (typeof flags.file == 'string') return fs.readFileSync(flags.file, 'utf8')
  if (process.stdin.isTTY) throw new Error('Pass the Markdown on stdin or with --file <path>.')
  return fs.readFileSync(0, 'utf8')
}

// --artifact 는 반복(--artifact a --artifact b)과 쉼표(--artifact a,b)를 함께 받는다. flags.artifact 는 마지막 값뿐이라
// 반복한 경로가 오류 없이 빠졌다(2026-12-16 시연). 값 없이 온 --artifact(true)는 경로가 아니므로 건너뛴다
const readArtifactFlags = (values = []) =>
  values
    .filter((value) => typeof value == 'string')
    .flatMap((value) => value.split(','))
    .map((value) => value.trim())
    .filter(Boolean)

// --on <컴퓨터> 를 받는 명령. 그 명령의 RPC 를 등록한 컴퓨터의 데몬에서 실행한다(remote/cli.mjs)
const REMOTE_COMMANDS = ['peers', 'spawn', 'close', 'task', 'workflow', 'logs', 'daemon']

const readRemoteFlag = (cmd, sub, flags) => {
  if (flags.on == undefined) return null
  if (typeof flags.on != 'string') throw new Error('--on needs the name of a registered computer.')
  if (!REMOTE_COMMANDS.includes(cmd)) throw new Error(`"pbridge ${cmd}" does not take --on. Commands that do: ${REMOTE_COMMANDS.join(', ')}.`)
  if (cmd == 'daemon' && sub == 'start') throw new Error('"pbridge daemon start" does not take --on. Any request to that computer starts its daemon.')
  return flags.on
}

// command 는 -- 뒤의 인자다. -- 가 없으면 null 이다. positionals 에도 들어 있다.
// flags 는 같은 플래그가 여러 번 오면 마지막 값을, flagValues 는 플래그마다 받은 값 전부를 순서대로 갖는다
function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  const flagValues = {};
  let command = null
  const addFlag = (key, value) => {
    flags[key] = value
    flagValues[key] = [...(flagValues[key] || []), value]
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      command = argv.slice(i + 1)
      positionals.push(...command);
      break;
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        addFlag(arg.slice(2, eq), arg.slice(eq + 1));
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('-')) {
          addFlag(key, next);
          i++;
        } else {
          addFlag(key, true);
        }
      }
    } else if (arg.startsWith('-') && arg.length === 2) {
      const key = arg.slice(1);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('-')) {
        addFlag(key, next);
        i++;
      } else {
        addFlag(key, true);
      }
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags, flagValues, command };
}

// --cwd 에 적은 폴더. 적지 않았으면 undefined 다
const folderFlag = ({ cwd }) => (typeof cwd == 'string' && cwd ? resolveFolder(cwd) : undefined)

function resolveCliScopeCwd(flags) {
  if (flags.all || flags.A) return null;
  const folder = folderFlag(flags)
  if (folder) return folder
  if (typeof flags.project === 'string') return normalizeProjectPath(flags.project);
  return detectDefaultProjectCwd(process.cwd());
}

function printJson(obj) {
  process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
}

const printError = (message) => process.stderr.write(`Error: ${message.replace(/^Error: /, '')}\n`)

function printHelp() {
  const help = `pbridge — Local peer-bridge broker CLI

Usage:
  pbridge --version | -v
  pbridge daemon start [--foreground] | status | stop
  pbridge peers [--runtime cc|agy|codex|custom] [--cwd <dir>] [--all] [--offline] [--native] [--json]
  pbridge register <runtime> --name <name> [--session <id>] [--origin attached|spawned] [--cwd <dir>] [--json]
  pbridge spawn <agy|cc|codex> --name <name> [--cwd <path>] [--model <model>] [--effort <level>] [--sandbox <m>] [--no-mcp] [--settings <claude-settings.json>] [--allowed-tools "<rules>"] [--provider <codex-model-provider>] [--profile <codex-profile>] [--mode headless|pane] [--allow <message|run|exec|stop>[,...]|none|all] [--ask <message|run|exec|stop>[,...]] [-p "<prompt>"] [--no-wait] [--json]
  pbridge close <target> [--graceful | --archive | --delete | --detach] [--force] [--reason "<text>"] [--json]
  pbridge send <to> "<message>" [--from <peer>] [--thread <id>] [--no-reply] [--max-hops <n>] [--wait-reply [--timeout <s>]] [--json]
  pbridge poll (--session <id> | --target <handle>) [--json]
  pbridge wait (--session <id> | --target <handle>) [--runtime <r>] [--name <n>] [--timeout <sec>] [--json]
  pbridge task delegate <to> "<prompt>" [--title <t>] [--artifact <p1,p2>]... [--require-artifacts] [--callback <peer>] [--no-notify] [--wait] [--json]
  pbridge task complete <request_id> ["<summary>"] [--failed] [--error "<msg>"] [--json]
  pbridge task status <request_id> [--json] | list [--status <s>] [--workflow <wf>] [--cwd <dir>] [--all] [--json] | wait <request_id> [--timeout <ms>] [--json]
  pbridge workflow cross-review --author <peer> --reviewer <peer> --prompt "<text>" [--rounds <n>] [--artifact <p1,p2>]... [--coordinator <peer>] [--async] [--json]
  pbridge workflow fanout (--spec <json|file> | --workers <p1,p2> --prompt "<text>") [--join <peer>] [--coordinator <peer>] [--async] [--json]
  pbridge workflow status <wf_id> [--json] | list [--cwd <dir>] [--all] [--json] | wait <wf_id> [--timeout <ms>] [--json] | cancel <wf_id> [--json]
  pbridge remote find [--json]   (computers in this network with SSH turned on; macOS)
  pbridge remote setup <name> <ssh-destination> [--as <self-name>] [--step login|pbridge|register|ai] [--check] [--host-key <fingerprint>] [--approve <key|install|register>[,...]] [--json]   (checks each step of connecting a computer and does what is missing after you confirm it; safe to run again)
  pbridge remote add <name> (<ssh-destination> | --command '<JSON argv>') [--as <self-name>] [--json]
  pbridge remote [list] | remove <name> | map <name> [<local-dir> <remote-dir> | --clear] [--json]
  pbridge remote disconnect <name> | connect <name> [--json]   (stop using a computer and keep it registered, then use it again)
  pbridge remote exec (<name> | --home) [--cwd <dir>] [--timeout <s>] -- <command> [args...]   (run one command there without a shell; --home, inside a card session: on the computer that started it, in the card's folder)
  pbridge peers|spawn|close|task|workflow|logs|daemon status|daemon stop ... --on <name>   (run it on a registered computer; send to its peers as <runtime>:<peer>@<name>)
  pbridge logs [--thread <id>] [--peer <target>] [--tail <n>] [--json]
  pbridge mcp [--runtime agy|cc|codex] [--channel] [--name <n>] [--session <id>]
  pbridge hook <cc|agy|codex> <event>
  pbridge install <cc|agy|codex|all> [--project <dir> | --global] [--dry-run] [--json]
  pbridge skills [status|install|uninstall] [--all] [--dry-run] [--json]
  pbridge preferences [show] [--json] | save [--file <path>] [--json]   (save reads stdin without --file)
  pbridge doctor [--runtime cc|agy|codex] [--settings <file>]... [--cwd <dir>] [--provider <codex-model-provider>] [--json]
  pbridge usage [--runtime cc|agy|codex] [--json]   (how much of each AI's limits is used)
  pbridge card launch --service agy|codex --name <name> --prompt-file <path> [--cwd <dir>] [--model <m>] [--effort <e>] [--provider <codex-model-provider>] [--profile <codex-profile>] [--resume <sessionId|shortId>] [--env-json <path>] [--between-turns '<JSON argv>'] [--idle-poll <s>] [--idle-timeout <s>] [--between-turns-timeout <s>] [--pass-env <NAME,...>]... [--on <name>] [--allow <message|run|exec|stop>[,...]|none|all] [--ask <message|run|exec|stop>[,...]] [--json]
  pbridge card stop <sessionId|shortId> [--json] | tail <sessionId|shortId> [--follow] | wait <sessionId|shortId> [--timeout <s>] [--json]
  pbridge card archive|unarchive <sessionId|shortId> [--json]
  pbridge cards [--all] [--json]
  pbridge approvals [list] | show <id> | approve <id> | deny <id> [--json]   (requests that sessions started with --ask are waiting to run)
  pbridge tui|agents [--runtime <r>] [--cwd <dir>] [--all] [--broker-only] [--active | --history] [--once] [--json] [--tmux-split | --tmux-popup]
`;
  process.stdout.write(help);
}

// npm install 은 스킬을 설치하지 않는다. 사본이 없거나 이 판과 다르면 다음에 실행할 명령을 알린다.
// 인자 없는 pbridge 에서만 부른다. 그 호출에는 --json 이 올 수 없다
function printSkillHint() {
  const { skills } = getGlobalSkillsStatus()
  const state = skills.every((s) => !s.installed) ? 'not installed' : skills.some((s) => s.current == false) ? 'outdated' : null
  if (state) process.stdout.write(`\nThe peer-bridge AI skill is ${state}. Run "pbridge skills install".\n`)
}

function pad(str, len) {
  const s = String(str ?? '');
  return s.length >= len ? s.slice(0, len) : s + ' '.repeat(len - s.length);
}

export async function runCli(argv = process.argv.slice(2)) {
  const { positionals, flags, flagValues, command } = parseArgs(argv);
  const cmd = positionals[0];
  const asJson = Boolean(flags.json);

  if (cmd === 'help' || flags.help || flags.h) {
    printHelp();
    return 0;
  }
  // 명령 없이 받는 옵션은 --help · -h · --version · -v 네 가지뿐이다
  if (!cmd && (flags.version || flags.v)) {
    process.stdout.write(`${PACKAGE_VERSION}\n`)
    return 0
  }
  if (!cmd && Object.keys(flags).length == 0) {
    printHelp();
    printSkillHint()
    return 0;
  }

  try {
    // 그 밖의 옵션만 온 호출은 사용법을 성공으로 내지 않고 아래 오류 출력(--json 이면 JSON)으로 거절한다
    if (!cmd) {
      const given = Object.keys(flags).map((key) => (key.length == 1 ? `-${key}` : `--${key}`))
      throw new Error(`Missing command before ${given.join(' ')}. Run "pbridge --help".`)
    }

    if (cmd == 'remote') {
      const { runRemoteCommand } = await import('../remote/cli.mjs')
      return await runRemoteCommand({ positionals, flags, command })
    }

    if (cmd == 'approvals') {
      const { runApprovalsCommand } = await import('./approvals.mjs')
      return await runApprovalsCommand({ positionals, flags })
    }

    // --on 의 뜻이 다르다: RPC 하나를 넘기는 것이 아니라 이 컴퓨터에도 기록이 남는 세션을 띄운다(card/cli.mjs)
    if (cmd === 'card' || cmd === 'cards') {
      return await runCardCommand({ cmd, positionals, flags, flagValues, config: getConfig() });
    }

    const remote = readRemoteFlag(cmd, positionals[1], flags)
    const rpc = remote ? (await import('../remote/cli.mjs')).callRpcOn(remote) : callRpc

    if (cmd === 'daemon') {
      const sub = positionals[1] || 'status';
      const config = getConfig();

      if (sub === 'start') {
        if (!process.env.PBRIDGE_HOME && !process.env.CI && process.env.PBRIDGE_NO_AUTO_SKILL !== '1') {
          try {
            installGlobalSkills();
          } catch {
            // 스킬 설치에 실패해도 daemon 은 시작한다
          }
        }
        if (flags.foreground) {
          const server = new BrokerServer({ config });
          const status = await server.start();
          if (asJson) printJson(status);
          else process.stdout.write(`pbridged running in foreground (pid=${status.pid}, sock=${status.sock_path})\n`);
          const stopNow = async () => {
            await server.stop();
            process.exit(0);
          };
          process.once('SIGINT', stopNow);
          process.once('SIGTERM', stopNow);
          await new Promise(() => {});
        }
        const status = await startDaemonDetached({ config });
        if (asJson) printJson(status);
        else process.stdout.write(`pbridged started (pid=${status.pid}, sock=${status.sock_path})\n`);
        return 0;
      }

      if (sub === 'status') {
        const running = remote || (await isDaemonRunning({ config }));
        if (!running) {
          if (asJson) printJson({ running: false, home_dir: config.homeDir, sock_path: config.sockPath });
          else process.stdout.write(`pbridged is stopped (${config.sockPath})\n`);
          return 1;
        }
        const status = await rpc('daemon.status', {}, { config, timeoutMs: 3000 });
        if (asJson) printJson({ running: true, ...status });
        else {
          process.stdout.write(
            `pbridged running (pid=${status.pid}, peers=${status.active_peers}, workers=${status.managed_workers}, waiters=${status.active_waiters})\n`,
          );
        }
        return 0;
      }

      if (sub === 'stop') {
        const res = remote ? await rpc('daemon.shutdown', {}, { timeoutMs: 5000 }) : await stopDaemon({ config });
        if (asJson) printJson(res);
        else process.stdout.write('pbridged stopped\n');
        return 0;
      }

      throw new Error(`Unknown daemon subcommand "${sub}". Use start | status | stop.`);
    }

    if (cmd === 'peers') {
      const scopeCwd = resolveCliScopeCwd(flags);
      const res = await rpc('peer.list', {
        runtime: flags.runtime || null,
        cwd: scopeCwd,
        include_offline: Boolean(flags.offline || flags.all),
        include_native_claude: Boolean(flags.native),
      });
      // 다른 컴퓨터의 peer 는 pbridge send 에 그대로 쓸 수 있는 주소로 낸다
      if (remote) res.peers = res.peers.map((peer) => ({ ...peer, handle: `${peer.handle}@${remote}`, remote }))
      const handleWidth = remote ? Math.max(20, ...res.peers.map(({ handle }) => handle.length)) : 20
      if (asJson) {
        printJson(res);
      } else {
        if (!res.peers.length) {
          if (scopeCwd) {
            process.stdout.write(
              `No active peers in project ${getProjectLabel(scopeCwd)} (pass --all for all projects).\n`,
            );
          } else {
            process.stdout.write('No peers registered.\n');
          }
        } else {
          process.stdout.write(
            `${pad('HANDLE', handleWidth)} ${pad('STATE', 10)} ${pad('ORIGIN', 9)} ${pad('MODE', 12)} ${pad('SESSION/ID', 14)} CWD\n`,
          );
          for (const p of res.peers) {
            const sid = (p.session_id || p.peer_id || '').slice(0, 12);
            process.stdout.write(
              `${pad(p.handle, handleWidth)} ${pad(p.state, 10)} ${pad(p.origin, 9)} ${pad(p.exec_mode, 12)} ${pad(sid, 14)} ${p.cwd || '-'}\n`,
            );
          }
        }
      }
      return 0;
    }

    if (cmd === 'register') {
      const runtime = positionals[1] || flags.runtime;
      const res = await rpc('peer.register', {
        runtime,
        name: flags.name,
        session_id: flags.session || process.env.ANTIGRAVITY_CONVERSATION_ID || null,
        origin: flags.origin || 'attached',
        exec_mode: flags.mode || 'interactive',
        state: flags.state || 'idle',
        cwd: folderFlag(flags) ?? process.cwd(),
        pid: flags.pid ? Number(flags.pid) : null,
        ls_address: flags['ls-addr'] || process.env.ANTIGRAVITY_LS_ADDRESS || null,
        csrf_token: flags.csrf || process.env.ANTIGRAVITY_CSRF_TOKEN || null,
        project_id: flags.project || process.env.ANTIGRAVITY_PROJECT_ID || null,
      });
      if (asJson) printJson(res);
      else process.stdout.write(`Registered ${res.peer.handle} (${res.peer.peer_id})\n`);
      return 0;
    }

    if (cmd === 'spawn') {
      const runtime = positionals[1] || flags.runtime;
      const { notice, ...res } = await rpc(
        'peer.spawn',
        {
          runtime,
          name: flags.name,
          cwd: folderFlag(flags) ?? process.cwd(),
          model: flags.model || undefined,
          sandbox_mode: flags.sandbox || undefined,
          no_mcp: Boolean(flags['no-mcp']),
          settings: flags.settings ? path.resolve(String(flags.settings)) : undefined,
          allowed_tools: flags['allowed-tools'] !== undefined ? [flags['allowed-tools']] : undefined,
          provider: typeof flags.provider === 'string' ? flags.provider : undefined,
          profile: typeof flags.profile == 'string' ? flags.profile : undefined,
          effort: typeof flags.effort == 'string' ? flags.effort : undefined,
          mode: flags.mode || 'headless',
          initial_prompt: flags.p || flags.prompt || undefined,
          allow: parseAllowFlag(flags.allow) ?? undefined,
          ask: flags.ask == undefined ? undefined : parseAskFlag(flags.ask),
          await_initial: !flags['no-wait'],
          spawned_by: flags.from || undefined,
          mock: Boolean(flags.mock),
          tmux_socket: flags['tmux-socket'] || undefined,
          ls_address: flags['ls-addr'] || process.env.ANTIGRAVITY_LS_ADDRESS || undefined,
          csrf_token: flags.csrf || process.env.ANTIGRAVITY_CSRF_TOKEN || undefined,
          project_id: flags.project || process.env.ANTIGRAVITY_PROJECT_ID || undefined,
        },
        { timeoutMs: 240_000 },
      );
      if (notice) process.stderr.write(`${notice}\n`)
      if (asJson) {
        printJson(res);
      } else {
        process.stdout.write(
          `Spawned ${res.peer.handle} (peer_id=${res.peer.peer_id}, session=${res.peer.session_id || '-'}, mode=${res.peer.exec_mode}, state=${res.peer.state})\n`,
        );
        if (res.initial_result?.response) {
          process.stdout.write(`Response: ${res.initial_result.response}\n`);
        }
        if (res.initial_result?.error && res.initial_result.error != res.initial_result.response) printError(res.initial_result.error)
      }
      return 0;
    }

    if (cmd === 'close') {
      const target = positionals[1] || flags.target;
      let policy = flags.policy;
      if (!policy) {
        if (flags.delete) policy = 'delete';
        else if (flags.archive) policy = 'archive';
        else if (flags.detach) policy = 'detach';
        else if (flags.graceful) policy = 'graceful';
      }
      const res = await rpc('peer.close', {
        target,
        policy,
        force: Boolean(flags.force),
        reason: flags.reason || undefined,
        cwd: folderFlag(flags) ?? process.cwd(),
        ls_address: flags['ls-addr'] || process.env.ANTIGRAVITY_LS_ADDRESS || undefined,
        csrf_token: flags.csrf || process.env.ANTIGRAVITY_CSRF_TOKEN || undefined,
        project_id: flags.project || process.env.ANTIGRAVITY_PROJECT_ID || undefined,
      });
      if (asJson) printJson(res);
      else {
        process.stdout.write(
          `Closed ${res.closed_peer.handle} (${res.previous_state} -> ${res.action_taken}, conv=${res.conversation_action})\n`,
        );
      }
      return 0;
    }

    if (cmd === 'send') {
      const to = positionals[1];
      const message = positionals.slice(2).join(' ') || flags.message;
      const waitReply = Boolean(flags['wait-reply'] || flags.await);
      // --timeout: 답을 기다리는 초. 없으면 broker 의 기본값(180초)이다
      const replyTimeoutMs = waitReply && flags.timeout ? Math.max(100, Number(flags.timeout) * 1000) : undefined;
      const res = await rpc(
        'message.send',
        {
          to,
          body: message,
          from: flags.from || undefined,
          cwd: folderFlag(flags) ?? process.cwd(),
          thread_id: flags.thread || undefined,
          reply_expected: !flags['no-reply'],
          max_hops: flags['max-hops'] ? Number(flags['max-hops']) : undefined,
          delivery_mode: flags.mode || 'immediate',
          wait_reply: waitReply,
          timeout_ms: replyTimeoutMs,
        },
        // 25초: 다른 컴퓨터에 연결하는 시간과 응답이 돌아오는 시간(remote/computer.mjs)보다 길다
        { timeoutMs: waitReply ? Math.max(240_000, (replyTimeoutMs ?? 0) + 25_000) : 30_000 },
      );
      if (asJson) {
        printJson(res);
      } else if (res.blocked) {
        process.stderr.write(`BLOCKED [${res.code}]: ${res.message}\n`);
        return 2;
      } else if (res.delivery_status == 'unknown') {
        process.stderr.write(`UNKNOWN: ${res.msg_id} -> ${res.resolved_to}: ${res.message}\n`)
      } else {
        process.stdout.write(
          `Sent ${res.msg_id} -> ${res.resolved_to} (thread=${res.thread_id}, hop=${res.hop_count}/${res.max_hops}, status=${res.delivery_status})\n`,
        );
        if (res.channel == 'remote-queue') process.stdout.write(`That computer is not connected. The reply is sent when it connects, until ${res.expires_at}\n`)
        if (res.worker_result?.response) {
          process.stdout.write(`Reply: ${res.worker_result.response}\n`);
        }
        // 워커가 아닌 peer 의 답: 같은 thread 로 온 메시지(reply_status replied) 또는 기다림이 끝난 까닭
        if (res.reply) process.stdout.write(`Reply from ${res.reply.from.runtime}:${res.reply.from.name}: ${res.reply.body}\n`);
        else if (res.reply_status) process.stdout.write(`No reply (${res.reply_status})\n`);
      }
      // 3: 다른 컴퓨터가 메시지를 받았는지 모른다
      if (res.delivery_status == 'unknown') return 3
      if (res.delivery_status == 'failed') {
        printError(res.error || res.worker_result?.error || 'The turn failed without a reason.')
        return 1
      }
      return res.blocked ? 2 : 0;
    }

    if (cmd === 'poll') {
      const res = await rpc('message.poll', {
        session_id: flags.session || undefined,
        target: flags.target || positionals[1] || undefined,
        peer_id: flags.peer || undefined,
      });
      if (asJson) printJson(res);
      else if (res.count === 0) process.stdout.write('No pending messages.\n');
      else {
        for (const m of res.messages) {
          process.stdout.write(`${m.formatted_xml}\n`);
        }
      }
      return 0;
    }

    if (cmd === 'wait') {
      const timeoutSec = flags.timeout ? Number(flags.timeout) : 600;
      const timeoutMs = Math.max(100, timeoutSec * 1000);
      const res = await rpc(
        'message.wait',
        {
          session_id: flags.session || undefined,
          target: flags.target || positionals[1] || undefined,
          peer_id: flags.peer || undefined,
          runtime: flags.runtime || undefined,
          name: flags.name || undefined,
          cwd: folderFlag(flags) ?? process.cwd(),
          timeout_ms: timeoutMs,
          ls_address: flags['ls-addr'] || process.env.ANTIGRAVITY_LS_ADDRESS || undefined,
          csrf_token: flags.csrf || process.env.ANTIGRAVITY_CSRF_TOKEN || undefined,
          project_id: flags.project || process.env.ANTIGRAVITY_PROJECT_ID || undefined,
        },
        { timeoutMs: timeoutMs + 5000 },
      );
      if (asJson) {
        printJson(res);
      } else if (res.reason === 'shutdown') {
        process.stdout.write(`[peer-bridge] Shutdown received: ${res.system?.reason || ''}\n`);
      } else if (!res.woke) {
        process.stdout.write(`[peer-bridge] Wait ended (${res.reason})\n`);
      } else {
        for (const m of res.messages) {
          process.stdout.write(`${m.formatted_xml}\n`);
        }
      }
      return 0;
    }

    if (cmd === 'logs') {
      const res = await rpc('logs.tail', {
        thread_id: flags.thread || undefined,
        peer: flags.peer || undefined,
        cwd: folderFlag(flags) ?? process.cwd(),
        limit: flags.tail ? Number(flags.tail) : 20,
      });
      if (asJson) {
        printJson(res);
      } else if (!res.entries.length) {
        process.stdout.write('No messages logged.\n');
      } else {
        for (const e of res.entries) {
          const from = e.from_runtime ? `${e.from_runtime}:${e.from_name}` : e.from_name || '-';
          process.stdout.write(
            `${e.created_at} [${e.status}/${e.last_channel || '-'}] thr=${e.thread_id} hop=${e.hop_count}/${e.max_hops} ${from} -> ${e.to_raw} :: ${e.body.slice(0, 80)}\n`,
          );
        }
      }
      return 0;
    }

    if (cmd === 'mcp') {
      const runtime = typeof flags.runtime === 'string' ? flags.runtime : 'agy';
      const enableChannel = Boolean(flags.channel) || runtime === 'cc';
      startMcpServer({
        runtime,
        enableChannel,
        peerName: typeof flags.name === 'string' ? flags.name : null,
        sessionId: typeof flags.session === 'string' ? flags.session : null,
        cwd: folderFlag(flags) ?? process.cwd(),
      });
      await new Promise(() => {});
      return 0;
    }

    if (cmd === 'hook') {
      const runtime = positionals[1];
      const eventName = positionals[2] || '';
      let raw = '';
      try {
        raw = fs.readFileSync(0, 'utf8');
      } catch {
        raw = '';
      }
      let out;
      if (runtime === 'cc') {
        out = await runClaudeHook(eventName, raw);
      } else if (runtime === 'agy') {
        out = await runAntigravityHook(eventName, raw);
      } else if (runtime === 'codex') {
        out = await runCodexHook(eventName, raw);
      } else {
        throw new Error('Usage: pbridge hook <cc|agy|codex> <event>');
      }
      process.stdout.write(`${JSON.stringify(out || {})}\n`);
      return 0;
    }

    if (cmd === 'task') {
      const sub = positionals[1] || 'list';
      if (sub === 'delegate') {
        const to = positionals[2] || flags.to;
        const prompt = positionals.slice(3).join(' ') || flags.prompt || flags.p;
        const artifacts = readArtifactFlags(flagValues.artifact)
        const timeoutMs = flags.timeout ? Number(flags.timeout) : 180_000;
        const res = await rpc(
          'task.create',
          {
            to,
            prompt,
            title: typeof flags.title === 'string' ? flags.title : undefined,
            request_id: typeof flags.id === 'string' ? flags.id : undefined,
            from: typeof flags.from === 'string' ? flags.from : undefined,
            expected_artifacts: artifacts,
            require_artifacts: Boolean(flags['require-artifacts']),
            notify_on_finish: !flags['no-notify'],
            callback_to: typeof flags.callback === 'string' ? flags.callback : undefined,
            cwd: folderFlag(flags),
            wait: Boolean(flags.wait),
            timeout_ms: timeoutMs,
          },
          { timeoutMs: flags.wait ? timeoutMs + 5_000 : 30_000 },
        );
        if (asJson) printJson(res);
        else {
          process.stdout.write(
            `Task ${res.request_id} -> ${res.to_handle} (status=${res.status})\n`,
          );
          if (res.result_summary) process.stdout.write(`Summary: ${res.result_summary}\n`);
        }
        return res.status === 'failed' ? 1 : 0;
      }

      if (sub === 'complete') {
        const requestId = positionals[2] || flags.id;
        const summary = positionals.slice(3).join(' ') || flags.summary || undefined;
        const status = flags.failed ? 'failed' : flags.cancelled ? 'cancelled' : 'completed';
        const res = await rpc('task.complete', {
          request_id: requestId,
          status,
          summary,
          error: typeof flags.error === 'string' ? flags.error : undefined,
        });
        if (asJson) printJson(res);
        else process.stdout.write(`Task ${res.request_id} marked ${res.status}\n`);
        return res.status === 'failed' ? 1 : 0;
      }

      if (sub === 'status') {
        const res = await rpc('task.get', { request_id: positionals[2] || flags.id });
        if (asJson) printJson(res);
        else {
          process.stdout.write(
            `Task ${res.request_id} (${res.to_handle}): status=${res.status}${res.error ? ` error=${res.error}` : ''}\n`,
          );
        }
        return 0;
      }

      if (sub === 'wait') {
        const timeoutMs = flags.timeout ? Number(flags.timeout) : 180_000;
        const res = await rpc(
          'task.wait',
          { request_id: positionals[2] || flags.id, timeout_ms: timeoutMs },
          { timeoutMs: timeoutMs + 5_000 },
        );
        if (asJson) printJson(res);
        else process.stdout.write(`Task ${res.request_id} finished: ${res.status}\n`);
        return res.status === 'failed' ? 1 : 0;
      }

      const res = await rpc('task.list', {
        status: typeof flags.status === 'string' ? flags.status : undefined,
        workflow_id: typeof flags.workflow === 'string' ? flags.workflow : undefined,
        cwd: resolveCliScopeCwd(flags),
        limit: flags.limit ? Number(flags.limit) : 50,
      });
      if (asJson) printJson(res);
      else if (res.count === 0) process.stdout.write('No tasks found.\n');
      else {
        for (const t of res.tasks) {
          process.stdout.write(`${t.request_id}  ${pad(t.status, 10)}  ${pad(t.to_handle, 18)}  ${t.title || '-'}\n`);
        }
      }
      return 0;
    }

    if (cmd === 'workflow') {
      const sub = positionals[1] || 'list';
      if (sub === 'cross-review') {
        const artifacts = readArtifactFlags(flagValues.artifact)
        const timeoutMs = flags.timeout ? Number(flags.timeout) : 300_000;
        const res = await rpc(
          'workflow.run',
          {
            template: 'cross-review',
            name: typeof flags.name === 'string' ? flags.name : undefined,
            author: flags.author,
            reviewer: flags.reviewer,
            prompt: flags.prompt || flags.p || positionals.slice(2).join(' '),
            max_rounds: flags.rounds ? Number(flags.rounds) : 2,
            expected_artifacts: artifacts,
            require_artifacts: Boolean(flags['require-artifacts']),
            coordinator: typeof flags.coordinator === 'string' ? flags.coordinator : undefined,
            notify_on_finish: !flags['no-notify'],
            async: Boolean(flags.async),
            cwd: folderFlag(flags) ?? process.cwd(),
            timeout_ms: timeoutMs,
          },
          { timeoutMs: flags.async ? 30_000 : timeoutMs + 10_000 },
        );
        if (asJson) printJson(res);
        else {
          process.stdout.write(
            `Workflow ${res.workflow_id} (cross-review): status=${res.status}, approved=${res.result?.approved ?? '-'}\n`,
          );
        }
        return res.status === 'failed' ? 1 : 0;
      }

      if (sub === 'fanout' || sub === 'fanout-join') {
        let specObj = {};
        if (typeof flags.spec === 'string') {
          const rawSpec = fs.existsSync(flags.spec) ? fs.readFileSync(flags.spec, 'utf8') : flags.spec;
          specObj = JSON.parse(rawSpec);
        } else if (typeof flags.workers === 'string') {
          const prompt = flags.prompt || flags.p || '';
          specObj.tasks = flags.workers
            .split(',')
            .map((w) => w.trim())
            .filter(Boolean)
            .map((to, idx) => ({ label: `worker-${idx + 1}`, to, prompt }));
        }
        const timeoutMs = flags.timeout ? Number(flags.timeout) : 300_000;
        const res = await rpc(
          'workflow.run',
          {
            ...specObj,
            template: 'fanout-join',
            name: typeof flags.name === 'string' ? flags.name : specObj.name,
            join_to: typeof flags.join === 'string' ? flags.join : specObj.join_to,
            coordinator: typeof flags.coordinator === 'string' ? flags.coordinator : specObj.coordinator,
            notify_on_finish: flags['no-notify'] ? false : specObj.notify_on_finish !== false,
            async: Boolean(flags.async),
            cwd: folderFlag(flags) || specObj.cwd || process.cwd(),
            timeout_ms: timeoutMs,
          },
          { timeoutMs: flags.async ? 30_000 : timeoutMs + 10_000 },
        );
        if (asJson) printJson(res);
        else {
          process.stdout.write(
            `Workflow ${res.workflow_id} (fanout-join): status=${res.status}, succeeded=${res.result?.succeeded ?? '-'}/${res.result?.total ?? '-'}\n`,
          );
        }
        return res.status === 'failed' ? 1 : 0;
      }

      if (sub === 'status') {
        const res = await rpc('workflow.get', { workflow_id: positionals[2] || flags.id });
        if (asJson) printJson(res);
        else process.stdout.write(`Workflow ${res.workflow_id} (${res.template}): ${res.status}\n`);
        return 0;
      }

      if (sub === 'wait') {
        const timeoutMs = flags.timeout ? Number(flags.timeout) : 300_000;
        const res = await rpc(
          'workflow.wait',
          { workflow_id: positionals[2] || flags.id, timeout_ms: timeoutMs },
          { timeoutMs: timeoutMs + 5_000 },
        );
        if (asJson) printJson(res);
        else process.stdout.write(`Workflow ${res.workflow_id} finished: ${res.status}\n`);
        return res.status === 'failed' ? 1 : 0;
      }

      if (sub === 'cancel') {
        const res = await rpc('workflow.cancel', {
          workflow_id: positionals[2] || flags.id,
          reason: typeof flags.reason === 'string' ? flags.reason : undefined,
        });
        if (asJson) printJson(res);
        else process.stdout.write(`Workflow ${res.workflow_id} cancelled.\n`);
        return 0;
      }

      const res = await rpc('workflow.list', {
        status: typeof flags.status === 'string' ? flags.status : undefined,
        template: typeof flags.template === 'string' ? flags.template : undefined,
        cwd: resolveCliScopeCwd(flags),
      });
      if (asJson) printJson(res);
      else if (res.count === 0) process.stdout.write('No workflows found.\n');
      else {
        for (const w of res.workflows) {
          process.stdout.write(`${w.workflow_id}  ${pad(w.template, 14)}  ${pad(w.status, 10)}  ${w.name || '-'}\n`);
        }
      }
      return 0;
    }

    if (cmd === 'install') {
      const runtime = positionals[1];
      if (!runtime) {
        throw new Error(
          'Usage: pbridge install <cc|agy|codex|all> [--project <dir> | --global] [--dry-run] [--json]',
        );
      }
      const scope = flags.global ? 'global' : 'project';
      const targetDir = typeof flags.project === 'string' ? flags.project : process.cwd();
      const res = installAdapter({
        runtime,
        targetDir,
        scope,
        dryRun: Boolean(flags['dry-run']),
      });
      if (asJson) {
        printJson(res);
      } else {
        const items = runtime === 'all' ? [res.agy, res.cc, res.codex] : [res];
        for (const item of items) {
          process.stdout.write(
            `Installed ${item.runtime} adapter (${item.scope}${item.dry_run ? ', dry-run' : ''}): ${item.files.join(', ')}\n`,
          );
        }
      }
      return 0;
    }

    if (cmd === 'doctor') {
      const report = await runDoctor(getConfig(), {
        runtime: typeof flags.runtime === 'string' ? flags.runtime : null,
        provider: typeof flags.provider === 'string' ? flags.provider : null,
        settings: flagValues.settings || [],
        cwd: flags.cwd ?? null,
      });
      if (asJson) {
        printJson(report);
      } else {
        for (const r of report.results) {
          const reason = r.reason ? ` (${r.reason})` : '';
          process.stdout.write(`${r.runtime.padEnd(7)}${r.status.padEnd(8)}${r.version ? `${r.version}  ` : ''}${r.summary}${reason}\n`);
        }
      }
      return doctorExitCode(report);
    }

    if (cmd == 'usage') {
      const report = await readUsage(getConfig(), { runtime: typeof flags.runtime == 'string' ? flags.runtime : null })
      if (asJson) printJson(report)
      else process.stdout.write(`${describeUsage(report)}\n`)
      return 0
    }

    if (cmd === 'skills') {
      const sub = positionals[1] || 'status';
      if (sub === 'install') {
        const res = installGlobalSkills({
          includeAll: Boolean(flags.all),
          dryRun: Boolean(flags['dry-run']),
        });
        if (asJson) {
          printJson(res);
        } else {
          for (const p of res.installed) {
            process.stdout.write(`Installed skill${res.dry_run ? ' (dry-run)' : ''}: ${p}\n`);
          }
          for (const p of res.removed) {
            process.stdout.write(`Removed retired skill${res.dry_run ? ' (dry-run)' : ''}: ${p}\n`)
          }
          for (const s of res.skipped) {
            process.stdout.write(`Skipped (${s.reason}): ${s.path}\n`);
          }
        }
        return 0;
      }
      if (sub === 'uninstall' || sub === 'remove') {
        const res = uninstallGlobalSkills({ dryRun: Boolean(flags['dry-run']) });
        if (asJson) {
          printJson(res);
        } else {
          if (!res.removed.length) process.stdout.write('No managed peer-bridge skills found.\n');
          for (const p of res.removed) {
            process.stdout.write(`Removed skill${res.dry_run ? ' (dry-run)' : ''}: ${p}\n`);
          }
        }
        return 0;
      }
      const res = getGlobalSkillsStatus();
      if (asJson) {
        printJson(res);
      } else {
        const stateOf = (s) => {
          if (!s.installed) return 'not installed'
          if (!s.managed) return 'installed (custom)'
          return s.current ? 'installed (managed)' : 'outdated (managed)'
        }
        for (const s of res.skills) {
          process.stdout.write(`${pad(s.runtime, 8)} ${pad(stateOf(s), 22)} ${s.path}\n`);
        }
        if (res.skills.some((s) => s.current == false)) {
          process.stdout.write(`Outdated copies differ from the skill of peer-bridge ${PACKAGE_VERSION}. Run "pbridge skills install" to update them.\n`)
        }
      }
      return 0;
    }

    if (cmd == 'preferences') {
      const sub = positionals[1] || 'show'
      const config = getConfig()
      if (sub == 'show') {
        const res = readPreferences(config)
        if (asJson) printJson(res)
        else if (res.exists) process.stdout.write(res.content)
        else process.stdout.write(`No preferences yet (${res.path}).\n${PREFERENCES_SETUP_HINT}\n`)
        return 0
      }
      if (sub == 'save') {
        const res = savePreferences(config, readPreferencesInput(flags))
        if (asJson) printJson(res)
        else process.stdout.write(`Saved preferences: ${res.path}\n`)
        return 0
      }
      throw new Error(`Unknown preferences subcommand "${sub}". Use show | save.`)
    }

    if (cmd === 'tui' || cmd === 'agents') {
      const res = await runTuiViewer({
        config: getConfig(),
        runtime: typeof flags.runtime === 'string' ? flags.runtime : 'all',
        cwd:
          typeof flags.cwd === 'string'
            ? flags.cwd
            : typeof flags.project === 'string'
              ? flags.project
              : null,
        allProjects: Boolean(flags.all || flags.A),
        brokerOnly: Boolean(flags['broker-only']),
        hideStopped:
          flags.history || flags['include-stopped'] || flags.stopped ? false : true,
        once: Boolean(flags.once),
        json: asJson,
        noDaemon: Boolean(flags['no-daemon']),
        tmuxSplit: Boolean(flags['tmux-split']),
        tmuxPopup: Boolean(flags['tmux-popup']),
        width: flags.width ? Number(flags.width) : undefined,
      });
      return res?.ok === false ? 1 : 0;
    }

    throw new Error(`Unknown command "${cmd}". Run "pbridge --help".`);
  } catch (err) {
    if (asJson) {
      printJson({
        ok: false,
        error: {
          code: err instanceof RpcError ? err.code : 'CLI_ERROR',
          message: err.message,
          ...(err instanceof RpcError && err.data ? { data: err.data } : {}),
        },
      });
    } else {
      const code = err instanceof RpcError ? `[${err.code}] ` : '';
      process.stderr.write(`Error: ${code}${err.message}\n`);
    }
    return 1;
  }
}
