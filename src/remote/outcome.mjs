// 연결 도우미의 한 단계가 끝난 모양. 앱과 사람에게 같은 값을 낸다(setup-cli.mjs)
//   state    done(됨) · confirm(사용자의 확인이 필요해 멈췄다) · failed
//   code     원인 코드. done 이면 null 이다
//   changed  이번 실행이 무엇을 바꿨는지. 이미 되어 있었으면 거짓이다
//   next     사용자가 할 일. where 는 here(이 컴퓨터) 또는 there(상대 컴퓨터)
//     confirm      확인한 뒤 args 를 붙여 같은 명령을 다시 실행한다. changes 는 그때 바뀌는 것이다
//     command      터미널에서 실행할 명령
//     instruction  글로 적은 안내
export const done = (message, { changed = false, details = {} } = {}) => ({ state: 'done', code: null, message, changed, details, next: [] })

export const failed = (code, message, next = [], details = {}) => ({ state: 'failed', code, message, changed: false, details, next })

export const confirm = (code, message, { args, changes, more = [], details = {} }) => ({
  state: 'confirm',
  code,
  message,
  changed: false,
  details,
  next: [...more, { kind: 'confirm', args, changes }],
})

export const change = (where, text) => ({ where, text })

export const command = (where, line, text = null) => ({ kind: 'command', where, command: line, text })

export const instruction = (where, text) => ({ kind: 'instruction', where, text })
