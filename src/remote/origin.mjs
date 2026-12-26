import fs from 'node:fs'
import path from 'node:path'
import { RUNTIMES, RpcError, parseAddress } from '../protocol.mjs'
import { visitFolders } from './outbound.mjs'

// 연결로 받은 요청에 보낸 컴퓨터를 붙인다. 이름은 보낸 쪽이 적은 값이 아니라 연결 키로 찾은 등록 항목의 name 이다.
//   from            {runtime, name} 의 name 에서 첫 @ 앞만 쓰고 @<컴퓨터> 를 붙인다. 받은 id · cwd 는 버린다
//   callback_to · coordinator · spawned_by   @ 가 없으면 @<컴퓨터> 를 붙이고, 이쪽을 가리키는 @<self_name> 은 뗀다
// message.send 의 msg_id · hop_count · skip_guards 는 상대 broker 가 정한 값이라 params 에서 빼서 inbound 로 넘긴다.
// 로컬 RPC 에서는 그 세 값을 쓰지 않는다(broker.sendMessage)

const PEER_FIELDS = ['callback_to', 'coordinator', 'spawned_by']
const SENDING_METHODS = ['message.send', 'task.create']
// 받은 cwd 를 이 컴퓨터의 폴더로 쓰는 메서드. 없는 폴더면 목록은 이유 없이 비고 실행은 뒤늦게 실패하므로 먼저 거절한다
const FOLDER_METHODS = ['peer.spawn', 'task.create', 'workflow.run', 'card.launch', 'peer.list', 'task.list', 'workflow.list']
const MESSAGE_ID = /^msg_[0-9a-z]{1,64}$/

const baseName = (name) => String(name ?? '').split('@')[0].trim()

// can_reply 가 거짓이면 받는 메시지를 둘 곳이 없는 보낸 쪽이다(등록하지 않은 cli:user). 로컬과 같이 id 를 비워 답할 수 없음을 나타낸다
const labelSender = (from, remoteName) => {
  const sender = typeof from == 'string' ? { runtime: parseAddress(from).runtime, name: parseAddress(from).query } : from || {}
  const runtime = RUNTIMES.has(sender.runtime) ? sender.runtime : 'cli'
  const name = `${baseName(sender.name) || 'user'}@${remoteName}`
  const canReply = Boolean(from) && sender.can_reply != false
  return { id: canReply ? `${runtime}:${name}` : null, runtime, name }
}

const labelPeerField = (value, { name, self_name: selfName }) => {
  if (value.endsWith(`@${selfName}`)) return value.slice(0, -(selfName.length + 1))
  return value.includes('@') ? value : `${value}@${name}`
}

export const applyOrigin = (method, params, entry) => {
  const labeled = { ...params }
  if (SENDING_METHODS.includes(method) || params.from) labeled.from = labelSender(params.from, entry.name)
  for (const field of PEER_FIELDS) {
    if (typeof params[field] == 'string' && params[field]) labeled[field] = labelPeerField(params[field], entry)
  }
  if (method != 'message.send') return { params: labeled, inbound: null }

  const { msg_id: msgId, hop_count: hopCount, skip_guards: skipGuards, ...message } = labeled
  if (msgId != undefined && !MESSAGE_ID.test(msgId)) throw new RpcError('INVALID_PARAMS', '"msg_id" is not a message id')
  return {
    params: message,
    inbound: {
      msg_id: msgId || null,
      hop_count: Number.isInteger(hopCount) && hopCount > 0 ? hopCount : 1,
      skip_guards: skipGuards == true,
    },
  }
}

// 이 컴퓨터에서 한 폴더만 가리키는 경로. Windows 는 /Users/me 처럼 드라이브가 없는 경로를 현재 드라이브의 폴더로 읽으므로, macOS · Linux 의
// 폴더가 이쪽의 다른 폴더가 된다
const isWindows = process.platform == 'win32'
const isFullPath = (value) => path.isAbsolute(value) && (!isWindows || /^([A-Za-z]:[\\/]|[\\/]{2})/.test(value))

const isFolder = (folder) => fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory() == true

const listNames = (folder) => {
  try {
    return fs.readdirSync(folder)
  } catch {
    return []
  }
}

// 그 폴더의 실제 이름. 없으면 null 이다. macOS 의 앱은 한글 폴더 이름을 자모로 나눈 모양(NFD)으로 만들고 Linux 의 입력기와 git 은 합친
// 모양(NFC)을 쓴다. Linux 는 둘을 다른 이름으로 보므로, 받은 이름 그대로인 폴더가 없으면 유니코드 정규화만 다른 이름을 찾는다
const findFolder = (folder) => {
  if (!isFullPath(folder)) return null
  if (isFolder(folder)) return folder
  const parent = path.dirname(folder)
  const found = parent == folder ? null : findFolder(parent)
  if (!found) return null
  const name = path.basename(folder).normalize()
  const match = listNames(found).find((item) => item.normalize() == name && isFolder(path.join(found, item)))
  return match ? path.join(found, match) : null
}

// computerName 은 상대가 이쪽을 부르는 이름이다. 오류가 상대 쪽에 보이므로 그 이름으로 적는다
export const assertFolder = (folder, computerName) => {
  const found = findFolder(folder)
  if (found) return found
  throw new RpcError(
    'REMOTE_CWD_NOT_FOUND',
    `Folder ${folder} does not exist on ${computerName}. Pass --cwd with a folder there, or pair the folders with "pbridge remote map ${computerName} <local-dir> <remote-dir>".`,
  )
}

// 받은 cwd 를 이 컴퓨터에 있는 폴더의 실제 이름으로 바꾼 인자를 낸다. 없는 폴더는 그대로 두고 assertFolders 가 거절한다
export const withFolders = (method, params) => (FOLDER_METHODS.includes(method) ? visitFolders(params, (folder) => findFolder(folder) ?? folder) : params)

export const assertFolders = (method, params, computerName) => {
  if (!FOLDER_METHODS.includes(method)) return
  visitFolders(params, (folder) => assertFolder(folder, computerName))
}
