import { spawn } from 'node:child_process'
import os from 'node:os'
import { LINK_VERSION, RpcError, createLineSplitter, encodeFrame, toRpcErrorFields } from '../protocol.mjs'
import { terminateChild } from '../runtime/processes.mjs'
import { WINDOWS_NOT_FOUND } from './ssh.mjs'

// 두 pbridged 를 잇는 연결 하나. 줄마다 JSON 하나다.
//   dialLink    등록 명령을 실행한 쪽. argv(ssh …)를 띄우고 그 stdin · stdout 을 쓴다
//   acceptLink  상대 쪽. pbridge remote serve 가 이은 로컬 소켓을 쓴다
// 시작 줄 세 개(받는 쪽의 소개, 거는 쪽의 attach 또는 pair, 받는 쪽의 ok)를 마치면 양쪽 모두 요청을 보낼 수 있다
const STDERR_LINES = 5
const OPENING_TIMEOUT_MS = 10_000
// 닫은 뒤 이 시간이 지나도 상대가 끝내지 않은 소켓 · ssh 를 강제로 끝낸다. 그동안 마지막에 쓴 줄(link.bye)이 나간다
const RELEASE_DELAY_MS = 1000

const parseLine = (line) => {
  try {
    const msg = JSON.parse(line)
    return msg && typeof msg == 'object' ? msg : null
  } catch {
    return null
  }
}

class Link {
  // release() 는 이 연결이 쓰는 소켓 또는 프로세스를 강제로 끝낸다
  constructor({ input, output, release }) {
    this.output = output
    this.release = release
    // 쓰는 쪽(computer.mjs)이 정한다
    this.onClose = null
    this.onMessage = null
    // 읽는 쪽이 정해지기 전에 온 줄. 상대가 ok 와 첫 요청을 한 번에 보내면 두 줄이 같은 data 이벤트로 온다
    this.backlog = []
    this.isOpen = true
    this.reader = null
    this.onOpeningClosed = null

    input.on('data', createLineSplitter((line) => this._receive(line)))
    input.on('close', () => this.close())
    input.on('error', () => this.close())
    output.on('error', () => this.close())
    input.resume()
  }

  _receive(line) {
    const msg = parseLine(line)
    if (!msg || !this.isOpen) return
    if (this.reader) return this.reader(msg)
    if (this.onMessage) return this.onMessage(msg)
    this.backlog.push(msg)
  }

  // 시작 줄을 마친 뒤의 줄을 onMessage 에 넘긴다
  start(onMessage) {
    this.onMessage = onMessage
    for (const msg of this.backlog.splice(0)) onMessage(msg)
  }

  send(msg) {
    if (this.isOpen) this.output.write(encodeFrame(msg))
  }

  // 시작 줄을 읽는다. accepts 가 참인 줄이 올 때까지 앞의 줄을 버린다(로그인 셸의 시작 파일이 stdout 에 글을 낼 수 있다)
  readOpening(accepts, timeoutMs) {
    return new Promise((resolve, reject) => {
      const settle = (finish, value) => {
        clearTimeout(timer)
        this.reader = null
        this.onOpeningClosed = null
        finish(value)
      }
      const timer = setTimeout(
        () => settle(reject, new RpcError('REMOTE_UNREACHABLE', `no answer in ${Math.round(timeoutMs / 1000)}s`)),
        timeoutMs,
      )
      this.reader = (msg) => accepts(msg) && settle(resolve, msg)
      while (this.reader && this.backlog.length > 0) this.reader(this.backlog.shift())
      if (!this.reader) return
      this.onOpeningClosed = () => settle(reject, new RpcError('REMOTE_UNREACHABLE', 'the connection closed before it was ready'))
      if (!this.isOpen) this.onOpeningClosed()
    })
  }

  // 쓴 줄이 나간 뒤에 닫는다
  close() {
    if (!this.isOpen) return
    this.isOpen = false
    this.output.end()
    setTimeout(this.release, RELEASE_DELAY_MS).unref()
    this.onOpeningClosed?.()
    this.onClose?.()
  }
}

// 이 문장은 상대 컴퓨터에도 그대로 보이므로 「이쪽 · 저쪽」 이 아니라 판본으로 가리킨다
const versionError = (theirs, ours) => {
  const mine = { link: LINK_VERSION, version: ours.version }
  const [older, newer] = Number(theirs.pbridge_link) < LINK_VERSION ? [{ link: theirs.pbridge_link, version: theirs.version }, mine] : [mine, { link: theirs.pbridge_link, version: theirs.version }]
  return new RpcError(
    'REMOTE_VERSION',
    `peer-bridge ${older.version} (link ${older.link}) cannot connect to peer-bridge ${newer.version} (link ${newer.link}). Upgrade peer-bridge ${older.version}.`,
  )
}

