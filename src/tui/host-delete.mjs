import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { cardsDir, cardsOfServiceSession, isRunningState, runningPhrase, setCardsArchived } from '../card/store.mjs'
import { callRpc, isDaemonRunning } from '../client/rpc.mjs'
import { AGY_CONVERSATION_EXTS, findCodexSessionFiles } from '../runtime/host-discovery.mjs'
import { TERMINATION_NAME, isRecordedProcess, readFileHolders, readProcessName, requestTermination } from '../runtime/processes.mjs'
import { resolveSpawnTarget } from '../runtime/spawn-target.mjs'
import { StateDB } from '../storage/db.mjs'
import { assertSafeId, resolveInside } from '../paths.mjs'

// TUI 의 [x] 삭제는 두 단계다. planPeerDeletion 이 지울 파일 · 종료할 프로세스 · 실행할 명령을 단계 목록으로 만들고,
// 확인 화면이 그 목록을 보여 준 뒤, executeDeletionPlan 이 같은 목록을 실행한다. 보여 준 것과 실행하는 것이 같다.

// recordedMs 는 그 pid 를 적은 기록의 시각이다. 기록의 프로세스가 끝나고 다른 프로세스가 그 pid 를 받았으면 종료하지 않고,
// 판정하지 못하면 이유를 throw 한다
const isKillTarget = (pid, recordedMs) => {
  const isSame = isRecordedProcess(pid, recordedMs)
  if (isSame == null) throw new Error(`cannot read when process ${pid} started, so it may be another program; end it yourself and try again`)
  return isSame
}

const killStep = (pid, label, recordedMs) => {
  if (!Number.isInteger(pid) || pid <= 0 || pid == process.pid || !isKillTarget(pid, recordedMs)) return []
  return [{ kind: 'kill', pid, label, recordedMs, name: readProcessName(pid) }]
}

const rmStep = (target, recursive = false) => (fs.existsSync(target) ? [{ kind: 'rm', path: target, recursive }] : [])

const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

const listDir = (dir) => {
  try {
    return fs.readdirSync(dir)
  } catch {
    return []
  }
}

const brokerSteps = async (peer, config) => {
  if (!peer.peer_id) return []
  if (await isDaemonRunning({ config })) return [{ kind: 'broker-close', peer_id: peer.peer_id }]
  if (!fs.existsSync(config.dbPath)) return []
  return [...killStep(peer.pid, 'broker peer', peer.updated_ms), { kind: 'broker-mark-deleted', peer_id: peer.peer_id }]
}

const claudeJobSteps = (peer, config) => {
  if (!peer.job_id) return []
  const jobId = assertSafeId(String(peer.job_id), 'Claude job id')
  const jobDir = resolveInside(path.join(config.claudeDir, 'jobs'), jobId)
  if (!fs.existsSync(jobDir)) return []
  const worktree = readJson(path.join(jobDir, 'state.json'))?.worktreePath
  if (worktree && fs.existsSync(worktree)) return [{ kind: 'claude-rm-job', jobId, jobDir }]
  return [{ kind: 'rm', path: jobDir, recursive: true }]
}

const claudeSessionFileSteps = (peer, config) => {
  const sessionsDir = path.join(config.claudeDir, 'sessions')
  const ids = new Set([peer.session_id, peer.resume_session_id, peer.job_id].filter(Boolean).map(String))
  return listDir(sessionsDir)
    .filter((file) => file.endsWith('.json'))
    .filter((file) => {
      const base = file.slice(0, -5)
      if (ids.has(base) || (peer.pid && base == String(peer.pid))) return true
      const data = readJson(path.join(sessionsDir, file))
      const sid = String(data?.sessionId || data?.session_id || '')
      const jid = String(data?.jobId || '')
      return (sid != '' && ids.has(sid)) || (jid != '' && ids.has(jid))
    })
    .map((file) => ({ kind: 'rm', path: path.join(sessionsDir, file), recursive: false }))
}

const claudeTeamSteps = (peer, config) => {
  const teamsDir = path.join(config.claudeDir, 'teams')
  if (!fs.existsSync(teamsDir)) return []
  const steps = []
  const shortKey = String(peer.job_id || peer.resume_session_id || peer.session_id || '').slice(0, 8)
  if (shortKey) {
    steps.push(...rmStep(resolveInside(teamsDir, `session-${assertSafeId(shortKey, 'Claude session id')}`), true))
  }
  if (peer.source != 'claude-team') return steps
  for (const team of listDir(teamsDir)) {
    const teamDir = path.join(teamsDir, team)
    const cfgPath = path.join(teamDir, 'config.json')
    const cfg = readJson(cfgPath)
    if (!Array.isArray(cfg?.members)) continue
    const idx = cfg.members.findIndex((m) => String(m?.agentId || `${team}/${m?.name}`) == peer.session_id)
    if (idx == -1) continue
    if (cfg.members.length <= 1) {
      steps.push({ kind: 'rm', path: teamDir, recursive: true })
      continue
    }
    const members = cfg.members.filter((_, i) => i != idx)
    steps.push({ kind: 'write-json', path: cfgPath, value: { ...cfg, members }, label: `remove member from team ${team}` })
  }
  return steps
}

