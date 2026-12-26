import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { RpcError } from '../protocol.mjs'
import { runCommand, runSsh, sshFailure } from './ssh.mjs'

// 연결 도우미의 SSH 로그인 단계가 쓰는 것: 상대가 내는 호스트 키, 이 컴퓨터의 로그인 키, 상대의 authorized_keys

// 상대의 ssh 서버가 내는 호스트 키와 서버 이름을 읽는다. 받은 키는 임시 파일에만 적으므로 사용자의 known_hosts 는 바뀌지 않고,
// 인증 방법을 none 으로 정해 이 컴퓨터의 키나 비밀번호를 보내지 않는다. ssh 로 읽으므로 사용자 설정의 주소 · 포트 · ProxyJump 가 적용된다
export const readServer = async (destination) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'pbridge-hostkey-'))
  const file = path.join(folder, 'known_hosts')
  const options = [`UserKnownHostsFile="${file}"`, 'GlobalKnownHostsFile=none', 'StrictHostKeyChecking=accept-new', 'PreferredAuthentications=none', 'LogLevel=DEBUG1']
  const result = await runSsh(destination, 'exit', { options })
  const hasKey = fs.existsSync(file)
  const lines = hasKey ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : []
  const { stdout } = hasKey ? await runCommand(['ssh-keygen', '-lf', file]) : { stdout: '' }
  fs.rmSync(folder, { recursive: true, force: true })
  return {
    lines,
    // 「256 SHA256:… 10.0.0.5 (ED25519)」
    fingerprints: [...stdout.matchAll(/^\d+ (SHA256:\S+) .*\((\S+)\)$/gm)].map(([, fingerprint, type]) => ({ fingerprint, type })),
    isWindows: /remote software version \S*Windows/i.test(result.stderr),
    failure: hasKey ? null : { code: sshFailure(result), stderr: result.stderr.replace(/^debug1:.*\r?\n?/gm, '').trim() },
  }
}

// 파일의 끝에 줄바꿈이 없으면 넣고 잇는다
export const trustHostKey = (file, lines) => {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
  fs.appendFileSync(file, `${before == '' || before.endsWith('\n') ? '' : '\n'}${lines.join('\n')}\n`, { mode: 0o600 })
}

// 보안 키(sk-…)는 로그인할 때마다 사용자가 눌러야 하므로 pbridged 가 쓸 수 없다
const isUsablePublicKey = (line) => /^(ssh|ecdsa)-\S+ \S+/.test(line)

const agentEnv = (identityAgent) => (identityAgent && identityAgent != 'SSH_AUTH_SOCK' ? { ...process.env, SSH_AUTH_SOCK: identityAgent } : process.env)

// 비밀번호 없이 쓸 수 있는 이 컴퓨터의 로그인 키를 찾는다. { publicKey } 이거나, 없으면 publicKey 가 null 이다.
// locked 는 암호가 걸려 있고 ssh-agent 에도 없는 키 파일, newFile 은 새 키를 만들 자리다
export const findLoginKey = async ({ identityFiles, identityAgent }) => {
  const newFile = identityFiles.find((file) => path.basename(file) == 'id_ed25519') ?? identityFiles[0]
  const files = identityFiles.filter((file) => fs.existsSync(file))
  for (const file of files) {
    // -P '' 로 읽히면 암호가 없는 키다. 공개 키만 나온다
    const { code, stdout } = await runCommand(['ssh-keygen', '-y', '-P', '', '-f', file])
    if (code == 0 && isUsablePublicKey(stdout)) return { publicKey: stdout.trim(), file, locked: [], newFile }
  }
  const agent = identityAgent == 'none' ? null : await runCommand(['ssh-add', '-L'], { env: agentEnv(identityAgent) })
  const publicKey = agent?.code == 0 ? agent.stdout.split('\n').find(isUsablePublicKey)?.trim() : null
  return { publicKey: publicKey ?? null, file: null, locked: files, newFile }
}

// 암호가 없는 키를 만든다. 암호가 있으면 pbridged 가 스스로 다시 연결할 수 없다. 이미 있는 파일은 ssh-keygen 이 바꾸지 않는다
export const createLoginKey = async (file) => {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const { code, stderr } = await runCommand(['ssh-keygen', '-q', '-t', 'ed25519', '-N', '', '-f', file])
  if (code != 0) throw new RpcError('KEY_NOT_CREATED', `ssh-keygen could not create ${file}: ${stderr.trim()}`)
}

// 공개 키의 설명에 든 문자가 상대의 셸에서 뜻을 갖지 않게 한다
export const toKeyLine = (publicKey) => {
  const [type, body, ...comment] = publicKey.split(/\s+/)
  return [type, body, comment.join('-').replace(/[^\w@.+-]/g, '-')].filter(Boolean).join(' ')
}

const addKeyScript = (line) => {
  const [type, body] = line.split(' ')
  return `umask 077
cd "$HOME" && mkdir -p .ssh && touch .ssh/authorized_keys || exit 1
file=.ssh/authorized_keys
grep -qF '${type} ${body}' "$file" && exit 0
[ -s "$file" ] && [ -n "$(tail -c 1 "$file")" ] && echo >> "$file"
echo '${line}' >> "$file"
`
}

// ssh 가 비밀번호를 물을 수 있는가. ssh 는 이 프로세스의 터미널을 직접 열고, 터미널이 없으면 SSH_ASKPASS 의 프로그램을 부른다
export const canAskPassword = () => {
  const { SSH_ASKPASS, SSH_ASKPASS_REQUIRE, DISPLAY } = process.env
  if (SSH_ASKPASS && (['force', 'prefer'].includes(SSH_ASKPASS_REQUIRE) || DISPLAY)) return true
  if (process.platform == 'win32') return Boolean(process.stdin.isTTY)
  try {
    fs.closeSync(fs.openSync('/dev/tty', 'r+'))
    return true
  } catch {
    return false
  }
}

// 비밀번호로 로그인해 공개 키를 상대의 authorized_keys 에 더한다. 비밀번호는 ssh 가 묻고 이 프로세스를 지나지 않는다.
// 이미 있으면 바꾸지 않는다
export const addLoginKey = (destination, publicKey) => {
  const options = ['BatchMode=no', 'PubkeyAuthentication=no', 'PreferredAuthentications=keyboard-interactive,password']
  return runSsh(destination, 'exec sh -s', { options, input: addKeyScript(toKeyLine(publicKey)), onStderr: (text) => process.stderr.write(text) })
}
