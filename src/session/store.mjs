import fs from 'node:fs'
import path from 'node:path'
import { ensureHomeDir } from '../config.mjs'
import { RpcError } from '../protocol.mjs'
import { writePrivateJson } from '../storage/private-file.mjs'

// 세션마다의 기록 <PBRIDGE_HOME>/sessions/<id>.json. 누가 띄웠고 무엇을 할 수 있는지를 적는다(docs/04-session-permissions.md 3절).
//   id           peer 는 peer_id, 카드 세션은 sessionId
//   previousIds  card launch --resume 으로 이어 온 이전 세션의 id
//   kind         peer · card · remote(다른 컴퓨터의 세션이 exec.start 로 이 컴퓨터에서 명령을 실행함)
//   name         runtime:name
//   home         그 세션이 실행되는 컴퓨터의 home_id. null 은 이 컴퓨터
//   parents      조상 목록 [{ id, name, home }]. 앞이 가장 가깝다
//   allow        허용한 기능(permission.mjs). null 은 제한 없음, 빈 배열은 보고와 질문만
//   ask          승인을 받은 뒤에 실행하는 기능. allow 에는 넣지 않는다. 비어 있지 않으면 allow 는 배열이다
//   createdAt · endedAt   카드의 끝은 카드 상태 파일에 있어 endedAt 이 null 로 남는다
const SESSION_ID = /^[A-Za-z0-9_-]{1,64}$/
const SUFFIX = '.json'
// 끝난 세션이 남긴 백그라운드 프로세스에도 제한이 걸리도록 기록을 바로 지우지 않는다
const KEEP_ENDED_MS = 30 * 24 * 60 * 60 * 1000

const sessionsDir = (config) => path.join(config.homeDir, 'sessions')
const pathOf = (config, id) => path.join(sessionsDir(config), `${id}${SUFFIX}`)

export const isSessionKey = (value) => typeof value == 'string' && SESSION_ID.test(value)

// id 는 파일 이름이 된다
export const assertSessionKey = (value) => {
  if (isSessionKey(value)) return value
  throw new RpcError('INVALID_PARAMS', `A session id must be 1-64 letters, digits, "_" or "-", got ${JSON.stringify(value)}`)
}

const readRecord = (file) => {
  const text = fs.readFileSync(file, 'utf8')
  try {
    return JSON.parse(text)
  } catch {
    throw new RpcError('SESSION_RECORD_UNREADABLE', `${file} is not valid JSON, so what this session may do is unknown. Nothing ran.`)
  }
}

// 기록이 없으면 null. JSON 이 아니면 제한이 있었는지 알 수 없으므로 오류다
export const readSession = (config, id) => {
  const file = pathOf(config, assertSessionKey(id))
  return fs.existsSync(file) ? readRecord(file) : null
}

export const writeSession = (config, record) => {
  assertSessionKey(record.id)
  ensureHomeDir(config.homeDir)
  ensureHomeDir(sessionsDir(config))
  writePrivateJson(pathOf(config, record.id), record)
  return record
}

// 기록이 없거나 이미 끝난 세션이면 아무것도 하지 않는다. 프로세스가 끝난 이벤트에서 부르므로, 읽을 수 없는 기록이면 pbridged 를 멈추지 않고
// 이유를 stderr 에 적는다
export const endSession = (config, id) => {
  if (!isSessionKey(id)) return
  try {
    const record = readSession(config, id)
    if (!record || record.endedAt) return
    writeSession(config, { ...record, endedAt: new Date().toISOString() })
  } catch (err) {
    process.stderr.write(`${err.message}\n`)
  }
}

// pbridged 가 시작할 때 부른다. 끝난 지 30일이 지난 기록을 지우고, 이전 pbridged 가 실행하던 명령의 기록(remote)을 끝난 것으로 적는다.
// 읽을 수 없는 파일은 그대로 두고 경로를 stderr 에 적는다
export const cleanSessions = (config) => {
  const dir = sessionsDir(config)
  if (!fs.existsSync(dir)) return
  const oldest = Date.now() - KEEP_ENDED_MS
  for (const name of fs.readdirSync(dir).filter((item) => item.endsWith(SUFFIX))) {
    const file = path.join(dir, name)
    try {
      const { id, kind, endedAt } = readRecord(file)
      if (endedAt && Date.parse(endedAt) < oldest) fs.rmSync(file)
      if (kind == 'remote' && !endedAt) endSession(config, id)
    } catch (err) {
      process.stderr.write(`${err.message}\n`)
    }
  }
}
