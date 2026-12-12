// 터미널 기능 질의(terminal.md 1.1절). 질의 묶음 끝에 DA1 을 붙여, DA1 응답이 온 시각에 앞 질의의 응답이 없으면 미지원으로 확정한다.

const STAGE_TIMEOUT_MS = 500
const KITTY_QUERY = '\x1b[?u'
const DA1_QUERY = '\x1b[c'
// 커서를 맨 왼쪽 위로 옮겨 모호 폭 글자 하나를 쓰고 커서 위치를 묻는다
const WIDTH_QUERY = '\x1b[1;1H·\x1b[6n'
// kitty 플래그 1(구분) + 2(이벤트 종류) + 8(모든 키를 이스케이프로)
const KITTY_FLAGS_REQUIRED = 11

export const createProbe = (term, { kitty, ascii }) => {
  const state = { stage: 0, deadline: 0, kittyReply: null, cprCol: null }
  const probe = {
    done: false,
    result: { kitty: false, ambiguousWide: null },
  }

  const finish = () => {
    state.stage = 3
    probe.done = true
  }

  const widthFromCol = (col) => (col == 2 ? false : col == 3 ? true : null)

  const enterStage2 = (nowMs) => {
    state.stage = 2
    state.deadline = nowMs + STAGE_TIMEOUT_MS
    state.kittyReply = null
    term.setKitty(true)
    term.write(KITTY_QUERY + DA1_QUERY)
  }

  const onDa1 = (nowMs) => {
    if (state.stage == 1) {
      if (ascii == 'auto') probe.result.ambiguousWide = widthFromCol(state.cprCol)
      if (kitty == 'auto' && state.kittyReply != null) enterStage2(nowMs)
      else finish()
      return
    }
    const supported = state.kittyReply != null && (state.kittyReply & KITTY_FLAGS_REQUIRED) == KITTY_FLAGS_REQUIRED
    if (supported) probe.result.kitty = true
    else term.setKitty(false)
    finish()
  }

  const onTimeout = () => {
    // 1단계 초과: kitty 아님, ambiguousWide 는 null(기본 글자표). 2단계 초과: 켠 push 를 되돌린다
    if (state.stage == 2) term.setKitty(false)
    probe.result.kitty = false
    probe.result.ambiguousWide = null
    finish()
  }

  probe.start = (nowMs) => {
    const query = (kitty == 'auto' ? KITTY_QUERY : '') + (ascii == 'auto' ? WIDTH_QUERY : '')
    if (query == '') {
      finish()
      return
    }
    state.stage = 1
    state.deadline = nowMs + STAGE_TIMEOUT_MS
    term.write(query + DA1_QUERY)
  }

  probe.handle = (events, nowMs) => {
    const rest = []
    for (const event of events) {
      if (event.type == 'kittyReply') {
        if (state.stage == 1 || state.stage == 2) state.kittyReply = event.flags
      } else if (event.type == 'cpr') {
        if (state.stage == 1) state.cprCol = event.col
      } else if (event.type == 'da1') {
        if (state.stage == 1 || state.stage == 2) onDa1(nowMs)
      } else rest.push(event)
    }
    if ((state.stage == 1 || state.stage == 2) && nowMs >= state.deadline) onTimeout()
    return rest
  }

  return probe
}
