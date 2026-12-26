import { execFile, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { isProcessAlive } from '../config.mjs'
import { parseJsonArray, runPowerShell, runPowerShellAsync, systemExe } from './windows-tools.mjs'

// 다른 프로세스의 정보를 OS 의 도구로 읽고, 프로세스를 그 자손과 함께 끝낸다.
//   macOS · Linux: ps · lsof(Linux 의 hasFileOpen 은 /proc/<pid>/fd) · 프로세스 그룹 신호
//   Windows: PowerShell 의 Win32_Process(CIM) · tasklist · Restart Manager(rstrtmgr.dll 의 RmGetList) · taskkill /T /F
// 읽는 함수는 도구가 없거나 실패하면 null(readCommandLines · readStartedAt · hasFileOpen) 또는 빈 값을 반환한다. 호출하는 쪽은 그 정보 없이 계속한다.
//
// Windows 에서 자손까지 끝내야 하는 이유: Node 의 process.kill 은 Windows 에서 신호와 상관없이 TerminateProcess 이므로
// 그 프로세스의 SIGTERM 처리기(자손 정리)가 실행되지 않는다. libuv 는 Node 가 띄운 직계 자식을 job object 에 넣어
// 부모가 끝날 때 함께 끝내지만, 그 job 에는 JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK 가 있어 직계 자식이 Node 가 아니면
// (cmd.exe · 네이티브 CLI) 그 자식이 띄운 프로세스는 job 밖에서 남는다.

const isWindows = process.platform == 'win32'

const validPids = (pids) => [...new Set(pids.filter((pid) => Number.isInteger(pid) && pid > 0))]

const PS_MAX_BUFFER = 16 * 1024 * 1024

// ps 는 끝난 pid 가 섞이면 종료 코드 1 로 끝나지만 나머지 pid 의 줄은 낸다
const runPs = (pids) =>
  new Promise((resolve) => {
    execFile('ps', ['-o', 'pid=,command=', '-p', pids.join(',')], { encoding: 'utf8', timeout: 2000, maxBuffer: PS_MAX_BUFFER }, (err, stdout) => {
      // err.code 는 종료 코드(숫자)이거나, 실행하지 못한 이유(ENOENT 등의 글자)다. 제한 시간을 넘겼으면 null 이다
      resolve(err && !Number.isInteger(err.code) ? null : stdout)
    })
  })

const readCommandLinesPs = async (pids) => {
  const stdout = await runPs(pids)
  if (stdout == null) return null
  return new Map(
    stdout.split('\n').flatMap((line) => {
      const m = line.match(/^\s*(\d+)\s+(.*)$/)
      return m ? [[Number(m[1]), m[2]]] : []
    }),
  )
}

// -InputObject 로 넘겨야 항목이 하나일 때도 JSON 배열이 된다(파이프로 넘기면 객체 하나로 풀린다)
const readCommandLinesCim = async (pids) => {
  const filter = pids.map((pid) => `ProcessId=${pid}`).join(' OR ')
  const script = [
    `$rows = @(Get-CimInstance Win32_Process -Filter '${filter}' | ForEach-Object { @{ pid = [int]$_.ProcessId; command = [string]$_.CommandLine } })`,
    'ConvertTo-Json -Compress -InputObject $rows',
  ].join('\n')
  const rows = parseJsonArray(await runPowerShellAsync(script))
  if (rows == null) return null
  return new Map(
    rows.filter((row) => Number.isInteger(row?.pid) && typeof row.command == 'string' && row.command != '').map((row) => [row.pid, row.command]),
  )
}

// pid 마다 명령줄(인자를 공백으로 이은 것). 끝난 pid · 명령줄을 읽을 수 없는 pid 는 빠진다.
// ps · PowerShell 을 실행하지 못했으면 null 이다. 빈 Map(그 pid 가 모두 끝났다)과 구분한다.
// pbridged 가 요청을 처리하면서 부르므로 기다리는 동안 이벤트 루프를 막지 않는다. PowerShell 은 CPU 가 바쁘면 뜨는 데 수 초가 걸린다
export const readCommandLines = async (pids) => {
  const list = validPids(pids)
  if (list.length == 0) return new Map()
  return isWindows ? readCommandLinesCim(list) : readCommandLinesPs(list)
}

// 프로세스가 시작한 시각(ms). ps 의 lstart 는 초 단위의 이 컴퓨터 시각이다. 끝난 pid 이거나 읽지 못하면 null
const readStartedAt = (pid) => {
  if (isWindows) {
    const out = runPowerShell(`([DateTimeOffset](Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CreationDate).ToUnixTimeMilliseconds()`)
    return Number(out?.trim()) || null
  }
  const res = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], {
    encoding: 'utf8',
    env: { ...process.env, LC_ALL: 'C' },
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 2000,
  })
  if (res.error || res.status != 0) return null
  return Date.parse(res.stdout.trim()) || null
}