const claudeSteps = (peer, config) => [
  ...(peer.job_id && peer.display_state != 'stopped'
    ? [{ kind: 'run', argv: [config.claudeBin || 'claude', 'stop', String(peer.job_id)], timeoutMs: 5000 }]
    : []),
  ...killStep(peer.pid, 'Claude session', peer.updated_ms),
  ...claudeJobSteps(peer, config),
  ...claudeSessionFileSteps(peer, config),
  ...claudeTeamSteps(peer, config),
]

const lockHolderSteps = (lockPath) => {
  if (!fs.existsSync(lockPath)) return []
  const pids = readFileHolders(lockPath)
  const readAt = Date.now()
  return pids.flatMap((pid) => killStep(pid, `holder of ${path.basename(lockPath)}`, readAt))
}

const antigravitySteps = (peer, config) => {
  if (!peer.session_id) return []
  const convId = assertSafeId(String(peer.session_id), 'Antigravity conversation id')
  const appDirs = ['antigravity-cli', 'antigravity'].map((name) => path.join(config.geminiDir, name))
  const live = peer.display_state != 'stopped'
  const holders = live ? appDirs.flatMap((dir) => lockHolderSteps(resolveInside(dir, 'presence', `${convId}.lock`))) : []
  const clean = config.geminiDir == path.join(os.homedir(), '.gemini')
    ? [{ kind: 'run', argv: [config.agyBin || 'agy', 'conversations', 'clean', '--yes', convId], timeoutMs: 8000 }]
    : []
  const files = appDirs
    .filter((dir) => fs.existsSync(dir))
    .flatMap((dir) => [
      ...AGY_CONVERSATION_EXTS.flatMap((ext) => rmStep(resolveInside(dir, 'conversations', `${convId}${ext}`))),
      ...rmStep(resolveInside(dir, 'annotations', `${convId}.pbtxt`)),
      ...rmStep(resolveInside(dir, 'presence', `${convId}.lock`)),
      ...rmStep(resolveInside(dir, 'brain', convId), true),
      ...(fs.existsSync(path.join(dir, 'conversation_summaries.db'))
        ? [{ kind: 'sql-delete', dbPath: path.join(dir, 'conversation_summaries.db'), conversationId: convId }]
        : []),
    ])
  return [...holders, ...killStep(peer.pid, 'Antigravity session', peer.updated_ms), ...clean, ...files]
}

const codexSteps = (peer, config) => {
  if (!peer.session_id) return killStep(peer.pid, 'Codex session', peer.updated_ms)
  const sessionId = assertSafeId(String(peer.session_id), 'Codex session id')
  const remove = config.codexDir == path.join(os.homedir(), '.codex')
    ? [{ kind: 'run', argv: [config.codexBin || 'codex', 'delete', sessionId], timeoutMs: 5000 }]
    : []
  const files = findCodexSessionFiles(config.codexDir, sessionId).map((file) => ({ kind: 'rm', path: file, recursive: false }))
  return [...killStep(peer.pid, 'Codex session', peer.updated_ms), ...remove, ...files]
}

const hostSteps = (peer, config) => {
  if (peer.runtime == 'cc') return claudeSteps(peer, config)
  if (peer.runtime == 'agy') return antigravitySteps(peer, config)
  if (peer.runtime == 'codex') return codexSteps(peer, config)
  return []
}

// 카드 세션(pbridge card launch)의 행은 지우지 않고 숨긴다. uk 의 recover · flow 가 끝난 카드의 기록과 대화 기록을 읽고
// (실행기 계약 2절: 끝난 항목은 지우지 않는다), recover --force 는 서비스 세션을 이어 가기 때문이다. 도는 카드는 거절한다.
// 숨김 표시(archivedAt)는 pbridge 의 상태 파일에 적으므로 다른 실행기(claude-peer)의 카드는 거절한다. 그 상태 파일은 claude-peer 의 것이다
const cardArchiveSteps = async (peer, config) => {
  if (peer.card.executor != 'peer-bridge') {
    throw new Error(`${peer.card.executor} card ${peer.card.short_id} is not a pbridge card; pbridge card archive hides only cards started with pbridge card launch`)
  }
  const cards = await cardsOfServiceSession(cardsDir(config), peer.card.session_id)
  const running = cards.find((card) => isRunningState(card.state))
  if (running) throw new Error(`card ${running.shortId} ${runningPhrase(running)}; stop it first: pbridge card stop ${running.shortId}`)
  return [{ kind: 'card-archive', sessionId: peer.card.session_id, shortIds: cards.map((card) => card.shortId) }]
}

