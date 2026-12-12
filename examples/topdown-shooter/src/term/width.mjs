// 글자 폭(terminal.md 4절 끝). 게임 화면의 글자는 폭 1 이고, 폭 2 는 HUD · 화면의 한글이다.

export const charWidth = (ch) => {
  const c = ch.codePointAt(0)
  if (c >= 0xac00 && c <= 0xd7a3) return 2
  if (c >= 0x1100 && c <= 0x115f) return 2
  if (c >= 0x3130 && c <= 0x318f) return 2
  if (c >= 0x2e80 && c <= 0xa4cf) return 2
  if (c >= 0xf900 && c <= 0xfaff) return 2
  if (c >= 0xff00 && c <= 0xff60) return 2
  return 1
}

export const textWidth = (str) => {
  let width = 0
  for (const ch of str) width += charWidth(ch)
  return width
}
