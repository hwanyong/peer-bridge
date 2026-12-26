import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { callRpc, startDaemonDetached } from '../client/rpc.mjs'
import { getConfig } from '../config.mjs'
import { LINK_VERSION } from '../protocol.mjs'
import { PACKAGE_VERSION, REQUIRED_NODE_VERSION } from '../version.mjs'
import { TURN_ON_SSH } from './find.mjs'
import { ADD_TIMEOUT_MS } from './hub.mjs'
import { inspectRemote, parseJsonOutput } from './inspect.mjs'
import { change, command, confirm, done, failed, instruction } from './outcome.mjs'
import { RemoteRegistry } from './registry.mjs'
import { addLoginKey, canAskPassword, createLoginKey, findLoginKey, readServer, toKeyLine, trustHostKey } from './ssh-keys.mjs'
import { readSshSettings, runCommand, runSsh, sshFailure } from './ssh.mjs'

// 다른 컴퓨터와 연결하는 단계(pbridge remote setup). 단계마다 먼저 확인하고, 이미 되어 있으면 아무것도 바꾸지 않는다.
// 무엇을 바꿔야 하면 바꿀 것을 적은 confirm 을 내고 멈춘다. 사용자가 확인한 것(approved · hostKey)만 바꾼다.
// AI 확인은 등록 뒤에 한다. macOS 의 SSH 세션은 로그인 Keychain 을 읽지 못해, ssh 로 실행한 pbridge doctor 는 화면에서 로그인한
// AI 를 로그인되지 않은 것으로 낸다. 등록한 뒤에는 실제로 AI 를 띄우는 상대의 pbridged 에서 실행할 수 있다
//
// ctx: name · destination · selfName · approved(Set) · hostKey(확인한 지문 또는 null) · say(진행 중인 일을 알린다) · remote(상대에서 읽은 것)

const PBRIDGE_BIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../bin/pbridge.mjs')
const INSTALL_TIMEOUT_MS = 10 * 60_000
const PING_TIMEOUT_MS = 20_000
const DOCTOR_TIMEOUT_SEC = 150

const setupLine = (ctx, name = ctx.name) => `pbridge remote setup ${name} ${ctx.destination}`
const lastLines = (text, count = 5) => text.trim().split('\n').slice(-count).join('\n')

// ssh 자신이 실패한 원인
const SSH_FAILURES = {
  ADDRESS_NOT_FOUND: () => ['No computer has that address.', [instruction('here', 'Check the spelling, or search the network with "pbridge remote find".')]],
  SSH_OFF: () => ['The computer answered, but SSH is turned off there.', TURN_ON_SSH],
  UNREACHABLE: () => ['The computer did not answer.', [instruction('there', 'Check that it is on, awake and in the same network, and that no firewall blocks SSH.'), ...TURN_ON_SSH]],
  HOST_KEY_UNKNOWN: (ctx) => ['The host key of that computer is not confirmed yet.', [command('here', `${setupLine(ctx)} --step login`)]],
  HOST_KEY_CHANGED: (ctx) => ['The host key of that computer changed.', [command('here', `${setupLine(ctx)} --step login`)]],
  LOGIN_REQUIRED: (ctx) => ['The SSH login without a password does not work.', [command('here', `${setupLine(ctx)} --step login`)]],
  SSH_NOT_INSTALLED: () => ['There is no ssh command on this computer.', [instruction('here', 'Install the OpenSSH client.')]],
  SSH_FAILED: () => ['ssh failed.', []],
}

const describeSshFailure = (ctx, { failure, stderr }) => {
  const [message, next] = SSH_FAILURES[failure](ctx)
  return failed(failure, message, next, { ssh_error: lastLines(stderr) })
}

// 단계를 이어서 실행할 때 앞의 단계가 읽은 것을 다시 쓴다
const readRemote = async (ctx, { isFresh = false } = {}) => {
  if (isFresh || !ctx.remote || ctx.remote.failure) ctx.remote = await inspectRemote(ctx.destination)
  return ctx.remote
}

// ---- login ----

const tryLogin = async ({ destination }) => {
  const result = await runSsh(destination, 'exit 0')
  return { failure: sshFailure(result), stderr: result.stderr }
}

