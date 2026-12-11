import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { CODEX_PROVIDER_ID } from '../protocol.mjs'
import { resolveSpawnTarget } from './spawn-target.mjs'

// pbridge doctor: 각 AI CLI 가 지금 일을 받을 수 있는지와, 못 받으면 그 이유를 그 CLI 가 내는 값으로 판정한다.
// status: ok(받을 수 있다) · warn(일부 모델 · 프로필만 막혔다) · blocked(받을 수 없다) · missing(실행 파일이 없다) · error(판정 명령이 실패했다)
// reason: not_installed · auth · quota · network · config · null

const execFileAsync = promisify(execFile)
export const DOCTOR_RUNTIMES = ['cc', 'agy', 'codex', 'gemini']

// gemini 0.46.0 이 인증이 없을 때 stderr 에 적는 환경 변수 세 가지(2026-12-11 `gemini -p x` 로 확인했다)
const GEMINI_AUTH_ENV = ['GEMINI_API_KEY', 'GOOGLE_GENAI_USE_VERTEXAI', 'GOOGLE_GENAI_USE_GCA']

const run = async (bin, args, timeoutMs) => {
  const target = resolveSpawnTarget(bin, args)
  try {
    const { stdout, stderr } = await execFileAsync(target.command, target.args, {
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 16 << 20,
      windowsHide: true,
    })
    return { exitCode: 0, stdout, stderr, notFound: false }
  } catch (err) {
    return { exitCode: err.code ?? 1, stdout: err.stdout || '', stderr: err.stderr || err.message || '', notFound: err.code == 'ENOENT' }
  }
}

const firstLine = (text) => String(text || '').trim().split('\n')[0].slice(0, 200)

const parseJson = (text) => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

const versionOf = async (bin) => {
  const res = await run(bin, ['--version'], 15_000)
  if (res.notFound) return { missing: true, version: null }
  return { missing: false, version: firstLine(res.stdout || res.stderr) || null }
}

const result = (runtime, bin, version, fields) => ({ runtime, bin, version, reason: null, details: {}, ...fields })

const missingResult = (runtime, bin) =>
  result(runtime, bin, null, { status: 'missing', reason: 'not_installed', summary: `${bin} was not found on PATH` })

// 사용자 이름 · 비밀번호가 든 URL 을 출력하지 않는다
const displayUrl = (raw) => {
  try {
    const url = new URL(raw)
    url.username = ''
    url.password = ''
    return url.toString()
  } catch {
    return null
  }
}

// HTTP 응답이 오면(상태 코드와 무관하게) 도달한 것이다. 인증 헤더는 보내지 않는다.
const probeHttp = async (url) => {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) })
    return { reachable: true, http_status: res.status }
  } catch (err) {
    return { reachable: false, error: err.cause?.code || err.name }
  }
}

