import path from 'node:path'

// 파일 경로의 한 칸으로 쓰는 id 의 허용 형식이다. 영숫자로 시작하고 영숫자 · `.` · `_` · `-` 만 쓴다.
// `..` 과 경로 구분자가 들어가면 기준 디렉터리 밖을 가리킬 수 있어 받지 않는다.
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

export const isSafeId = (value) => typeof value == 'string' && SAFE_ID.test(value) && !value.includes('..')

export const assertSafeId = (value, label = 'id') => {
  if (isSafeId(value)) return value
  throw new Error(`Refusing unsafe ${label}: ${JSON.stringify(value)}`)
}

// base 아래의 경로만 돌려준다. 결과가 base 자신이거나 base 밖이면 예외를 낸다.
export const resolveInside = (base, ...parts) => {
  const root = path.resolve(base)
  const full = path.resolve(root, ...parts)
  const rel = path.relative(root, full)
  if (rel == '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Refusing path outside ${root}: ${full}`)
  }
  return full
}
