import { cardsDir, ensureCardsDir, isRunningState, newSessionId, observedState, readState } from '../card/store.mjs'
import { assertDirectory, usage } from '../card/service.mjs'
import { callRpc, startDaemonDetached } from '../client/rpc.mjs'
import { ensureHomeDir } from '../config.mjs'

// pbridge card 의 하위 명령 가운데 등록한 컴퓨터에 띄우거나 띄운 세션의 것. 이 컴퓨터의 pbridged 에 맡긴다(remote/cards.mjs)

// launch 전체가 이 시간 안에 반환한다. uhd-kanban 은 보드 lock 을 쥔 채 launch 를 부르고, 다른 uk 는 그 lock 을 30초 기다린다
const LAUNCH_MS = 20_000
// 데몬이 정한 시간 안에 낸 답이 이 프로세스에 오기까지의 여유
const ANSWER_MARGIN_MS = 1000
const STOP_TIMEOUT_MS = 65_000
const LOG_TIMEOUT_MS = 35_000
const CONNECT_TIMEOUT_MS = 20_000

// 인자가 틀려 상대나 이쪽 데몬이 거절한 오류. 로컬 카드와 같이 종료 코드 2 다
const USAGE_CODES = ['CARD_USAGE', 'REMOTE_CWD_NOT_FOUND']
// 데몬의 답을 받지 못한 오류. 세션을 띄웠는지는 데몬이 먼저 만든 기록이 있는지로 안다
const LOST_CODES = ['RPC_TIMEOUT', 'DAEMON_UNREACHABLE']

const callDaemon = async (method, params, config, timeoutMs) => {
  await startDaemonDetached({ config })
  return callRpc(method, params, { config, timeoutMs })
}

const readRecord = (config, sessionId) => {
  try {
    const dir = cardsDir(config)
    return observedState(dir, readState(dir, sessionId))
  } catch {
    return null
  }
}

const requestLaunch = async (params, config, timeoutMs) => {
  try {
    return await callRpc('remote.card_launch', params, { config, timeoutMs })
  } catch (err) {
    const record = readRecord(config, params.sessionId)
    // 등록하지 않은 이름이면 기록을 만들기 전에 거절된다. 상대가 등록을 푼 것이면 기록이 있고, 연결 실패다
    if (USAGE_CODES.includes(err.code) || (err.code == 'REMOTE_NOT_REGISTERED' && !record)) throw usage(err.message)
    if (!LOST_CODES.includes(err.code) || !record || !isRunningState(record.state)) throw err
    return { confirmed: false }
  }
}

// 상대가 띄웠다고 답했으면 confirmed 가 참이다. 보냈지만 답을 받지 못했으면 거짓이고, 그때도 실패로 내지 않는다:
// 부른 쪽이 같은 카드를 다시 띄우면 세션이 둘이 될 수 있다
export const launchRemote = async ({ name }, request, config) => {
  const startedAt = Date.now()
  // between-turns 명령은 이 컴퓨터의 이 폴더에서 실행한다
  if (request.betweenTurns) assertDirectory(request.cwd)
  const dir = cardsDir(config)
  ensureHomeDir(config.homeDir)
  ensureCardsDir(dir)
  const sessionId = newSessionId(dir)
  await startDaemonDetached({ config })
  const timeoutMs = LAUNCH_MS - ANSWER_MARGIN_MS - (Date.now() - startedAt)
  const { confirmed, notice } = await requestLaunch({ remote: name, sessionId, request, timeoutMs }, config, timeoutMs + ANSWER_MARGIN_MS)
  const state = readRecord(config, sessionId)
  return { state, notice, extra: { remote: state.remote.name, confirmed } }
}

export const stopRemote = async ({ sessionId, state }, config) => {
  // 끝난 것을 이미 확인했으면 상대에 묻지 않는다
  if (isRunningState(state)) await callDaemon('remote.card_stop', { sessionId }, config, STOP_TIMEOUT_MS)
  return readRecord(config, sessionId)
}

export const remoteLogReader = ({ sessionId }, config) => async (offset) => {
  const { data, ...rest } = await callDaemon('remote.card_log', { sessionId, offset }, config, LOG_TIMEOUT_MS)
  return { data: Buffer.from(data, 'base64'), ...rest }
}

// card wait 가 기다리기 전에 한 번 연결을 시도한다. 연결하지 못해도 기다리는 동안 상태는 unknown 으로 보인다
export const connectRemote = async (sessionId, config) => {
  try {
    await callDaemon('remote.card_connect', { sessionId }, config, CONNECT_TIMEOUT_MS)
  } catch (err) {
    process.stderr.write(`${err.message}\n`)
  }
}