// 끝난 명령의 stderr 와 종료 코드에서 사용자가 고칠 수 있는 이유를 만든다
const describeExit = ({ argv, stderr, code, spawnError }) => {
  if (spawnError) return `cannot run ${argv[0]}: ${spawnError.code || spawnError.message}`
  const text = stderr.join(' / ')
  const status = code == null ? '' : `exit code ${code}`
  const reason = [text, status].filter(Boolean).join(', ')
  if (code == 127 || text.includes(WINDOWS_NOT_FOUND)) return `${reason}. Install peer-bridge on that computer, or run "pbridge remote setup", which does it with you`
  if (code == 255 && /host key verification failed/i.test(text)) return `${reason}. Run "pbridge remote setup" to check its host key`
  return reason
}

// argv 를 띄워 시작 줄을 마친다. opening(hello) 는 거는 쪽이 보낼 attach · pair 줄을 만든다.
// 실패하면 REMOTE_UNREACHABLE 등의 RpcError 이고 data.exit_code 에 그 명령의 종료 코드를 둔다
export const dialLink = async ({ argv, identity, opening, timeoutMs, signal = null }) => {
  const stderr = []
  const child = spawn(argv[0], argv.slice(1), { cwd: os.homedir(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  const exited = new Promise((resolve) => {
    child.once('error', (spawnError) => resolve({ code: null, spawnError }))
    child.once('close', (code) => resolve({ code, spawnError: null }))
  })
  child.stderr.on(
    'data',
    createLineSplitter((line) => {
      stderr.push(line)
      if (stderr.length > STDERR_LINES) stderr.shift()
    }),
  )
  const link = new Link({ input: child.stdout, output: child.stdin, release: () => terminateChild(child) })
  child.once('close', () => link.close())
  child.once('error', () => link.close())
  // 데몬이 멈추면 연결하는 중인 ssh 도 바로 끝낸다
  signal?.addEventListener('abort', () => link.close(), { once: true })

  const deadline = Date.now() + timeoutMs
  try {
    const hello = await link.readOpening((msg) => msg.pbridge_link != undefined || msg.error, timeoutMs)
    // remote.accept 를 모르는 옛 pbridged 가 돌고 있으면 로컬 RPC 의 오류 줄이 온다
    if (hello.error) throw new RpcError('REMOTE_VERSION', `pbridged on that computer refused the connection: ${hello.error.message}. Upgrade peer-bridge there and run "pbridge daemon stop"`)
    if (hello.pbridge_link != LINK_VERSION) throw versionError(hello, identity)
    link.send({ pbridge_link: LINK_VERSION, version: identity.version, ...opening(hello) })
    const answer = await link.readOpening((msg) => typeof msg.ok == 'boolean', Math.max(1, deadline - Date.now()))
    if (!answer.ok) throw new RpcError(answer.error.code, answer.error.message)
    return { link, hello }
  } catch (err) {
    link.close()
    const isGone = err.code == 'REMOTE_UNREACHABLE'
    // 명령이 스스로 끝났으면 그 종료 코드와 stderr 가 이유다. 제한 시간이 지났으면 아직 실행 중이므로 끝낸다
    const exit = isGone ? await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 300, null))]) : null
    terminateChild(child)
    if (!isGone) throw err
    const reason = exit ? describeExit({ argv, stderr, ...exit }) : [err.message, ...stderr].join(' / ')
    throw new RpcError('REMOTE_UNREACHABLE', reason || err.message, { exit_code: exit?.code ?? null })
  }
}

// 상대의 attach · pair 를 받아 authorize 로 확인한다. 거절하면 이유를 보내고 연결을 닫는다. 거절하면 null 을 낸다
export const acceptLink = async ({ socket, identity, authorize }) => {
  const link = new Link({ input: socket, output: socket, release: () => socket.destroy() })
  link.send({ pbridge_link: LINK_VERSION, ...identity })
  try {
    const opening = await link.readOpening(() => true, OPENING_TIMEOUT_MS)
    if (opening.pbridge_link == undefined) throw new RpcError('REMOTE_NOT_REGISTERED', 'The first line must be an attach or pair request.')
    if (opening.pbridge_link != LINK_VERSION) throw versionError(opening, identity)
    const entry = await authorize(opening)
    link.send({ ok: true })
    return { link, entry, opening }
  } catch (err) {
    link.send({ ok: false, error: toRpcErrorFields(err) })
    link.close()
    return null
  }
}
