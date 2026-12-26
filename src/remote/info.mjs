import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getConfig } from '../config.mjs'
import { LINK_VERSION } from '../protocol.mjs'
import { PACKAGE_VERSION } from '../version.mjs'
import { RemoteRegistry } from './registry.mjs'

// pbridge remote info: 연결 도우미(setup.mjs)가 상대 컴퓨터에서 ssh 로 실행해, 그 컴퓨터의 pbridge 와 연결할 수 있는지와
// 이미 등록한 컴퓨터인지를 판정한다. pbridged 를 띄우지 않고 파일을 쓰지 않는다.
// 이 명령을 모르는 peer-bridge(0.11.11 까지)는 원격 연결 자체가 없다
const PBRIDGE_BIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../bin/pbridge.mjs')

export const readInfo = () => ({
  link_version: LINK_VERSION,
  version: PACKAGE_VERSION,
  // 등록한 적도 연결을 받은 적도 없으면 null
  home_id: new RemoteRegistry(getConfig()).homeId,
  platform: process.platform,
  user_home: os.homedir(),
  // PATH 와 무관하게 이 pbridge 를 실행하는 argv
  argv: [process.execPath, PBRIDGE_BIN],
})
