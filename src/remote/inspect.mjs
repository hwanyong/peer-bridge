import { LINK_VERSION } from '../protocol.mjs'
import { REQUIRED_NODE_VERSION } from '../version.mjs'
import { remoteCommands, runSsh, sshFailure } from './ssh.mjs'

// 상대 컴퓨터의 Node.js · pbridge · pbridged 를 ssh 로 읽는다. 상대에서 아무것도 바꾸거나 띄우지 않는다
const READ_TIMEOUT_MS = 40_000
const NOT_FOUND = 127

// 셸의 시작 파일이 낸 글이 앞에 있을 수 있어, 「{」 로 시작하는 줄부터 끝까지가 JSON 인 것을 찾는다
export const parseJsonOutput = (text) => {
  const lines = text.split('\n')
  for (const index of lines.keys()) {
    if (!lines[index].startsWith('{')) continue
    try {
      return JSON.parse(lines.slice(index).join('\n'))
    } catch {
      // 다음 줄부터 다시 본다
    }
  }
  return null
}

const readVersion = ({ code, stdout }) => (code == 0 ? (stdout.match(/^v?(\d+\.\d+\.\d+\S*)\s*$/m)?.[1] ?? null) : null)

const isAtLeast = (version, required) => {
  const [a, b] = [version, required].map((text) => text.split('.').map((part) => Number.parseInt(part, 10)))
  const index = a.findIndex((part, i) => part != b[i])
  return index == -1 || a[index] > b[index]
}

// 상대에서 명령 하나를 실행하는 함수. 상대가 Windows 인지는 sh 로 실행하는 명령이 되는지로 가린다
const openShell = async (destination) => {
  const probe = await runSsh(destination, remoteCommands('uname -s')[0], { timeoutMs: READ_TIMEOUT_MS })
  const failure = sshFailure(probe)
  if (failure) return { failure, stderr: probe.stderr }
  const isPosix = probe.code == 0
  const run = (line, options) => runSsh(destination, remoteCommands(line)[isPosix ? 0 : 1], options)
  return { failure: null, isPosix, isMac: /^Darwin$/m.test(probe.stdout), run }
}

export const inspectRemote = async (destination) => {
  const shell = await openShell(destination)
  if (shell.failure) return shell
  const read = (line) => shell.run(line, { timeoutMs: READ_TIMEOUT_MS })
  const results = await Promise.all(['node --version', 'pbridge --version', 'pbridge remote info', 'pbridge daemon status --json'].map(read))
  const broken = results.find(sshFailure)
  if (broken) return { failure: sshFailure(broken), stderr: broken.stderr }
  const [node, pbridge, info, daemon] = results
  const nodeVersion = readVersion(node)
  const infoJson = info.code == 0 ? parseJsonOutput(info.stdout) : null
  const daemonJson = parseJsonOutput(daemon.stdout)
  return {
    ...shell,
    nodeVersion,
    isNodeUsable: nodeVersion != null && isAtLeast(nodeVersion, REQUIRED_NODE_VERSION),
    // Windows 의 셸은 없는 명령에 127 을 내지 않는다
    isPbridgeInstalled: pbridge.code == 0 || (shell.isPosix && pbridge.code != NOT_FOUND),
    pbridgeVersion: readVersion(pbridge),
    // 이 명령을 모르는 판이면 null 이다
    info: infoJson?.link_version ? infoJson : null,
    // 설치한 판과 별개로, 올리기 전에 띄운 pbridged 가 아직 실행 중일 수 있다
    isDaemonOutdated: daemonJson?.running == true && daemonJson.link_version != LINK_VERSION,
  }
}
