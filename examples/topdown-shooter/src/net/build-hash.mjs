// 빌드 hash(network.md 9절). 서버와 클라이언트가 같은 코드 · 같은 Node 주 판인지 hello 에서 맞춰 본다.
// 시뮬레이션이 import 하는 파일이 src/game · src/world 밖에도 있어 목록을 고르지 않고 src 전부를 넣는다.

import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC_DIR = fileURLToPath(new URL('../', import.meta.url))
// 소리 원본 WAV(audio.md 3절)는 시뮬레이션 결과에 영향이 없어 9절이 뺀다
const EXCLUDED_DIR = 'data/sounds'

// '.' 으로 시작하는 이름(.DS_Store · SMB 의 ._ 파일)은 머신마다 생기고 지워져서 넣지 않는다
const listFiles = (dir, prefix) => {
  const files = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const relative = prefix == '' ? entry.name : `${prefix}/${entry.name}`
    if (entry.isDirectory()) {
      if (relative != EXCLUDED_DIR) files.push(...listFiles(join(dir, entry.name), relative))
      continue
    }
    if (entry.isFile()) files.push(relative)
  }
  return files
}

export const buildHash = () => {
  const hash = createHash('sha256')
  hash.update(`node ${process.versions.node.split('.')[0]}\n`)
  const files = listFiles(SRC_DIR, '').sort()
  for (const relative of files) {
    const content = readFileSync(join(SRC_DIR, relative))
    // 경로와 길이를 앞에 두어 두 파일의 경계가 바뀐 경우를 다른 값으로 만든다
    hash.update(`${relative}\n${content.length}\n`)
    hash.update(content)
  }
  return hash.digest('hex')
}
