import fs from 'node:fs'
import { ensureHomeDir } from './config.mjs'

// 사용자가 peer-bridge 에 남긴 선호 설정이다: 쓰는 AI, AI 마다 맡길 일, 우선순위, 모델 · effort, peer 가 하면 안 되는 일.
// 내용은 Markdown 이고 peer-bridge 는 해석하지 않는다. 읽는 쪽은 skills/peer-bridge/SKILL.md 를 따르는 AI 이고
// `pbridge preferences --json` 으로 읽는다. 쓰는 쪽은 같은 스킬의 설정 질문 절차이고 `pbridge preferences save` 로 쓴다
const FILE_MODE = 0o600

export const readPreferences = (config) => {
  const file = config.preferencesPath
  try {
    return { path: file, exists: true, content: fs.readFileSync(file, 'utf8') }
  } catch (err) {
    if (err.code != 'ENOENT') throw err
    return { path: file, exists: false, content: null }
  }
}

// PBRIDGE_HOME 이 없으면 ensureHomeDir 로 실행 중인 사용자만 쓰는 폴더로 만든다. AI 의 파일 쓰기 도구가 그 폴더를 먼저 만들면
// umask 권한(대개 0755)이 되고, ensureHomeDir 는 이미 있는 폴더의 권한을 바꾸지 않아 state.db · 소켓이 그 폴더에 놓인다.
// 읽는 쪽이 쓰다 만 파일을 보지 않게 임시 파일에 쓰고 rename 한다
export const savePreferences = (config, content) => {
  if (content.trim() == '') throw new Error('Refusing to save empty preferences.')
  ensureHomeDir(config.homeDir)
  const file = config.preferencesPath
  const tmp = `${file}.${process.pid}.tmp`
  const text = content.endsWith('\n') ? content : `${content}\n`
  fs.writeFileSync(tmp, text, { mode: FILE_MODE })
  fs.renameSync(tmp, file)
  return { saved: true, path: file, bytes: Buffer.byteLength(text) }
}
