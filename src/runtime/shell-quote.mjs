// 값 하나를 셸 명령 한 줄에 넣을 글로 바꾼다. 값은 세션이 정한 것(cwd · 프롬프트)일 수 있고, 명령을 읽는 셸은 사용자가 고른 것이다

// 줄바꿈과 제어 문자. 터미널에 붙여 넣으면 셸이 읽기 전에 터미널이 명령의 끝이나 키 입력으로 읽을 수 있다
export const hasControlChars = (value) => /[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)

// sh · bash · zsh · fish 가 같은 글자로 읽는다. fish 는 작은 따옴표 안의 \\ 와 \' 도 이스케이프로 읽으므로 역슬래시와 작은 따옴표를
// 따옴표 밖에 적는다. 따옴표 안에 역슬래시를 그대로 두면 fish 에서는 따옴표가 다른 곳에서 닫혀 값의 나머지가 명령으로 실행된다
export const quotePosix = (value) => String(value).replace(/[\\']|[^\\']+/g, (part) => (part == '\\' || part == "'" ? `\\${part}` : `'${part}'`)) || "''"

// cmd.exe 와 PowerShell 가운데 어느 것이 읽을지 모른다. 큰 따옴표 안에서도 cmd.exe 는 %이름% 을, PowerShell 은 $ 와 ` 를 바꿔 읽고,
// PowerShell 은 “ ” „ 도 큰 따옴표로 읽는다. 두 셸이 같은 글자로 읽게 적을 방법이 없는 값이면 null 이다
export const quoteWindows = (value) => (/["%$`\u201c-\u201e]/.test(value) ? null : `"${value}"`)
