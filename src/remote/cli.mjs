import { callRpc, startDaemonDetached } from '../client/rpc.mjs'
import { getConfig } from '../config.mjs'
import { normalizeProjectPath } from '../project.mjs'
import { RpcError } from '../protocol.mjs'
import { CAPABILITIES } from './access.mjs'
import { ADD_TIMEOUT_MS } from './hub.mjs'

// pbridge remote … 와, 다른 명령의 --on <컴퓨터>
const USAGE = `Usage: pbridge remote find | setup <name> <ssh-destination> | add <name> (<ssh-destination> | --command '<JSON argv>') [--as <self-name>] | list | remove <name> | map <name> [<local-dir> <remote-dir> | --clear] | mode <name> [full | allowlist <${CAPABILITIES.join('|')}>[,...]] | exec (<name> | --home) [--cwd <dir>] [--timeout <s>] -- <command> [args...]`

// 연결을 거는 시간(computer.mjs 의 DIAL_TIMEOUT_MS)과 응답이 돌아오는 시간의 여유
const CALL_MARGIN_MS = 20_000

const parseCommandFlag = (value) => {
  try {
    return JSON.parse(value)
  } catch {
    throw new RpcError('INVALID_PARAMS', '--command must be a JSON array of strings')
  }
}

const modeLabel = ({ mode, allow }) => (allow ? `${mode} ${allow.join(',')}` : mode)

// 등록한 컴퓨터가 이쪽에 할 수 있는 일
const describeMode = (name, access) =>
  access.allow ? `Through pbridge, ${name} may do only this here: ${access.allow.join(', ')} (${modeLabel(access)}).` : `Through pbridge, ${name} may do anything here (${modeLabel(access)}).`

const describeRemote = ({ name, state, mode, allow, last_connected_at: lastConnectedAt, last_error: lastError, queued_replies: queuedReplies, can_dial: canDial }) =>
  [
    name.padEnd(20),
    state.padEnd(13),
    canDial ? 'connects from here  ' : 'connects from there ',
    `mode=${modeLabel({ mode, allow }).replace(' ', ':')}`,
    `last=${lastConnectedAt || '-'}`,
    ...(queuedReplies ? [`queued_replies=${queuedReplies}`] : []),
    ...(lastError ? [`error=${lastError}`] : []),
  ].join(' ')

const describePaths = (paths) => (paths.length ? paths.map(({ local, remote }) => `${local} -> ${remote}`).join('\n') : 'No folder pairs.')

// 하위 명령마다 RPC 하나를 부르고, 사람이 읽을 글을 만든다
const COMMANDS = {
  add: async ({ args: [name, destination], flags, call }) => {
    const command = typeof flags.command == 'string' ? parseCommandFlag(flags.command) : undefined
    if (!name || (!destination && !command)) throw new Error(USAGE)
    const selfName = typeof flags.as == 'string' ? flags.as : undefined
    const result = await call('remote.add', { name, self_name: selfName, destination, command }, ADD_TIMEOUT_MS)
    const { remote } = result
    // 전에 정한 모드는 다시 등록해도 남는다. 상대가 이쪽에 정한 모드는 알 수 없다
    const kept = remote.mode == 'full' ? '' : ` ${describeMode(name, remote)}`
    return { result, text: `Registered ${name}. Both computers can now run anything on each other through pbridge, except where "pbridge remote mode" limits it.${kept}` }
  },
  list: async ({ call }) => {
    const result = await call('remote.list')
    return { result, text: result.remotes.length ? result.remotes.map(describeRemote).join('\n') : 'No computers registered.' }
  },
  remove: async ({ args: [name], call }) => {
    if (!name) throw new Error(USAGE)
    const result = await call('remote.remove', { name })
    const there = result.removed_there ? 'It no longer has this computer registered either.' : 'It was not connected, so it still has this computer registered. Its requests are refused here.'
    return { result, text: `Removed ${name}. ${there}` }
  },
  map: async ({ args: [name, local, remote], flags, call }) => {
    if (!name || Boolean(local) != Boolean(remote)) throw new Error(USAGE)
    const result = await call('remote.map', { name, local: local && normalizeProjectPath(local), remote, clear: Boolean(flags.clear) })
    return { result, text: describePaths(result.paths) }
  },
  mode: async ({ args: [name, mode, allow, ...rest], call }) => {
    if (!name || rest.length > 0) throw new Error(USAGE)
    const names = allow?.split(',').map((item) => item.trim()).filter(Boolean)
    const result = await call('remote.mode', { name, mode, allow: names })
    return { result, text: describeMode(name, result) }
  },
}

export const runRemoteCommand = async ({ positionals, flags, command: argv }) => {
  const [, sub = 'list', ...args] = positionals
  if (sub == 'serve') {
    const { serveRemote } = await import('./serve.mjs')
    await serveRemote()
    return 0
  }
  if (sub == 'info') {
    const { readInfo } = await import('./info.mjs')
    process.stdout.write(`${JSON.stringify(readInfo())}\n`)
    return 0
  }
  if (sub == 'find' || sub == 'setup') {
    const { runFindCommand, runSetupCommand } = await import('./setup-cli.mjs')
    return sub == 'find' ? runFindCommand({ positionals, flags }) : runSetupCommand({ positionals, flags })
  }
  if (sub == 'exec') {
    const { runExecCommand } = await import('./exec-cli.mjs')
    return runExecCommand({ positionals, flags, argv })
  }
  const command = Object.hasOwn(COMMANDS, sub) ? COMMANDS[sub] : null
  if (!command) throw new Error(`Unknown remote subcommand "${sub}". ${USAGE}`)
  const config = getConfig()
  await startDaemonDetached({ config })
  const call = (method, params = {}, timeoutMs = 10_000) => callRpc(method, params, { config, timeoutMs })
  const { result, text } = await command({ args, flags, call })
  process.stdout.write(flags.json ? `${JSON.stringify(result, null, 2)}\n` : `${text}\n`)
  return 0
}

// callRpc 와 같은 모양이고, 그 메서드를 등록한 컴퓨터의 pbridged 에서 실행한다
export const callRpcOn = (remote) => async (method, params = {}, { timeoutMs = 60_000 } = {}) => {
  const config = getConfig()
  await startDaemonDetached({ config })
  return callRpc('remote.call', { remote, method, params, timeout_ms: timeoutMs }, { config, timeoutMs: timeoutMs + CALL_MARGIN_MS })
}
