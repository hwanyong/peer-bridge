import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { ensureHomeDir } from '../config.mjs'
import { writePrivateJson } from '../storage/private-file.mjs'
import { isSessionKey } from './store.mjs'

// 승인 요청마다의 기록 <PBRIDGE_HOME>/approvals/<id>.json(docs/04-session-permissions.md 7절). 확인을 한 컴퓨터가 적는다.
//   id           승인 명령에 적는 값
//   state        pending · approved · denied · expired(시간이 지남) · cancelled(요청한 쪽이나 pbridged 가 먼저 끝남)
//   capability   승인이 필요한 기능(permission.mjs)
//   caller       요청한 세션 { id, name, home }. home 이 null 이면 이 컴퓨터의 세션이다
//   parents      그 세션의 조상 목록 [{ id, name, home }]
//   request      무엇을 하려는지(approval-request.mjs)
//   createdAt · expiresAt · endedAt · answeredBy(답한 세션의 이름 또는 user)
// 프롬프트와 명령이 들어 있으므로 파일은 0600 이다
const SUFFIX = '.json'
const KEEP_ENDED_MS = 30 * 24 * 60 * 60 * 1000

const approvalsDir = (config) => path.join(config.homeDir, 'approvals')
const pathOf = (config, id) => path.join(approvalsDir(config), `${id}${SUFFIX}`)

export const newApprovalId = (config) => {
  const id = `ap_${crypto.randomBytes(4).toString('hex')}`
  return fs.existsSync(pathOf(config, id)) ? newApprovalId(config) : id
}

// 기록이 없으면 null
export const readApproval = (config, id) => {
  if (!isSessionKey(id) || !fs.existsSync(pathOf(config, id))) return null
  return JSON.parse(fs.readFileSync(pathOf(config, id), 'utf8'))
}

export const writeApproval = (config, record) => {
  ensureHomeDir(config.homeDir)
  ensureHomeDir(approvalsDir(config))
  writePrivateJson(pathOf(config, record.id), record)
  return record
}

// pbridged 가 시작할 때 부른다. 이전 pbridged 가 기다리던 요청은 실행되지 않았고 그 답을 받을 곳도 없으므로 cancelled 로 적는다.
// 끝난 지 30일이 지난 기록은 지운다. 읽을 수 없는 파일은 그대로 두고 경로를 stderr 에 적는다
export const cleanApprovals = (config) => {
  const dir = approvalsDir(config)
  if (!fs.existsSync(dir)) return
  const now = Date.now()
  for (const name of fs.readdirSync(dir).filter((item) => item.endsWith(SUFFIX))) {
    const file = path.join(dir, name)
    try {
      const record = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (record.state == 'pending') writeApproval(config, { ...record, state: 'cancelled', endedAt: new Date(now).toISOString() })
      else if (Date.parse(record.endedAt) < now - KEEP_ENDED_MS) fs.rmSync(file)
    } catch (err) {
      process.stderr.write(`Cannot read ${file}: ${err.message}\n`)
    }
  }
}
