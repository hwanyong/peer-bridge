import { spawn } from 'node:child_process'
import { resolveRuntimeBin } from '../config.mjs'
import { RpcError } from '../protocol.mjs'
import { GROUP_KILL_GRACE_MS, terminateChild, terminateProcessGroup } from './processes.mjs'
import { resolveSpawnTarget } from './spawn-target.mjs'

// 명령 하나를 셸 없이 실행하고, 쓰는 쪽이 요청할 때마다 출력을 한 묶음씩 낸다(pbridge remote exec).
// 읽지 않은 출력이 BUFFER_BYTES 를 넘으면 명령의 stdout · stderr 를 더 읽지 않으므로, 출력이 커도 메모리가 늘지 않는다.
// 응답을 받지 못한 쪽이 같은 요청을 다시 보내도 결과가 같다: read 는 seq, write 는 offset 으로 다시 온 요청을 가린다

const BUFFER_BYTES = 256 * 1024
// 낼 것이 없을 때 read · write 가 빈 답을 내기까지 기다리는 시간
export const EXEC_POLL_MS = 10_000
// 멈춘 뒤에도 그룹을 떠난 프로세스가 파이프를 잡고 있으면 이 시간 뒤에 파이프를 닫는다
const DRAIN_MS = 1000

const isWindows = process.platform == 'win32'

const toStartError = (err, command) => {
  if (err.code == 'ENOENT') return new RpcError('COMMAND_NOT_FOUND', `Command not found: ${command}`)
  if (err.code == 'EACCES') return new RpcError('COMMAND_NOT_EXECUTABLE', `Permission denied: ${command}`)
  // .cmd · .bat 는 cmd.exe 만 실행할 수 있고, cmd.exe 는 인자를 다시 해석한다. 거치게 할지는 부르는 쪽이 정한다
  if (err.code == 'BATCH_FILE') return new RpcError('COMMAND_NOT_EXECUTABLE', `${err.file} is a batch file, which only cmd.exe can run. Run it as: cmd /c ${command} ...`)
  return new RpcError('COMMAND_NOT_STARTED', `Cannot start ${command}: ${err.message}`)
}

// Windows 의 spawn 은 이름만 받으면 .exe 만 찾는다. npm · pbridge 처럼 .cmd 로 설치된 명령도 PATH 에서 찾는다
const findCommand = (command) => (isWindows && !/[\\/.]/.test(command) ? resolveRuntimeBin(command) : command)

class CommandRun {
  constructor({ child, timeoutSec, isGroupLeader }) {
    this.child = child
    this.isGroupLeader = isGroupLeader
    this.chunks = []
    this.size = 0
    this.batch = { seq: 0, result: null }
    this.received = 0
    // 끝난 뒤 { code, signal, isTimedOut }
    this.exit = null
    this.isTimedOut = false
    this.stopping = null
    this.wake = null

    for (const stream of ['stdout', 'stderr']) child[stream].on('data', (data) => this._keep(stream, data))
    // 명령이 stdin 을 읽지 않고 끝나면 EPIPE 가 온다. write 가 isClosed 로 알린다
    child.stdin.on('error', () => {})
    this.timer = timeoutSec == null ? null : setTimeout(() => this._expire(), timeoutSec * 1000)
    child.once('close', (code, signal) => {
      clearTimeout(this.timer)
      this.exit = { code, signal, isTimedOut: this.isTimedOut }
      this.wake?.()
    })
  }

  _expire() {
    this.isTimedOut = true
    this.stop()
  }

  // child_process 는 명령이 끝나면 멈춰 둔 스트림을 다시 흐르게 하므로, 넘칠 때마다 멈춘다
  _keep(stream, data) {
    this.chunks.push({ stream, data })
    this.size += data.length
    if (this.size >= BUFFER_BYTES) this._eachOutput((output) => output.pause())
    this.wake?.()
  }

  _eachOutput(change) {
    change(this.child.stdout)
    change(this.child.stderr)
  }