// 상대에서 같은 지문을 내는 명령
const fingerprintCommands = ([{ type }], isWindows) => {
  const file = `ssh_host_${type.toLowerCase()}_key.pub`
  return [command('there', isWindows ? `ssh-keygen -lf %ProgramData%\\ssh\\${file}` : `ssh-keygen -lf /etc/ssh/${file}`, 'Shows the fingerprint on that computer itself.')]
}

const listFingerprints = (fingerprints) => fingerprints.map(({ fingerprint, type }) => `${fingerprint} (${type})`).join(', ')

// 호스트 키를 확인받아 known_hosts 에 적는다. 적었으면 null, 멈춰야 하면 그 결과를 낸다
const confirmHostKey = async (ctx, settings) => {
  const { lines, fingerprints, isWindows, failure } = await readServer(ctx.destination)
  if (failure) return describeSshFailure(ctx, { failure: failure.code ?? 'SSH_FAILED', stderr: failure.stderr })
  const details = { fingerprints, known_hosts: settings.knownHostsFile, given_fingerprint: ctx.hostKey }
  const more = fingerprintCommands(fingerprints, isWindows)
  if (ctx.hostKey && !fingerprints.some(({ fingerprint }) => fingerprint == ctx.hostKey)) {
    return failed('HOST_KEY_MISMATCH', `That computer shows ${listFingerprints(fingerprints)}, not ${ctx.hostKey}. Nothing was saved. Another computer may be answering at this address.`, more, details)
  }
  if (!ctx.hostKey) {
    return confirm('HOST_KEY_UNKNOWN', `This is the first connection to that computer. Compare its host key fingerprint with the one shown on that computer: ${listFingerprints(fingerprints)}`, {
      args: ['--host-key', fingerprints[0].fingerprint],
      changes: [change('here', `Save this host key in ${settings.knownHostsFile}`)],
      more,
      details,
    })
  }
  trustHostKey(settings.knownHostsFile, lines)
  ctx.say(`Saved the host key in ${settings.knownHostsFile}`)
  return null
}

const hostKeyChanged = async (ctx, settings) => {
  const { fingerprints, isWindows } = await readServer(ctx.destination)
  const now = fingerprints.length ? ` It now shows ${listFingerprints(fingerprints)}.` : ''
  return failed(
    'HOST_KEY_CHANGED',
    `The host key of that computer is not the one saved in ${settings.knownHostsFile}.${now} If the system there was not reinstalled, another computer may be answering at this address, so do not continue.`,
    [
      ...(fingerprints.length ? fingerprintCommands(fingerprints, isWindows) : []),
      command('here', `ssh-keygen -f '${settings.knownHostsFile}' -R '${settings.hostLabel}'`, 'Only when that computer was reinstalled and the fingerprints match: removes the old key. Then run this step again.'),
    ],
    { fingerprints, known_hosts: settings.knownHostsFile },
  )
}

const addKeyByHand = (keyLine, { isWindows }) =>
  failed(
    'KEY_NEEDS_MANUAL_SETUP',
    isWindows ? 'pbridge cannot add the login key to a Windows computer. Add it there by hand.' : 'That computer does not accept password logins, so pbridge cannot add the login key. Add it there by hand.',
    [
      instruction('there', `Add this line to ${isWindows ? '%UserProfile%\\.ssh\\authorized_keys, or for an administrator account to %ProgramData%\\ssh\\administrators_authorized_keys' : '~/.ssh/authorized_keys'}: ${keyLine}`),
    ],
    { public_key: keyLine },
  )