// action 은 확인 화면 · 결과 줄의 동사다. delete(지움) 또는 archive(카드 세션을 숨김)
export const planPeerDeletion = async (peer, { config }) => {
  if (!peer) throw new Error('No peer selected')
  if (peer.card) return { peer, action: 'archive', steps: await cardArchiveSteps(peer, config) }
  const broker = await brokerSteps(peer, config)
  const host = peer.peer_id && peer.origin == 'spawned' ? [] : hostSteps(peer, config)
  return { peer, action: 'delete', steps: [...broker, ...host] }
}

const home = os.homedir()
const shortPath = (p) => (p.startsWith(home) ? `~${p.slice(home.length)}` : p)

export const describeStep = (step) => {
  if (step.kind == 'broker-close') return `close broker peer ${step.peer_id}`
  if (step.kind == 'broker-mark-deleted') return `mark broker peer ${step.peer_id} deleted`
  if (step.kind == 'kill') return `${TERMINATION_NAME} pid ${step.pid}${step.name ? ` (${step.name})` : ''}: ${step.label}`
  if (step.kind == 'run') return `run ${step.argv.join(' ')}`
  if (step.kind == 'rm') return `delete ${shortPath(step.path)}${step.recursive ? '/ (directory)' : ''}`
  if (step.kind == 'write-json') return `rewrite ${shortPath(step.path)}: ${step.label}`
  if (step.kind == 'sql-delete') return `delete row ${step.conversationId} from ${shortPath(step.dbPath)}`
  if (step.kind == 'claude-rm-job') return `run claude rm ${step.jobId} (worktree job)`
  if (step.kind == 'card-archive') {
    return `hide card ${step.shortIds.join(', ')} from pbridge tui; card record, transcript and service session stay (undo: pbridge card unarchive ${step.shortIds[0]})`
  }
  return step.kind
}

const runIgnoringFailure = (argv, timeoutMs) => {
  try {
    const target = resolveSpawnTarget(argv[0], argv.slice(1))
    spawnSync(target.command, target.args, { encoding: 'utf8', timeout: timeoutMs, windowsHide: true })
  } catch {
    // 외부 CLI 가 없거나 실패해도 뒤의 파일 삭제 단계가 같은 기록을 지운다
  }
}

const executeStep = async (step, { config }) => {
  if (step.kind == 'broker-close') {
    await callRpc('peer.close', { peer_id: step.peer_id, policy: 'delete', force: true, reason: 'Deleted via pbridge tui' }, { config, timeoutMs: 15_000 })
    return
  }
  if (step.kind == 'broker-mark-deleted') {
    const db = new StateDB(config.dbPath)
    try {
      db.updatePeerState(step.peer_id, 'deleted', { metadata: { summary: 'Deleted via pbridge tui', needs_input: false } })
    } finally {
      db.close()
    }
    return
  }
  if (step.kind == 'kill') {
    // 확인 화면을 보는 동안 끝난 프로세스와 그 pid 를 받은 다른 프로세스는 넘기고, 권한 없음은 throw 한다
    if (isKillTarget(step.pid, step.recordedMs)) requestTermination(step.pid)
    return
  }
  if (step.kind == 'run') {
    runIgnoringFailure(step.argv, step.timeoutMs)
    return
  }
  if (step.kind == 'rm') {
    fs.rmSync(step.path, { recursive: step.recursive, force: true })
    return
  }
  if (step.kind == 'write-json') {
    fs.writeFileSync(step.path, JSON.stringify(step.value, null, 2))
    return
  }
  if (step.kind == 'sql-delete') {
    const db = new DatabaseSync(step.dbPath)
    try {
      db.prepare('DELETE FROM conversation_summaries WHERE conversation_id = ?').run(step.conversationId)
    } finally {
      db.close()
    }
    return
  }
  if (step.kind == 'card-archive') {
    await setCardsArchived(cardsDir(config), step.sessionId, true)
    return
  }
  if (step.kind == 'claude-rm-job') {
    const target = resolveSpawnTarget(config.claudeBin || 'claude', ['rm', step.jobId])
    const res = spawnSync(target.command, target.args, { encoding: 'utf8', timeout: 8000, windowsHide: true })
    if (res.error) {
      fs.rmSync(step.jobDir, { recursive: true, force: true })
      return
    }
    if (res.status != 0 && fs.existsSync(step.jobDir)) {
      throw new Error((res.stderr || res.stdout || 'claude rm refused due to unpushed worktree changes').trim())
    }
    return
  }
  throw new Error(`Unknown deletion step: ${step.kind}`)
}

export const executeDeletionPlan = async (plan, { config }) => {
  for (const step of plan.steps) {
    await executeStep(step, { config })
  }
  const peer = plan.peer
  return { ok: true, action: plan.action, deleted: peer.handle, origin: peer.peer_id && peer.origin == 'spawned' ? 'spawned' : peer.origin || 'host' }
}
