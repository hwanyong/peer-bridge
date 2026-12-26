import { runCommand } from './ssh.mjs'
import { done, failed, instruction } from './outcome.mjs'

// 연결 도우미의 찾기 단계: 같은 네트워크에서 Bonjour 로 _ssh._tcp 를 알리는 컴퓨터. dns-sd 는 스스로 끝나지 않으므로 시간을 정해 끝낸다
const BROWSE_MS = 3000
const RESOLVE_MS = 2000

const ENTER_ADDRESS = instruction('here', 'Give the address yourself: pbridge remote setup <name> <user>@<address>')
export const TURN_ON_SSH = [
  instruction('there', 'Mac: System Settings > General > Sharing > turn on Remote Login, and check that your account is in "Allow access for".'),
  instruction('there', 'Windows: Settings > System > Optional features > add OpenSSH Server, then start the "OpenSSH SSH Server" service.'),
  instruction('there', 'Linux: install openssh-server and start its service (ssh or sshd).'),
]

// 「 1:45:30.138  이름._ssh._tcp.local. can be reached at 주소.:22 (interface 19)」. 이름은 네트워크의 어느 컴퓨터나 정할 수 있어 주소처럼
// 꾸밀 수 있다. 이 줄의 이름에는 공백이 \032 로 나오므로 줄 전체의 모양으로 가리고, 주소는 호스트 이름의 문자만 받는다
const REACHED = /^ *[\d:.]+ +\S+ can be reached at ([A-Za-z0-9][A-Za-z0-9.-]*?)\.?:(\d+) \(interface -?\d+\)(?: Flags: \S+)?\s*$/m

const browse = async () => {
  const result = await runCommand(['dns-sd', '-B', '_ssh._tcp', 'local.'], { timeoutMs: BROWSE_MS })
  const names = [...result.stdout.matchAll(/^\s*\S+\s+Add\s+\d+\s+\d+\s+\S+\s+_ssh\._tcp\.\s+(.+)$/gm)].map(([, name]) => name)
  return { names: [...new Set(names)], spawnError: result.spawnError }
}

// 광고한 이름의 주소와 포트. 응답이 없으면 null 이다
const resolve = async (name) => {
  const { stdout } = await runCommand(['dns-sd', '-L', name, '_ssh._tcp', 'local.'], { timeoutMs: RESOLVE_MS })
  const [, host, port] = stdout.match(REACHED) ?? []
  if (!host) return null
  return { name, host, port: Number(port), destination: port == '22' ? host : `ssh://${host}:${port}` }
}

export const findComputers = async (say) => {
  if (process.platform != 'darwin') return failed('SEARCH_UNAVAILABLE', 'Searching the network works only on macOS.', [ENTER_ADDRESS])
  say('Looking for computers with SSH turned on in this network')
  const own = await runCommand(['scutil', '--get', 'LocalHostName'])
  const { names, spawnError } = await browse()
  if (spawnError) return failed('SEARCH_UNAVAILABLE', `Cannot run dns-sd: ${spawnError}.`, [ENTER_ADDRESS])
  const found = (await Promise.all(names.map(resolve))).filter((item) => item && item.host != `${own.stdout.trim()}.local`)
  if (found.length == 0) return failed('NO_COMPUTERS', 'No other computer in this network announces SSH.', [...TURN_ON_SSH, ENTER_ADDRESS])
  return done(`Found ${found.length} computer(s) with SSH turned on. If your account name differs there, put it before the address: <user>@<address>.`, { details: { computers: found } })
}