// 로그인 키를 만들고(없을 때) 상대에 등록한다
const setUpLoginKey = async (ctx, settings, stderr) => {
  const key = await findLoginKey(settings)
  if (!key.publicKey && key.locked.length > 0) {
    const add = process.platform == 'darwin' ? 'ssh-add --apple-use-keychain' : 'ssh-add'
    return failed('KEY_LOCKED', 'The SSH key on this computer has a passphrase, so pbridged cannot use it by itself.', [command('here', `${add} '${key.locked[0]}'`, 'Unlocks the key for ssh.')], { key_files: key.locked })
  }
  const server = await readServer(ctx.destination)
  // 「Permission denied (publickey,password).」 의 괄호 안이 서버가 받는 방법이다
  const isPasswordAccepted = /\((?:.*,)?(?:password|keyboard-interactive)[,)]/.test(stderr)
  const isManual = server.isWindows || !isPasswordAccepted
  if (key.publicKey && isManual) return addKeyByHand(toKeyLine(key.publicKey), server)

  if (!ctx.approved.has('key')) {
    const message = key.publicKey ? 'The login key of this computer is not registered there.' : 'This computer has no SSH login key.'
    return confirm('LOGIN_REQUIRED', message, {
      args: ['--approve', 'key'],
      changes: [
        ...(key.publicKey ? [] : [change('here', `Create the SSH key ${key.newFile} without a passphrase, so that pbridged can log in by itself`)]),
        ...(isManual ? [] : [change('there', `Add the public key to ~/.ssh/authorized_keys of ${settings.user}. ssh asks for the password of that account; pbridge does not see it${key.publicKey ? `. Key: ${toKeyLine(key.publicKey)}` : ''}`)]),
      ],
      details: { user: settings.user, key_file: key.file, new_key_file: key.publicKey ? null : key.newFile },
    })
  }

  if (!isManual && !canAskPassword()) {
    return failed('PASSWORD_PROMPT_UNAVAILABLE', 'ssh has no terminal to ask for the password.', [command('here', `${setupLine(ctx)} --step login --approve key`, 'Run it in a terminal. An app can give ssh its own dialog instead with SSH_ASKPASS and SSH_ASKPASS_REQUIRE=force.')])
  }
  if (!key.publicKey) {
    await createLoginKey(key.newFile)
    ctx.say(`Created the SSH key ${key.newFile}`)
  }
  const publicKey = key.publicKey ?? (await findLoginKey(settings)).publicKey
  if (isManual) return addKeyByHand(toKeyLine(publicKey), server)
  ctx.say(`Adding the public key there. ssh asks for the password of ${settings.user}`)
  const added = await addLoginKey(ctx.destination, publicKey)
  if (sshFailure(added) == 'LOGIN_REQUIRED') {
    return failed('LOGIN_DENIED', `That computer refused the login of ${settings.user}.`, [
      instruction('here', 'Check the password. If the account has another name there, use <user>@<address>.'),
      instruction('there', 'Mac: System Settings > General > Sharing > Remote Login > "Allow access for" must include this account.'),
    ])
  }
  if (added.code != 0) return failed('KEY_NOT_ADDED', 'The public key could not be written on that computer.', [], { ssh_error: lastLines(added.stderr) })

  const check = await tryLogin(ctx)
  if (!check.failure) return done('The SSH login works without a password.', { changed: true })
  return failed(
    'KEY_NOT_ACCEPTED',
    'The public key is in ~/.ssh/authorized_keys there, but that computer still does not accept it.',
    [instruction('there', 'Only the account itself may be able to write to its home folder, ~/.ssh and ~/.ssh/authorized_keys: chmod go-w ~ ~/.ssh ~/.ssh/authorized_keys. Also check PubkeyAuthentication and AuthorizedKeysFile in the sshd configuration.')],
    { ssh_error: lastLines(check.stderr) },
  )
}

const setUpLogin = async (ctx) => {
  ctx.say(`Checking the SSH login to ${ctx.destination}`)
  const settings = await readSshSettings(ctx.destination)
  const first = await tryLogin(ctx)
  if (!first.failure) return done('The SSH login works without a password.')
  if (first.failure == 'HOST_KEY_CHANGED') return hostKeyChanged(ctx, settings)
  if (first.failure == 'HOST_KEY_UNKNOWN') {
    const stopped = await confirmHostKey(ctx, settings)
    if (stopped) return stopped
  }
  const second = first.failure == 'HOST_KEY_UNKNOWN' ? await tryLogin(ctx) : first
  if (!second.failure) return done('The SSH login works without a password.', { changed: true })
  if (second.failure != 'LOGIN_REQUIRED') return describeSshFailure(ctx, second)
  return setUpLoginKey(ctx, settings, second.stderr)
}

// ---- pbridge ----

const versionDetails = ({ nodeVersion, pbridgeVersion, info }) => ({
  node_there: nodeVersion,
  node_required: REQUIRED_NODE_VERSION,
  pbridge_here: PACKAGE_VERSION,
  pbridge_there: info?.version ?? pbridgeVersion,
})

