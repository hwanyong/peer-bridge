// 터미널 수명(terminal.md 1절). 켠 것을 모두 기억했다가 close 에서 되돌린다.

import { writeSync } from 'node:fs'
import { constants as osConstants } from 'node:os'

const ENTER = [
  '\x1b[?1049h',            // 대체 화면
  '\x1b[?25l',              // 커서 숨김
  '\x1b[?1003h\x1b[?1006h', // 모든 마우스 움직임 보고 · SGR 형식
  '\x1b[?1004h',            // 포커스 이벤트
  '\x1b[?7l',               // 자동 줄바꿈 끔
].join('')

const LEAVE = [
  '\x1b[0m',
  '\x1b[?7h',
  '\x1b[?1004l',
  '\x1b[?1006l\x1b[?1003l',
  '\x1b[?25h',
  '\x1b[?1049l',
].join('')

const KITTY_PUSH = '\x1b[>11u'
const KITTY_POP = '\x1b[<u'

const FALLBACK_SIZE = { cols: 80, rows: 24 }

export const openTerminal = () => {
  const { stdin, stdout } = process
  const state = { open: true, kittyPushed: false }

  // 켜고 끄는 시퀀스는 동기로 쓴다. 복구 경로(exit 처리기 안)에서는 비동기 쓰기가 끝나기 전에 프로세스가 끝난다.
  const writeNow = (str) => writeSync(stdout.fd, str)

  const term = {
    write: (str) => stdout.write(str),
    // 소리 bell backend(audio.md 5절). screen.flush 와 같은 stdout.write 라 프레임 바이트열 사이에 끼지 않는다
    bell: () => term.write('\x07'),
    onData: (handler) => stdin.on('data', handler),
    onResize: (handler) => stdout.on('resize', () => handler(term.size())),
    size: () => ({ cols: stdout.columns ?? FALLBACK_SIZE.cols, rows: stdout.rows ?? FALLBACK_SIZE.rows }),
    pending: () => stdout.writableLength,
    setKitty: (on) => {
      if (on == state.kittyPushed) return
      state.kittyPushed = on
      writeNow(on ? KITTY_PUSH : KITTY_POP)
    },
    close: () => {
      if (!state.open) return
      state.open = false
      // kitty 키보드 모드 스택은 화면마다 따로이므로 대체 화면을 떠나기 전에 pop 한다
      term.setKitty(false)
      writeNow(LEAVE)
      if (stdin.isTTY) stdin.setRawMode(false)
      stdin.pause()
    },
  }

  const failWith = (error) => {
    term.close()
    process.stderr.write(`${error?.stack ?? error}\n`)
    process.exit(1)
  }

  // 신호로 끝날 때의 종료 코드는 셸 관례대로 128 + 신호 번호다.
  const quitOnSignal = (signal) => {
    term.close()
    process.exit(128 + osConstants.signals[signal])
  }

  process.on('exit', term.close)
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, quitOnSignal)
  process.on('uncaughtException', failWith)
  process.on('unhandledRejection', failWith)

  if (stdin.isTTY) stdin.setRawMode(true)
  stdin.resume()
  writeNow(ENTER)
  return term
}