// ~/.claude/profiles/*.json 의 env.ANTHROPIC_BASE_URL 만 읽는다. 키 · 토큰 값은 읽어 들이지 않는다.
const claudeProfiles = async (claudeDir) => {
  const dir = path.join(claudeDir, 'profiles')
  if (!fs.existsSync(dir)) return []
  const names = fs.readdirSync(dir).filter((name) => name.endsWith('.json'))
  return Promise.all(
    names.map(async (name) => {
      const profile = { name: name.slice(0, -'.json'.length), base_url: null }
      const json = parseJson(fs.readFileSync(path.join(dir, name), 'utf8'))
      const baseUrl = json?.env?.ANTHROPIC_BASE_URL
      if (typeof baseUrl != 'string' || !displayUrl(baseUrl)) return profile
      profile.base_url = displayUrl(baseUrl)
      return { ...profile, ...(await probeHttp(new URL('v1/models', baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`))) }
    }),
  )
}

const checkClaude = async (config) => {
  const bin = config.claudeBin
  const { missing, version } = await versionOf(bin)
  if (missing) return missingResult('cc', bin)
  const [auth, profiles] = await Promise.all([run(bin, ['auth', 'status', '--json'], 30_000), claudeProfiles(config.claudeDir)])
  const status = parseJson(auth.stdout)
  const unreachable = profiles.filter((p) => p.base_url && !p.reachable)
  const details = { auth_method: status?.authMethod ?? null, profiles }
  if (!status) return result('cc', bin, version, { status: 'error', summary: `claude auth status: ${firstLine(auth.stderr || auth.stdout)}`, details })
  if (!status.loggedIn) return result('cc', bin, version, { status: 'blocked', reason: 'auth', summary: 'not logged in (claude auth login)', details })
  if (unreachable.length > 0) {
    return result('cc', bin, version, {
      status: 'warn',
      reason: 'network',
      summary: `logged in (${status.authMethod}); profile endpoint unreachable: ${unreachable.map((p) => `${p.name} ${p.base_url}`).join(', ')}`,
      details,
    })
  }
  return result('cc', bin, version, { status: 'ok', summary: `logged in (${status.authMethod}); ${profiles.length} profile(s)`, details })
}

// agy usage --json 의 command.data.groups[].buckets[]: 꺼지지 않은 버킷의 remaining_fraction 이 0 이면 그 그룹은 막혔다
const agyGroups = (usage) =>
  (usage?.command?.data?.groups || []).map((group) => {
    const exhausted = (group.buckets || []).filter((b) => !b.disabled && Number(b.remaining_fraction) <= 0)
    return {
      name: group.name,
      blocked: exhausted.length > 0,
      buckets: (group.buckets || []).map((b) => ({
        window: b.window,
        remaining_fraction: b.remaining_fraction,
        disabled: Boolean(b.disabled),
        reset_time: b.reset_time || null,
      })),
      reset_time: exhausted.map((b) => b.reset_time).filter(Boolean).sort().at(-1) || null,
    }
  })

const checkAgy = async (config) => {
  const bin = config.agyBin
  const { missing, version } = await versionOf(bin)
  if (missing) return missingResult('agy', bin)
  const usage = await run(bin, ['usage', '--json'], 30_000)
  const parsed = parseJson(usage.stdout)
  if (!parsed || parsed.status != 'SUCCESS') {
    return result('agy', bin, version, { status: 'error', summary: `agy usage: ${firstLine(parsed?.response || usage.stderr || usage.stdout)}` })
  }
  const groups = agyGroups(parsed)
  const blocked = groups.filter((g) => g.blocked)
  const describe = blocked.map((g) => `${g.name} exhausted until ${g.reset_time ?? 'unknown'}`).join('; ')
  if (groups.length > 0 && blocked.length == groups.length) {
    return result('agy', bin, version, { status: 'blocked', reason: 'quota', summary: describe, details: { groups } })
  }
  if (blocked.length > 0) return result('agy', bin, version, { status: 'warn', reason: 'quota', summary: describe, details: { groups } })
  return result('agy', bin, version, { status: 'ok', summary: `${groups.length} model group(s) have quota left`, details: { groups } })
}

// codex doctor --json 의 check id 앞부분(network · auth · config)을 reason 으로 쓴다
const codexReason = (checkId) => {
  const prefix = String(checkId).split('.')[0]
  if (prefix == 'network' || prefix == 'auth') return prefix
  return 'config'
}

const checkCodex = async (config, provider) => {
  const bin = config.codexBin
  const { missing, version } = await versionOf(bin)
  if (missing) return missingResult('codex', bin)
  const args = ['doctor', '--json', ...(provider ? ['-c', `model_provider=${provider}`] : [])]
  const doctor = await run(bin, args, 90_000)
  const parsed = parseJson(doctor.stdout)
  if (!parsed?.checks) return result('codex', bin, version, { status: 'error', summary: `codex doctor: ${firstLine(doctor.stderr || doctor.stdout)}` })
  const failing = Object.values(parsed.checks)
    .filter((c) => c.status == 'fail')
    .map((c) => ({ id: c.id, summary: c.summary, details: c.details }))
  const details = { provider: provider || 'config default', overall_status: parsed.overallStatus, failing_checks: failing }
  if (failing.length > 0) {
    const endpoints = failing.flatMap((c) => Object.entries(c.details || {}).filter(([, v]) => /failed|unreachable/i.test(String(v))).map(([k, v]) => `${k}: ${v}`))
    return result('codex', bin, version, {
      status: 'blocked',
      reason: codexReason(failing[0].id),
      summary: [failing.map((c) => c.summary).join('; '), ...endpoints].join('; '),
      details,
    })
  }
  return result('codex', bin, version, { status: 'ok', summary: `codex doctor ${parsed.overallStatus} (provider: ${details.provider})`, details })
}

const checkGemini = async (config) => {
  const bin = config.geminiBin
  const { missing, version } = await versionOf(bin)
  if (missing) return missingResult('gemini', bin)
  const settingsPath = path.join(config.geminiDir, 'settings.json')
  const settings = fs.existsSync(settingsPath) ? parseJson(fs.readFileSync(settingsPath, 'utf8')) : null
  const selectedType = settings?.security?.auth?.selectedType || settings?.selectedAuthType || null
  const envSet = GEMINI_AUTH_ENV.filter((name) => Boolean(process.env[name]))
  const details = { settings: settingsPath, selected_auth_type: selectedType, auth_env_set: envSet }
  if (!selectedType && envSet.length == 0) {
    return result('gemini', bin, version, {
      status: 'blocked',
      reason: 'auth',
      summary: `no auth method: set security.auth.selectedType in ${settingsPath} or one of ${GEMINI_AUTH_ENV.join(', ')}`,
      details,
    })
  }
  return result('gemini', bin, version, { status: 'ok', summary: selectedType ? `auth: ${selectedType}` : `auth env: ${envSet.join(', ')}`, details })
}

const CHECKS = { cc: checkClaude, agy: checkAgy, codex: checkCodex, gemini: checkGemini }

export const runDoctor = async (config, { runtime = null, provider = null } = {}) => {
  if (runtime && !CHECKS[runtime]) throw new Error(`doctor supports runtime ${DOCTOR_RUNTIMES.join(', ')}, got "${runtime}"`)
  if (provider && !CODEX_PROVIDER_ID.test(provider)) throw new Error(`--provider must be a codex model provider id (letters, digits, "_" or "-"), got "${provider}"`)
  const runtimes = runtime ? [runtime] : DOCTOR_RUNTIMES
  const results = await Promise.all(runtimes.map((name) => CHECKS[name](config, provider)))
  return { generated_at: new Date().toISOString(), results }
}

// 일을 받을 수 없는 runtime 이 하나라도 있으면 1 이다(warn 은 일부만 막혀 일을 받을 수 있으므로 0)
export const doctorExitCode = (report) => (report.results.some((r) => ['blocked', 'missing', 'error'].includes(r.status)) ? 1 : 0)
