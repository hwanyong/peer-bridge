import fs from 'node:fs'
import { isProcessAlive } from '../config.mjs'
import { hasFileOpen, readCommandLines, terminateProcess } from './processes.mjs'

// pid 파일(pbridged.pid)의 pid 가 이 PBRIDGE_HOME 의 pbridged 인지 판정한다.
// 컴퓨터를 다시 시작하거나 pbridged 가 SIGKILL 로 끝나면 파일이 남고, 그 pid 를 다른 프로그램이나 다른 PBRIDGE_HOME 의 pbridged 가 쓸 수 있다.
// pbridged 는 실행하는 동안 이 PBRIDGE_HOME 의 state.db 를 열어 두므로, 그 프로세스가 state.db 를 열고 있는지를 본다.
// pbridged 에 요청을 보내지 않으므로 응답하지 않는 pbridged 도 판정하고, pid 파일의 내용은 0.11.11 과 같은 숫자 하나다

// 파일이 없거나 pid 가 아니면 null
export const readDaemonPid = (pidPath) => {
  try {
    const pid = Number(fs.readFileSync(pidPath, 'utf8').trim())
    return Number.isInteger(pid) && pid > 0 ? pid : null
  } catch (err) {
    if (err.code == 'ENOENT') return null
    throw err
  }
}

const judge = async (pid, dbPath) => {
  if (pid == null || pid == process.pid || !isProcessAlive(pid)) return 'absent'
  const isOpen = hasFileOpen(pid, dbPath)
  if (isOpen != null) return isOpen ? 'running' : 'absent'
  // 열어 둔 파일을 읽지 못했다(다른 사용자의 프로세스, lsof 없음). 명령줄에 pbridge 가 없으면 pbridged 가 아니다
  const command = (await readCommandLines([pid]))?.get(pid)
  return command != null && !command.includes('pbridge') ? 'absent' : 'unknown'
}

// state 는 running(이 PBRIDGE_HOME 의 pbridged 가 실행 중) · absent(아님) · unknown(판정하지 못함)
export const findDaemonProcess = async (config) => {
  const pid = readDaemonPid(config.pidPath)
  return { pid, state: await judge(pid, config.dbPath) }
}

export const unknownDaemonMessage = (config, pid) =>
  `Cannot tell whether process ${pid} in ${config.pidPath} is the pbridged of ${config.homeDir}: its open files could not be read. ` +
  `If it is another program, delete ${config.pidPath} and run the command again.`

// pid 파일의 pbridged 를 끝낸다. 다른 프로세스면 아무것도 하지 않고, 판정하지 못하면 이유를 throw 한다
export const terminateDaemonProcess = async (config) => {
  const { pid, state } = await findDaemonProcess(config)
  if (state == 'unknown') throw new Error(unknownDaemonMessage(config, pid))
  if (state == 'running') await terminateProcess(pid, () => hasFileOpen(pid, config.dbPath) == true)
}
