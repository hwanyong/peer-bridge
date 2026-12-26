import { execFile } from 'node:child_process'
import { runPowerShellAsync } from './windows-tools.mjs'

// 이 컴퓨터의 사용자에게 OS 알림을 낸다. 운영체제에 든 프로그램만 쓴다:
//   macOS     osascript 의 display notification
//   Linux     notify-send(libnotify). 없는 배포판도 있다
//   Windows   Windows PowerShell 5.1 에서 부르는 Windows.UI.Notifications
// 글은 스크립트 글자에 넣지 않고 인자나 환경 변수로 넘긴다. 내지 못한 이유는 stderr(pbridged 의 로그)에 적고 실패로 보지 않는다.
// 알림이 없어도 요청은 pbridge approvals 목록에 있다
const NOTICE_TIMEOUT_MS = 10_000

const APPLE_SCRIPT = ['on run argv', 'display notification (item 2 of argv) with title (item 1 of argv)', 'end run'].flatMap((line) => ['-e', line])

// 시작 메뉴에 등록된 앱의 이름으로만 알림을 낼 수 있어 Windows PowerShell 의 AppUserModelID 를 쓴다
const TOAST_SCRIPT = `[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
$xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
$texts = $xml.GetElementsByTagName('text')
$texts.Item(0).AppendChild($xml.CreateTextNode($env:PBRIDGE_NOTICE_TITLE)) | Out-Null
$texts.Item(1).AppendChild($xml.CreateTextNode($env:PBRIDGE_NOTICE_TEXT)) | Out-Null
$app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show([Windows.UI.Notifications.ToastNotification]::new($xml))
'shown'`

const report = (reason) => process.stderr.write(`Cannot show a notification: ${reason}\n`)

const run = (file, args) => execFile(file, args, { timeout: NOTICE_TIMEOUT_MS }, (err) => err && report(err.message))

const showToast = async (title, text) => {
  const out = await runPowerShellAsync(TOAST_SCRIPT, { env: { PBRIDGE_NOTICE_TITLE: title, PBRIDGE_NOTICE_TEXT: text }, timeoutMs: NOTICE_TIMEOUT_MS })
  if (out == null) report('PowerShell failed')
}

export const showUserNotice = (config, { title, text }) => {
  if (!config.hasUserNotices) return
  if (process.platform == 'darwin') run('/usr/bin/osascript', [...APPLE_SCRIPT, title, text])
  else if (process.platform == 'win32') showToast(title, text)
  else run('notify-send', ['--', title, text])
}
