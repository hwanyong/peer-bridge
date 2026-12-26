import fs from 'node:fs'
import path from 'node:path'

// AI CLI 를 셸 없이 실행할 명령과 인자를 정한다.
// Windows 에서 .cmd · .bat 를 실행하려면 cmd.exe 가 필요하고, cmd.exe 는 인자 안의 & | < > % ^ 를 다시 해석한다.
// 메시지 본문 · cwd · 세션 id 가 인자로 들어가므로 cmd.exe 를 거치지 않는다. npm 이 만든 .cmd(cmd-shim)는
// 마지막 줄에 실제 대상이 적혀 있으므로 그 대상을 직접 실행한다.

const NODE_SCRIPT = /\.(mjs|cjs|js)$/i
const BATCH_FILE = /\.(cmd|bat)$/i

// cmd-shim 9.0.2(npm 11 동봉)가 쓰는 마지막 줄 두 가지. 2026-12-10 에 그 모듈로 실제 .cmd 를 만들어 확인했다.
//   node 대상: `… & "%_prog%" <node 인자> "%dp0%\<대상>" %*`
//   직접 실행: `"%dp0%\<대상>" %*`
const SHIM_VIA_NODE = /"%_prog%"\s+(.*?)\s*"%dp0%\\([^"]+)"\s+%\*$/
const SHIM_DIRECT = /^"%dp0%\\([^"]+)"\s+%\*$/

const readShim = (file) => {
  const lines = fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  const last = lines.at(-1) || ''
  const dir = path.dirname(file)
  const viaNode = last.match(SHIM_VIA_NODE)
  if (viaNode && lines.includes('SET "_prog=node"')) {
    return { viaNode: true, nodeArgs: viaNode[1].split(/\s+/).filter(Boolean), target: path.join(dir, ...viaNode[2].split('\\')) }
  }
  const direct = last.match(SHIM_DIRECT)
  if (direct) return { viaNode: false, nodeArgs: [], target: path.join(dir, ...direct[1].split('\\')) }
  return null
}

export const resolveSpawnTarget = (bin, args = [], { platform = process.platform, execPath = process.execPath } = {}) => {
  const file = String(bin || '')
  if (platform != 'win32') return { command: file, args }
  if (NODE_SCRIPT.test(file)) return { command: execPath, args: [file, ...args] }
  if (!BATCH_FILE.test(file)) return { command: file, args }
  const shim = readShim(file)
  if (!shim) {
    const err = new Error(
      `Refusing to run ${file} through cmd.exe: it is not an npm command shim. ` +
        'Set the runtime bin (PBRIDGE_<RUNTIME>_BIN) to its .exe or .js entry.',
    )
    throw Object.assign(err, { code: 'BATCH_FILE', file })
  }
  if (!shim.viaNode) return resolveSpawnTarget(shim.target, args, { platform, execPath })
  const localNode = path.join(path.dirname(file), 'node.exe')
  const node = fs.existsSync(localNode) ? localNode : execPath
  return { command: node, args: [...shim.nodeArgs, shim.target, ...args] }
}