// Linux 의 lstart 는 부팅 시각에서 계산한 값이라 시계를 맞추면 실제 시작 시각과 몇 초 다를 수 있다
const STARTED_AT_TOLERANCE_MS = 10_000

// recordedMs 에 pid 를 적은 기록의 프로세스가 지금도 그 프로세스인지. 기록보다 늦게 시작했으면 그 pid 를 받은 다른 프로세스다.
// 시작 시각을 읽지 못하면 null
export const isRecordedProcess = (pid, recordedMs) => {
  if (!isProcessAlive(pid)) return false
  const startedAt = readStartedAt(pid)
  if (startedAt == null) return isProcessAlive(pid) ? null : false
  return startedAt <= recordedMs + STARTED_AT_TOLERANCE_MS
}

// 실행 파일 이름. macOS 의 ps 는 경로째 낸다. 끝난 pid 는 null
export const readProcessName = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return null
  if (!isWindows) {
    const res = spawnSync('ps', ['-p', String(pid), '-o', 'comm='], { encoding: 'utf8', timeout: 1000 })
    if (res.error || res.status != 0) return null
    return res.stdout.trim() || null
  }
  // "node.exe","1234","Console","1","45,000 K". 맞는 프로세스가 없으면 따옴표로 시작하지 않는 안내 줄 하나다(언어마다 다르다)
  const res = spawnSync(systemExe('tasklist.exe'), ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', timeout: 5000, windowsHide: true })
  if (res.error || res.status != 0) return null
  const m = res.stdout.match(/^"([^"]*)","(\d+)"/m)
  return m && Number(m[2]) == pid ? m[1] : null
}

// rstrtmgr.dll 의 세션 키는 출력 버퍼다(CCH_RM_SESSION_KEY 32 글자 + NUL). RmGetList 가 ERROR_MORE_DATA(234)이면
// 받을 개수를 needed 로 알려 주고, 0 이면 그 파일을 연 프로세스가 없다
const RESTART_MANAGER_SCRIPT = `Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class PbridgeRestartManager {
  [StructLayout(LayoutKind.Sequential)]
  struct RM_UNIQUE_PROCESS { public int dwProcessId; public System.Runtime.InteropServices.ComTypes.FILETIME ProcessStartTime; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct RM_PROCESS_INFO {
    public RM_UNIQUE_PROCESS Process;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string strAppName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string strServiceShortName;
    public int ApplicationType;
    public uint AppStatus;
    public uint TSSessionId;
    [MarshalAs(UnmanagedType.Bool)] public bool bRestartable;
  }
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
  static extern int RmStartSession(out uint pSessionHandle, int dwSessionFlags, StringBuilder strSessionKey);
  [DllImport("rstrtmgr.dll")]
  static extern int RmEndSession(uint pSessionHandle);
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
  static extern int RmRegisterResources(uint pSessionHandle, uint nFiles, string[] rgsFilenames, uint nApplications, RM_UNIQUE_PROCESS[] rgApplications, uint nServices, string[] rgsServiceNames);
  [DllImport("rstrtmgr.dll")]
  static extern int RmGetList(uint dwSessionHandle, out uint pnProcInfoNeeded, ref uint pnProcInfo, [In, Out] RM_PROCESS_INFO[] rgAffectedApps, ref uint lpdwRebootReasons);
  public static int[] Holders(string file) {
    uint session;
    if (RmStartSession(out session, 0, new StringBuilder(64)) != 0) throw new InvalidOperationException("RmStartSession");
    try {
      if (RmRegisterResources(session, 1, new string[] { file }, 0, null, 0, null) != 0) throw new InvalidOperationException("RmRegisterResources");
      uint needed = 0, count = 0, reasons = 0;
      int listed = RmGetList(session, out needed, ref count, null, ref reasons);
      if (listed == 0) return new int[0];
      if (listed != 234) throw new InvalidOperationException("RmGetList");
      RM_PROCESS_INFO[] infos = new RM_PROCESS_INFO[needed];
      count = needed;
      if (RmGetList(session, out needed, ref count, infos, ref reasons) != 0) throw new InvalidOperationException("RmGetList");
      int[] pids = new int[count];
      for (int i = 0; i < count; i++) pids[i] = infos[i].Process.dwProcessId;
      return pids;
    } finally {
      RmEndSession(session);
    }
  }
}
'@
[PbridgeRestartManager]::Holders($env:PBRIDGE_HOLDER_FILE) -join "\`n"`