// 설치 · 판에서 고칠 것. 없으면 null 이다
const pbridgeProblem = ({ isPbridgeInstalled, info, isDaemonOutdated, pbridgeVersion }) => {
  if (!isPbridgeInstalled) return { code: 'PBRIDGE_MISSING', message: 'peer-bridge is not installed on that computer.' }
  if (!info || info.link_version < LINK_VERSION) {
    return { code: 'VERSION_MISMATCH', message: `peer-bridge ${pbridgeVersion ?? '(unknown version)'} on that computer cannot connect to peer-bridge ${PACKAGE_VERSION} here.` }
  }
  if (isDaemonOutdated) return { code: 'DAEMON_OUTDATED', message: `peer-bridge ${info.version} is installed there, but an older pbridged is still running.` }
  return null
}

const nodeProblem = ({ nodeVersion, isMac, isPosix }, details) => {
  const install = isMac ? [command('there', 'brew install node', 'With Homebrew.')] : isPosix ? [] : [command('there', 'winget install OpenJS.NodeJS.LTS')]
  const source = `Node.js ${REQUIRED_NODE_VERSION} or later from https://nodejs.org. Then run this step again.`
  const next = [...install, instruction('there', install.length > 0 ? `Or install ${source}` : `Install ${source}`)]
  if (!nodeVersion) return failed('NODE_MISSING', 'Node.js is not installed on that computer. peer-bridge needs it.', next, details)
  return failed('NODE_TOO_OLD', `Node.js ${nodeVersion} on that computer is too old. peer-bridge needs ${REQUIRED_NODE_VERSION} or later.`, next, details)
}

const setUpPbridge = async (ctx) => {
  ctx.say('Checking Node.js and peer-bridge on that computer')
  const remote = await readRemote(ctx, { isFresh: true })
  if (remote.failure) return describeSshFailure(ctx, remote)
  const details = versionDetails(remote)
  if (!remote.isNodeUsable) return nodeProblem(remote, details)
  if (remote.info?.link_version > LINK_VERSION) {
    return failed('VERSION_MISMATCH', `peer-bridge ${PACKAGE_VERSION} on this computer is too old for peer-bridge ${remote.info.version} there.`, [command('here', `npm install -g peer-bridge@${remote.info.version}`), command('here', 'pbridge daemon stop', 'Ends the headless AI workers here. The next command starts pbridged again.')], details)
  }
  const problem = pbridgeProblem(remote)
  if (!problem) return done(`peer-bridge ${remote.info.version} on that computer can connect to this one.`, { details })

  // 실행할 차례대로 둔다
  const commands = [
    ...(problem.code == 'DAEMON_OUTDATED' ? [] : [`npm install -g peer-bridge@${PACKAGE_VERSION}`, 'pbridge skills install']),
    ...(remote.isDaemonOutdated ? ['pbridge daemon stop'] : []),
  ]
  const EFFECTS = { 'pbridge skills install': ' (adds the peer-bridge skill to the AI apps there)', 'pbridge daemon stop': ' (ends the headless AI workers running there)' }
  if (!ctx.approved.has('install')) {
    return confirm(problem.code, problem.message, { args: ['--approve', 'install'], changes: commands.map((line) => change('there', `Run: ${line}${EFFECTS[line] ?? ''}`)), details })
  }
  for (const line of commands) {
    ctx.say(`Running on that computer: ${line}`)
    const result = await remote.run(line, { timeoutMs: INSTALL_TIMEOUT_MS })
    const failure = sshFailure(result)
    if (failure) return describeSshFailure(ctx, { failure, stderr: result.stderr })
    if (result.code != 0) return failed('INSTALL_FAILED', `"${line}" failed on that computer with exit code ${result.code}.`, [command('there', line, 'Run it there to see the whole output.')], { ...details, output: lastLines(result.stderr || result.stdout, 10) })
  }
  const after = await readRemote(ctx, { isFresh: true })
  if (after.failure) return describeSshFailure(ctx, after)
  const remaining = pbridgeProblem(after)
  if (!remaining) return done(`peer-bridge ${after.info.version} is ready on that computer.`, { changed: true, details: versionDetails(after) })
  return failed(remaining.code, `The commands finished, but this remains: ${remaining.message}`, [command('there', 'npm ls -g peer-bridge', 'Another copy of pbridge may come first on PATH.')], versionDetails(after))
}

