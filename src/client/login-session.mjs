import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// macOS 의 SSH 세션에서 pbridged 를 그 사용자의 화면 로그인 세션(launchd 의 gui/<uid> 도메인)에 띄운다. SSH 세션의 프로세스는 로그인
// Keychain 을 읽지 못해, 화면에서 로그인한 claude 와 agy 가 로그인되지 않은 것으로 실행되기 때문이다.
//
// launchd 에 등록하는 것은 pbridged 가 아니라 한 번 실행하고 끝나는 「pbridge daemon start」 다. pbridged 는 그 명령이 detached 로
// 띄우므로, 뜬 것을 확인하고 바로 등록을 지워도 계속 돈다. 그래서 pbridged 가 어떻게 끝나도 launchd 가 다시 띄우지 않고 등록이 남지
// 않는다. plist 는 LaunchAgents 폴더가 아니라 PBRIDGE_HOME 에 만들고 등록한 뒤 지운다

const PBRIDGE_BIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../bin/pbridge.mjs')
const COMMAND_TIMEOUT_MS = 5000
// 이 SSH 세션의 것이라 화면 로그인 세션에 넘기지 않는 변수
const SESSION_VARIABLE = /^(SSH_|XPC_|SECURITYSESSIONID$)/

export const isSshSession = () => process.platform == 'darwin' && Boolean(process.env.SSH_CONNECTION)

const run = (command, args, input = '') => spawnSync(command, args, { input, stdio: ['pipe', 'ignore', 'ignore'], timeout: COMMAND_TIMEOUT_MS }).status == 0

// env 는 pbridged 가 받을 환경 변수다. waitUntilRunning 은 pbridged 가 응답하면 참을 낸다.
// 화면 로그인 세션이 없거나 launchctl 이 실패하면 거짓을 낸다
export const startInLoginSession = async ({ config, env, waitUntilRunning }) => {
  const label = `com.peer-bridge.daemon-start.${process.pid}`
  const domain = `gui/${os.userInfo().uid}`
  const plist = path.join(config.homeDir, `${label}.plist`)
  const job = {
    Label: label,
    ProgramArguments: [config.nodeBin, PBRIDGE_BIN, 'daemon', 'start'],
    EnvironmentVariables: Object.fromEntries(Object.entries(env).filter(([name]) => !SESSION_VARIABLE.test(name))),
    WorkingDirectory: process.cwd(),
    StandardErrorPath: config.logPath,
    RunAtLoad: true,
    AbandonProcessGroup: true,
    // 기본값(Standard)은 launchd 가 CPU 와 디스크 사용을 제한한다
    ProcessType: 'Interactive',
  }
  // 환경 변수에 비밀 값이 있을 수 있어 다른 사용자가 읽지 못하는 파일에 쓴다
  fs.writeFileSync(plist, '', { mode: 0o600 })
  const isRegistered = run('/usr/bin/plutil', ['-convert', 'binary1', '-o', plist, '-'], JSON.stringify(job)) && run('/bin/launchctl', ['bootstrap', domain, plist])
  fs.rmSync(plist, { force: true })
  if (!isRegistered) return false
  const isRunning = await waitUntilRunning()
  run('/bin/launchctl', ['bootout', `${domain}/${label}`])
  return isRunning
}