const readLsof = (file) => {
  const res = spawnSync('lsof', ['-t', file], { encoding: 'utf8', timeout: 1000 })
  return res.error ? '' : res.stdout || ''
}

// Add-Type 이 C# 을 컴파일하므로 한 번에 수 초가 걸린다. 실패하면 null
const readRestartManager = (file) => runPowerShell(RESTART_MANAGER_SCRIPT, { env: { PBRIDGE_HOLDER_FILE: file }, timeoutMs: 30_000 })

const parsePids = (text) => validPids(text.split(/\r?\n/).map((line) => Number(line.trim())))

// 그 파일을 열어 둔 프로세스의 pid
export const readFileHolders = (file) => parsePids(isWindows ? readRestartManager(file) ?? '' : readLsof(file))

const hasFileOpenWindows = (pid, file) => {
  const text = readRestartManager(file)
  return text == null ? null : parsePids(text).includes(pid)
}

// lsof 가 없는 배포판이 많아 /proc 을 읽는다. 다른 사용자의 프로세스는 EACCES 다
const hasFileOpenProc = (pid, file) => {
  const dir = `/proc/${pid}/fd`
  const target = fs.realpathSync(file)
  try {
    return fs.readdirSync(dir).some((fd) => {
      try {
        return fs.readlinkSync(path.join(dir, fd)) == target
      } catch (err) {
        // 목록을 읽은 뒤 닫힌 fd
        if (err.code == 'ENOENT') return false
        throw err
      }
    })
  } catch {
    return isProcessAlive(pid) ? null : false
  }
}

const canSignal = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

// lsof 는 연 프로세스가 없을 때도, 다른 사용자의 프로세스라 읽지 못할 때도 출력 없이 종료 코드 1 로 끝난다.
// 그래서 신호를 보낼 수 없는(다른 사용자의) 프로세스는 읽지 못한 것으로 판정한다
const hasFileOpenLsof = (pid, file) => {
  const res = spawnSync('lsof', ['-w', '-t', '-a', '-p', String(pid), '--', file], { encoding: 'utf8', timeout: 5000 })
  if (res.error || res.signal) return null
  if (parsePids(res.stdout).includes(pid)) return true
  if (!isProcessAlive(pid)) return false
  return res.stderr.trim() == '' && canSignal(pid) ? false : null
}

// 그 프로세스가 그 파일을 열어 두었는지. 읽지 못하면 null
export const hasFileOpen = (pid, file) => {
  if (!fs.existsSync(file)) return false
  if (isWindows) return hasFileOpenWindows(pid, file)
  return process.platform == 'linux' ? hasFileOpenProc(pid, file) : hasFileOpenLsof(pid, file)
}

// taskkill 은 실행 중인 프로세스의 부모 pid 로 트리를 찾는다. 끝난 pid 면 0 이 아닌 종료 코드로 끝나므로, 그때는 pid 가 끝났는지 본다
const killTree = (pid) => {
  const res = spawnSync(systemExe('taskkill.exe'), ['/PID', String(pid), '/T', '/F'], { encoding: 'utf8', timeout: 10_000, windowsHide: true })
  if (res.status == 0 || !isProcessAlive(pid)) return
  throw new Error(`taskkill /PID ${pid} /T /F exited ${res.status ?? res.error?.code}: ${(res.stdout + res.stderr).trim()}`)
}

const signalIgnoringExited = (pid, signal) => {
  try {
    process.kill(pid, signal)
  } catch (err) {
    if (err.code != 'ESRCH') throw err
  }
}

// 멈춤을 요청하는 방법의 이름(pbridge tui 의 [x] 확인 줄에 낸다)
export const TERMINATION_NAME = isWindows ? 'taskkill /T /F' : 'SIGTERM'