// ---- register ----

const callHere = (method, params, timeoutMs) => callRpc(method, params, { config: getConfig(), timeoutMs })

const callThere = (name, method) => callHere('remote.call', { remote: name, method, params: {}, timeout_ms: PING_TIMEOUT_MS }, PING_TIMEOUT_MS + 20_000)

// 상대의 pbridged 까지 요청 하나를 보내고 응답을 받는 데 걸린 시간(ms)
const measureRoundTrip = async (name) => {
  const startedAt = performance.now()
  await callThere(name, 'daemon.ping')
  return Math.round(performance.now() - startedAt)
}

const setUpRegistration = async (ctx) => {
  const { name, destination, selfName } = ctx
  ctx.say('Checking the registration')
  const remote = await readRemote(ctx)
  if (remote.failure) return describeSshFailure(ctx, remote)
  if (!remote.info || pbridgeProblem(remote)) return failed('PBRIDGE_NOT_READY', 'peer-bridge on that computer is not ready.', [command('here', `${setupLine(ctx)} --step pbridge`)])

  const registry = new RemoteRegistry(getConfig())
  const { home_id: homeId } = remote.info
  if (homeId && homeId == registry.homeId) return failed('SAME_COMPUTER', 'That address is this same computer.', [instruction('here', 'Give the address of the other computer.')])
  const named = registry.byName(name)
  if (named && named.home_id != homeId) {
    return failed('REMOTE_NAME_TAKEN', `The name "${name}" is already registered for another computer.`, [
      instruction('here', 'Choose another name.'),
      command('here', `pbridge remote remove ${name}`, 'If that registration is no longer needed.'),
    ])
  }
  const entry = homeId ? registry.byHome(homeId) : null
  if (entry && entry.name != name) {
    return failed('REGISTERED_AS_OTHER_NAME', `That computer is already registered as "${entry.name}".`, [
      command('here', setupLine(ctx, entry.name), 'Uses that name.'),
      command('here', `pbridge remote add ${name} ${destination}`, `Renames it to "${name}".`),
    ], { registered_name: entry.name })
  }
  const isApproved = ctx.approved.has('register')
  if (entry || isApproved) {
    const status = await startDaemonDetached({ config: getConfig() })
    if (status.link_version != LINK_VERSION) {
      return failed('LOCAL_DAEMON_OUTDATED', `peer-bridge ${PACKAGE_VERSION} is installed on this computer, but an older pbridged is still running.`, [command('here', 'pbridge daemon stop', 'Ends the headless AI workers here. The next command starts pbridged again.')])
    }
  }
  const [ping] = entry ? await Promise.allSettled([measureRoundTrip(name)]) : []
  if (ping?.status == 'fulfilled') return done(`Registered as "${name}". A request there and back took ${ping.value} ms.`, { details: { round_trip_ms: ping.value } })
  if (!isApproved) {
    const message = ping ? `Registered as "${name}", but the connection does not work: ${ping.reason.message}` : 'The two computers are not registered with each other.'
    return confirm(ping ? 'CONNECTION_FAILED' : 'NOT_REGISTERED', message, {
      args: ['--approve', 'register'],
      changes: [
        change('here', `Register that computer as "${name}"`),
        change('there', `Register this computer${selfName ? ` as "${selfName}"` : ''}. Through pbridge, each computer can then run anything on the other`),
      ],
    })
  }
  ctx.say('Registering the two computers with each other')
  const { remote: added } = await callHere('remote.add', { name, self_name: selfName, destination }, ADD_TIMEOUT_MS)
  // 상대의 home_id 는 처음 등록할 때 생긴다. 앞에서 읽은 것에는 없을 수 있다
  ctx.remote = null
  const roundTripMs = await measureRoundTrip(name)
  return done(`Registered as "${name}". It calls this computer "${added.self_name}". A request there and back took ${roundTripMs} ms.`, { changed: true, details: { round_trip_ms: roundTripMs, self_name: added.self_name } })
}

// ---- ai ----

const AI = {
  cc: { label: 'Claude Code', login: 'claude auth login' },
  agy: { label: 'Antigravity', login: 'agy login' },
  codex: { label: 'Codex', login: 'codex login' },
}

