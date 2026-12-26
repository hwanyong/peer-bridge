import net from 'node:net'
import { startDaemonDetached } from '../client/rpc.mjs'
import { getConfig } from '../config.mjs'
import { encodeFrame } from '../protocol.mjs'

// pbridge remote serve: 다른 컴퓨터의 pbridged 가 ssh 로 실행한다. 이 컴퓨터의 pbridged 가 없으면 띄우고, 그 로컬 소켓과
// 이 프로세스의 stdin · stdout 을 그대로 잇는다. 줄의 내용은 양쪽 pbridged 가 읽는다(link.mjs).
// 연결이 끝나면 돌아온다
export const serveRemote = async () => {
  const config = getConfig()
  await startDaemonDetached({ config })
  const socket = net.createConnection(config.sockPath)
  await new Promise((resolve, reject) => {
    socket.on('close', resolve)
    socket.on('error', reject)
    // 상대가 먼저 끊으면 stdout 쓰기가 EPIPE 로 실패한다
    process.stdout.on('error', () => socket.destroy())
    socket.on('connect', () => {
      socket.write(encodeFrame({ jsonrpc: '2.0', id: 1, method: 'remote.accept', params: {} }))
      process.stdin.pipe(socket)
      socket.pipe(process.stdout)
    })
  })
}