// Node 가 띄운 자식 프로세스(ChildProcess)를 멈춘다. 끝난 자식에는 보내지 않는다(그 pid 를 다른 프로세스가 받았을 수 있다).
// macOS · Linux 는 ChildProcess.kill(signal) 이고, Windows 는 신호와 상관없이 자손까지 taskkill /T /F 로 끝낸다
export const terminateChild = (child, signal = 'SIGTERM') => {
  if (!child?.pid || child.exitCode != null || child.signalCode != null) return
  if (!isWindows) return child.kill(signal)
  killTree(child.pid)
}

// 그 프로세스에 멈춤을 요청한다. macOS · Linux 는 SIGTERM 이므로 그 프로세스의 처리기가 자손을 정리한다.
// Windows 는 처리기를 실행할 방법이 없어 자손까지 taskkill /T /F 로 끝낸다. 이미 끝난 pid 는 넘기고, 권한 없음은 throw 한다
export const requestTermination = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return
  if (isWindows) return killTree(pid)
  signalIgnoringExited(pid, 'SIGTERM')
}

// 멈춤을 요청한 뒤 끝나기를 기다리는 시간. pbridged 는 그동안 워커를 멈춘다
const EXIT_WAIT_MS = 15_000
const KILL_WAIT_MS = 2000

const waitForExit = async (pid, timeoutMs) => {
  const deadline = Date.now() + timeoutMs
  while (isProcessAlive(pid) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, GROUP_POLL_MS))
  return !isProcessAlive(pid)
}

// 그 프로세스에 멈춤을 요청하고 끝날 때까지 기다린다. 응답하지 않는 프로세스는 SIGTERM 의 처리기를 실행하지 못하므로 EXIT_WAIT_MS 뒤에 SIGKILL 을 보낸다.
// 기다리는 동안 그 pid 를 다른 프로세스가 받았을 수 있어 isSame 으로 다시 확인한다
export const terminateProcess = async (pid, isSame) => {
  requestTermination(pid)
  if ((await waitForExit(pid, EXIT_WAIT_MS)) || !isSame()) return
  signalIgnoringExited(pid, 'SIGKILL')
  if (!(await waitForExit(pid, KILL_WAIT_MS))) throw new Error(`Process ${pid} did not end after SIGKILL`)
}

// pid 가 이끄는 프로세스 그룹(macOS · Linux, detached 로 띄운 프로세스)에 신호를 보낸다.
// Windows 에는 콘솔 프로세스에 보낼 신호가 없어, 신호와 상관없이 pid 와 그 자손을 taskkill /T /F 로 끝낸다
export const signalProcessGroup = (pid, signal) => {
  if (!Number.isInteger(pid) || pid <= 0) return
  if (isWindows) return killTree(pid)
  signalIgnoringExited(-pid, signal)
}

// 프로세스 그룹에 멈춤을 요청한 뒤, 끝나지 않으면 SIGKILL 을 보내기까지 기다리는 시간
export const GROUP_KILL_GRACE_MS = 5000
const GROUP_POLL_MS = 100

// Windows 는 그룹이 없어 pid 하나를 본다. taskkill /T 가 자손을 함께 끝내므로 pid 가 끝났으면 그 트리도 끝났다
export const isProcessGroupAlive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false
  if (isWindows) return isProcessAlive(pid)
  try {
    process.kill(-pid, 0)
    return true
  } catch {
    return false
  }
}

// 그룹이 이미 끝났거나 끝낼 권한이 없으면 넘긴다. terminateProcessGroup 이 isProcessGroupAlive 로 다시 본다
export const trySignalProcessGroup = (pid, signal) => {
  try {
    signalProcessGroup(pid, signal)
  } catch {
    // 위 설명
  }
}

// 그 그룹이 끝날 때까지 기다린다. GROUP_KILL_GRACE_MS 가 지나도 남아 있으면 SIGKILL 을 보내고 돌아온다
export const terminateProcessGroup = async (pid, signal = 'SIGTERM') => {
  trySignalProcessGroup(pid, signal)
  const deadline = Date.now() + GROUP_KILL_GRACE_MS
  while (isProcessGroupAlive(pid) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, GROUP_POLL_MS))
  if (isProcessGroupAlive(pid)) trySignalProcessGroup(pid, 'SIGKILL')
}
