import { CODEX_PROFILE_NAME, CODEX_PROVIDER_ID } from '../protocol.mjs'
import { isWindowsTerminalPane } from './panes.mjs'
import { hasControlChars, quotePosix, quoteWindows } from './shell-quote.mjs'

// 세션 하나를 사용자의 터미널에서 여는 셸 명령 한 줄. pbridge tui 의 [c] 와 monitor.snapshot 의 open_command 가 쓴다.
// 다른 컴퓨터의 세션을 여는 ssh 명령은 remote/ssh.mjs 의 openThroughSsh 가 이 명령을 감싸 만든다

const quoteShellArg = (val, platform) => {
  const s = String(val)
  if (platform == 'win32') return /^[A-Za-z0-9_./:\\@=-]+$/.test(s) ? s : quoteWindows(s)
  return /^[A-Za-z0-9_./:@=-]+$/.test(s) ? s : quotePosix(s)
}

// 명령에 넣는 값. 하나라도 안전하게 적을 수 없으면 여는 명령을 내지 않는다
const isWritable = (value, platform) => value == null || (!hasControlChars(value) && quoteShellArg(value, platform) != null)

// 세션 id 는 그 세션이 등록한 값일 수 있다. - 로 시작하면 claude --resume 뒤에서 id 가 아니라 --settings 같은 옵션으로 읽히므로 쓰지 않는다
const SESSION_ID = /^[A-Za-z0-9_][\w.:-]*$/
const sessionIdOf = (id) => (SESSION_ID.test(id ?? '') ? id : null)

const withCwdPrefix = (cwd, cmd, platform) => {
  if (!cwd) return cmd
  const quoted = quoteShellArg(cwd, platform)
  return platform == 'win32' ? `cd /d ${quoted} && ${cmd}` : `cd ${quoted} && ${cmd}`
}

export const buildOpenSessionCommand = (peer, { platform = process.platform } = {}) => {
  if (!peer) return null
  // name 은 세션의 제목일 수 있고 tmux 창을 여는 명령에만 들어간다
  const values = [peer.cwd, peer.claude_settings, ...(peer.exec_mode == 'pane' ? [peer.name, peer.pane_id, peer.tmux_session, peer.tmux_socket] : [])]
  if (!values.every((value) => isWritable(value, platform))) return null
  // A Windows Terminal tab has no command that focuses it (wt.exe focuses tabs by index only). It is the tab
  // titled <runtime>-<name> in the Windows Terminal window named pbridge.
  if (peer.exec_mode == 'pane' && isWindowsTerminalPane(peer.pane_id)) return null

  if (peer.exec_mode == 'pane' && peer.display_state != 'stopped' && (peer.tmux_session || peer.pane_id)) {
    const target = peer.tmux_session
      ? `${peer.tmux_session}:${peer.runtime}-${peer.name}`
      : peer.pane_id
    const sock = peer.tmux_socket ? `-L ${quoteShellArg(peer.tmux_socket, platform)} ` : ''
    return `tmux ${sock}attach -t ${quoteShellArg(target, platform)}`
  }

  if (peer.runtime == 'cc') {
    const jobId = sessionIdOf(peer.job_id)
    if ((peer.source == 'claude-job' || peer.exec_mode == 'background') && jobId) {
      return withCwdPrefix(peer.cwd, `claude attach ${jobId}`, platform)
    }
    const sid = sessionIdOf(peer.resume_session_id || peer.session_id)
    const settings = peer.claude_settings ? ` --settings ${quoteShellArg(peer.claude_settings, platform)}` : ''
    const cmd = sid ? `claude${settings} --resume ${sid}` : `claude${settings} --continue`
    return withCwdPrefix(peer.cwd, cmd, platform)
  }

  if (peer.runtime == 'agy') {
    if (peer.source == 'agy-ide') {
      if (platform == 'darwin') {
        return peer.cwd ? `open -a Antigravity ${quoteShellArg(peer.cwd, platform)}` : 'open -a Antigravity'
      }
      return peer.cwd ? `antigravity ${quoteShellArg(peer.cwd, platform)}` : 'antigravity'
    }
    const sid = sessionIdOf(peer.session_id)
    const cmd = sid ? `agy --resume ${sid}` : 'agy --continue'
    return withCwdPrefix(peer.cwd, cmd, platform)
  }

  if (peer.runtime == 'codex') {
    // Resume with the provider the session recorded; without -c Codex uses the config default.
    const provider = CODEX_PROVIDER_ID.test(peer.provider || '') ? ` -c model_provider=${peer.provider}` : ''
    // 프로필로 띄운 세션은 그 프로필도 넘긴다. provider 표가 프로필 파일에만 있으면 -c 만으로는 이어 갈 수 없다
    const profile = CODEX_PROFILE_NAME.test(peer.codex_profile || '') ? ` -p ${peer.codex_profile}` : ''
    const sid = sessionIdOf(peer.session_id)
    const cmd = sid
      ? `codex${profile} resume${provider} ${sid}`
      : `codex${profile} resume${provider} --last`
    return withCwdPrefix(peer.cwd, cmd, platform)
  }

  if (peer.cwd) {
    const quoted = quoteShellArg(peer.cwd, platform)
    return platform == 'win32' ? `cd /d ${quoted}` : `cd ${quoted}`
  }
  return null
}

// 외부 도구가 등록한 명령(metadata.open_command)과 카드의 명령이 있으면 그것을 쓴다. 등록한 명령은 그 세션이 정한 글이라
// 사용자가 보지 않고 실행하면 안 된다. is_open_command_registered 가 참이면 클라이언트는 보여 주거나 복사하기만 한다
export const attachOpenCommands = (peers) => peers.map((peer) => ({
  ...peer,
  open_command: peer.open_command || buildOpenSessionCommand(peer),
  is_open_command_registered: peer.source == 'broker' && Boolean(peer.open_command),
}))