// agy 는 로그인되지 않은 것을 원인 코드 없이 오류 문장으로 낸다(runtime/doctor.mjs). agy 1.6.4 의 문장은 화면에서 로그인한 적이
// 없으면 「Please sign in to view account usage. …」 이다
const aiState = ({ status, reason, summary }) => {
  if (status == 'missing') return 'not_installed'
  if (reason == 'auth' || (status == 'error' && /authenticat|(log(ged)?|sign(ed)?) ?in/i.test(summary))) return 'login_required'
  if (['ok', 'warn'].includes(status)) return 'ready'
  return reason == 'quota' ? 'limited' : 'problem'
}

const checkAi = async (ctx) => {
  const { name, destination } = ctx
  const loginThere = instruction('there', 'Log in on that computer, in its own terminal. Then run this step again.')
  const entry = new RemoteRegistry(getConfig()).byName(name)
  if (!entry) return failed('REMOTE_NOT_REGISTERED', `No computer is registered as "${name}".`, [command('here', `${setupLine(ctx)} --step register`)])
  ctx.say('Asking the AI apps on that computer whether they are logged in')
  const remote = await readRemote(ctx)
  if (remote.failure) return describeSshFailure(ctx, remote)
  if (!remote.info) return failed('PBRIDGE_NOT_READY', 'peer-bridge on that computer is not ready.', [command('here', `${setupLine(ctx)} --step pbridge`)])
  if (remote.info.home_id != entry.home_id) return failed('REMOTE_NAME_TAKEN', `"${name}" is registered for another computer, not for ${destination}.`, [command('here', `${setupLine(ctx)} --step register`)])
  // 실행할 명령은 그것을 실행할 pbridged 에게서, 등록할 때 정한 키로 맺은 연결로 받는다
  const status = await callThere(name, 'daemon.status')
  const doctor = await runCommand([process.execPath, PBRIDGE_BIN, 'remote', 'exec', name, '--cwd', status.home_dir, '--timeout', String(DOCTOR_TIMEOUT_SEC), '--', ...status.cli_argv, 'doctor', '--json'])
  const report = parseJsonOutput(doctor.stdout)
  if (!report?.results) {
    // 「pbridge remote exec: [코드] 이유」 는 명령이 상대에서 실행되지 않은 이유다(exec-cli.mjs)
    const [, code, reason] = doctor.stderr.match(/^pbridge remote exec: \[(\w+)\] (.+)$/m) ?? []
    return failed(code ?? 'AI_CHECK_FAILED', `The AI apps on that computer could not be checked.${reason ? ` ${reason}` : ''}`, [], reason ? {} : { output: lastLines(doctor.stderr || doctor.stdout) })
  }

  const ais = report.results.map((item) => ({ runtime: item.runtime, name: AI[item.runtime].label, state: aiState(item), version: item.version, summary: item.summary }))
  const inState = (state) => ais.filter((ai) => ai.state == state)
  const details = { ais }
  const waiting = inState('login_required')
  if (waiting.length > 0) {
    const ready = inState('ready').map((ai) => ai.name)
    const others = ready.length ? ` Usable already: ${ready.join(', ')}.` : ''
    return failed('AI_LOGIN_REQUIRED', `Not logged in on that computer: ${waiting.map((ai) => ai.name).join(', ')}.${others}`, [...waiting.map((ai) => command('there', AI[ai.runtime].login, ai.name)), loginThere], details)
  }
  if (inState('not_installed').length == ais.length) return failed('AI_NOT_INSTALLED', 'No AI app is installed on that computer.', [instruction('there', 'Install Claude Code, Antigravity CLI or Codex CLI, and log in.')], details)
  const usable = [...inState('ready'), ...inState('limited')]
  if (usable.length == 0) return failed('AI_NOT_READY', 'No AI app on that computer can take work now.', [command('there', 'pbridge doctor')], details)
  return done(`Usable on that computer: ${usable.map((ai) => (ai.state == 'limited' ? `${ai.name} (usage limit reached for now)` : ai.name)).join(', ')}.`, { details })
}

// 차례대로 실행한다. 앞의 단계가 끝나야 다음 단계를 할 수 있다
export const STEPS = { login: setUpLogin, pbridge: setUpPbridge, register: setUpRegistration, ai: checkAi }

// 사용자가 확인하고 --approve 로 주는 것
export const APPROVALS = ['key', 'install', 'register']