  // seq 는 1 부터 하나씩 늘린다. 앞의 seq 를 다시 물으면 같은 묶음을 낸다. exit 이 있는 묶음이 마지막이다
  read(seq) {
    if (seq == this.batch.seq) return this.batch.result
    if (seq != this.batch.seq + 1) throw new RpcError('INVALID_PARAMS', `"seq" must be ${this.batch.seq + 1}`)
    this.batch = { seq, result: this._nextBatch() }
    return this.batch.result
  }

  async _nextBatch() {
    if (this.chunks.length == 0 && !this.exit) await this._untilOutput()
    const chunks = this.chunks
    this.chunks = []
    this.size = 0
    this._eachOutput((output) => output.resume())
    return { chunks, exit: this.exit }
  }

  _untilOutput() {
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer)
        this.wake = null
        resolve()
      }
      const timer = setTimeout(finish, EXEC_POLL_MS)
      this.wake = finish
    })
  }

  // data 는 stdin 의 offset 자리부터다. 명령이 앞의 것을 읽어 갈 때까지 기다린다. isDrained 가 거짓이면 아직 읽지 않은 것이므로 빈 data 로
  // 다시 부른다. isClosed 면 더 받지 않는다
  async write({ offset, data, isEnd }) {
    const { stdin } = this.child
    if (offset == this.received && stdin.writable) {
      this.received += data.length
      if (data.length > 0) stdin.write(data)
      if (isEnd) stdin.end()
    }
    if (stdin.writable && stdin.writableNeedDrain) await this._untilDrained(stdin)
    return { isDrained: !stdin.writableNeedDrain, isClosed: !stdin.writable }
  }

  _untilDrained(stdin) {
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer)
        stdin.off('drain', finish)
        stdin.off('close', finish)
        resolve()
      }
      const timer = setTimeout(finish, EXEC_POLL_MS)
      stdin.once('drain', finish)
      stdin.once('close', finish)
    })
  }

  // 끝날 때까지 기다린다. 이미 끝난 명령이 남긴 백그라운드 프로세스는 건드리지 않는다
  stop() {
    if (this.exit) return Promise.resolve()
    this.stopping ??= this._terminate()
    return this.stopping
  }

  async _terminate() {
    clearTimeout(this.timer)
    if (this.isGroupLeader) await terminateProcessGroup(this.child.pid)
    else await this._terminateAlone()
    setTimeout(() => this._eachOutput((output) => output.destroy()), DRAIN_MS).unref()
  }

  async _terminateAlone() {
    const exited = new Promise((resolve) => this.child.once('exit', resolve))
    terminateChild(this.child)
    const timer = setTimeout(() => terminateChild(this.child, 'SIGKILL'), GROUP_KILL_GRACE_MS)
    if (this.child.exitCode == null && this.child.signalCode == null) await exited
    clearTimeout(timer)
  }
}

// 명령이 시작되면 CommandRun 을 낸다. 시작하지 못하면 COMMAND_* 오류다. cwd 가 없는 폴더여도 COMMAND_NOT_FOUND 로 보이므로 먼저 확인한다.
// isDetached 면 명령이 자기 프로세스 그룹을 이끌고, 멈출 때 자손까지 멈춘다. 아니면 부른 프로세스의 그룹에 남아 그 그룹이 받는 신호를 함께 받는다
export const startCommand = ({ argv, cwd, env, timeoutSec = null, isDetached }) =>
  new Promise((resolve, reject) => {
    const [command] = argv
    try {
      const target = resolveSpawnTarget(findCommand(command), argv.slice(1))
      const child = spawn(target.command, target.args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: isDetached && !isWindows, windowsHide: true })
      child.once('error', (err) => reject(toStartError(err, command)))
      child.once('spawn', () => resolve(new CommandRun({ child, timeoutSec, isGroupLeader: isDetached || isWindows })))
    } catch (err) {
      reject(toStartError(err, command))
    }
  })
