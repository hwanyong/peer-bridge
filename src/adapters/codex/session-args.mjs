import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolveSpawnTarget } from '../../runtime/spawn-target.mjs'

// Codex 를 띄울 때 세션 id(PBRIDGE_SESSION)를 셸 명령과 MCP 서버에 넘기는 인자. Codex 는 MCP 서버에 정해진 환경 변수만 넘기므로
// 등록된 서버마다 env 에 더한다. 등록된 설정의 env · env_vars 와 합쳐지고, 설정 파일은 바꾸지 않는다(docs/04-session-permissions.md 2.2절)

const execFileAsync = promisify(execFile)
const LIST_TIMEOUT_MS = 5000

const runMcpList = async ({ bin, profile, cwd, env }, extraArgs = []) => {
  const target = resolveSpawnTarget(bin, [...(profile ? ['-p', profile] : []), 'mcp', 'list', '--json', ...extraArgs])
  const running = execFileAsync(target.command, target.args, { cwd, env, timeout: LIST_TIMEOUT_MS, windowsHide: true })
  running.child.stdin.end()
  return (await running).stdout
}

// JSON 의 문자열은 TOML 의 기본 문자열로도 읽힌다
const toTomlTable = (names, session) =>
  `{${names.map((name) => `${JSON.stringify(name)}={env={PBRIDGE_SESSION=${JSON.stringify(session)}}}`).join(',')}}`

const mcpArgs = async (codex, session) => {
  const servers = JSON.parse(await runMcpList(codex))
  const names = servers.filter(({ enabled, transport }) => enabled && transport?.type == 'stdio').map(({ name }) => name)
  if (names.length == 0) return []
  const args = ['-c', `mcp_servers=${toTomlTable(names, session)}`]
  // Codex 는 받지 못하는 설정이면 턴을 시작하지 않고 끝난다. 같은 인자로 목록을 한 번 더 읽어 확인한다
  await runMcpList(codex, args)
  return args
}

// problem 은 MCP 서버에 세션 id 를 넘기지 못한 이유다. 그래도 Codex 는 띄운다
export const codexSessionArgs = async ({ session, ...codex }) => {
  const shellArgs = ['-c', `shell_environment_policy.set.PBRIDGE_SESSION=${JSON.stringify(session)}`]
  try {
    return { args: [...(await mcpArgs(codex, session)), ...shellArgs], problem: null }
  } catch (err) {
    const reason = String(err.stderr || err.message).trim().split('\n').at(-1)
    return { args: shellArgs, problem: `The MCP servers of this Codex session do not know which session they belong to ("codex mcp list --json" failed: ${reason})` }
  }
}
