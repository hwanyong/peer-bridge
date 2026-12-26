import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import { ensureHomeDir } from '../config.mjs'
import { RpcError } from '../protocol.mjs'
import { FULL_ACCESS } from './access.mjs'

// 등록한 컴퓨터의 목록 파일 <PBRIDGE_HOME>/remotes.json 을 읽고 쓴다. 쓰는 프로세스는 pbridged 하나다.
// 항목: name(이쪽이 부르는 이름) · self_name(상대가 이쪽을 부르는 이름) · home_id(상대 PBRIDGE_HOME 의 UUID) · host_id · platform ·
//   key 또는 key_sha256 · connect({ argv } 또는 null) · paths([{ local, remote }]) · added_at
// 등록 명령을 실행한 쪽은 연결 키(key)와 connect 를 갖고, 연결을 받기만 하는 쪽은 key_sha256 만 갖는다.
// modes: home_id → 그 컴퓨터가 이쪽에 할 수 있는 일(access.mjs). full 이면 적지 않는다. 등록을 풀어도 남겨, 상대가 등록을 풀고 다시
//   등록하는 것으로 full 이 되지 않게 한다
// 같은 상대인지는 home_id 로 판정한다. 기계 id(host_id)는 한 컴퓨터의 두 PBRIDGE_HOME 에서 같다
const SCHEMA_VERSION = 1
const FILE_MODE = 0o600

// 주소 runtime:name@<컴퓨터> 의 뒷부분이 되는 이름
export const REMOTE_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/

export const assertRemoteName = (value, label) => {
  if (typeof value == 'string' && REMOTE_NAME.test(value)) return value
  throw new RpcError(
    'INVALID_PARAMS',
    `${label} must be 1-32 lowercase letters, digits or "-" and start with a letter or digit, got ${JSON.stringify(value)}`,
  )
}

// 이 컴퓨터의 호스트 이름을 REMOTE_NAME 규칙으로 바꾼 것. pbridge remote add 의 --as 기본값이다
export const defaultSelfName = () =>
  os
    .hostname()
    .replace(/\.(local|lan)$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 32)
    .replace(/^-+|-+$/g, '') || 'computer'

export const createKey = () => crypto.randomBytes(32).toString('base64url')

export const hashKey = (key) => crypto.createHash('sha256').update(String(key)).digest('hex')

export const isKeyOf = (entry, key) => {
  if (!entry?.key_sha256 || typeof key != 'string') return false
  return crypto.timingSafeEqual(Buffer.from(hashKey(key), 'hex'), Buffer.from(entry.key_sha256, 'hex'))
}

// 등록한 컴퓨터가 있는지. pbridged 가 시작할 때 hub.mjs 를 읽어 들일지 정한다
export const readRemoteCount = (config) => {
  if (!fs.existsSync(config.remotesPath)) return 0
  return JSON.parse(fs.readFileSync(config.remotesPath, 'utf8')).remotes?.length ?? 0
}

const isWindowsPath = (value) => /^[A-Za-z]:|\\/.test(value)
const trimSeparator = (value) => (value.length > 1 ? value.replace(/[\\/]+$/, '') : value)

export class RemoteRegistry {
  constructor(config) {
    this.config = config
    const saved = fs.existsSync(config.remotesPath) ? JSON.parse(fs.readFileSync(config.remotesPath, 'utf8')) : {}
    this.homeId = saved.self?.home_id || null
    this.entries = saved.remotes || []
    this.modes = saved.modes || {}
  }

  // 읽는 쪽이 쓰다 만 파일을 보지 않게 임시 파일에 쓰고 rename 한다
  _save() {
    ensureHomeDir(this.config.homeDir)
    const file = this.config.remotesPath
    const tmp = `${file}.${process.pid}.tmp`
    const data = { schema_version: SCHEMA_VERSION, self: { home_id: this.homeId }, remotes: this.entries, modes: this.modes }
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: FILE_MODE })
    fs.renameSync(tmp, file)
  }

  // 이 PBRIDGE_HOME 의 UUID. 처음 등록하거나 처음 연결을 받을 때 만든다
  selfHomeId() {
    if (this.homeId) return this.homeId
    this.homeId = crypto.randomUUID()
    this._save()
    return this.homeId
  }

  list() {
    return [...this.entries]
  }

  byName(name) {
    return this.entries.find((entry) => entry.name == name) || null
  }

  byHome(homeId) {
    return this.entries.find((entry) => entry.home_id == homeId) || null
  }

  // 다른 컴퓨터가 이미 쓰는 이름이면 REMOTE_NAME_TAKEN
  assertNameFree(name, homeId) {
    const taken = this.byName(name)
    if (!taken || taken.home_id == homeId) return
    throw new RpcError('REMOTE_NAME_TAKEN', `The name "${name}" is already registered for another computer.`)
  }

  // 같은 home_id 를 다시 등록하면 항목을 바꾼다. 경로 짝(paths)은 그대로 둔다
  upsert(entry) {
    this.assertNameFree(entry.name, entry.home_id)
    const previous = this.byHome(entry.home_id)
    const next = { ...entry, paths: previous?.paths || [], added_at: new Date().toISOString() }
    this.entries = [...this.entries.filter((item) => item.home_id != entry.home_id), next]
    this._save()
    return next
  }

  remove(homeId) {
    this.entries = this.entries.filter((entry) => entry.home_id != homeId)
    this._save()
  }

  // paths 를 고친 항목을 낸다
  setPaths(homeId, paths) {
    this.entries = this.entries.map((entry) => (entry.home_id == homeId ? { ...entry, paths } : entry))
    this._save()
    return this.byHome(homeId)
  }

  accessOf(homeId) {
    return Object.hasOwn(this.modes, homeId) ? this.modes[homeId] : FULL_ACCESS
  }

  setAccess(homeId, access) {
    const { [homeId]: previous, ...others } = this.modes
    this.modes = access.mode == 'full' ? others : { ...others, [homeId]: access }
    this._save()
  }
}

// 이쪽의 폴더를 상대의 폴더로 바꾼다. paths 가운데 가장 긴 앞부분을 쓰고, 맞는 것이 없으면 그대로 낸다
export const mapPath = (paths, value) => {
  const matches = paths.filter(({ local }) => value == local || value.startsWith(`${local}/`) || value.startsWith(`${local}\\`))
  if (matches.length == 0) return value
  const { local, remote } = matches.reduce((best, item) => (item.local.length > best.local.length ? item : best))
  const rest = value.slice(local.length).split(/[\\/]+/).filter(Boolean)
  const separator = isWindowsPath(remote) ? '\\' : '/'
  return [remote == '/' ? '' : remote, ...rest].join(separator) || '/'
}

// 같은 local 이 있으면 바꾼다
export const withPath = (paths, local, remote) => [
  ...paths.filter((item) => item.local != trimSeparator(local)),
  { local: trimSeparator(local), remote: trimSeparator(remote) },
]
