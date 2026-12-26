import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { CODEX_PROVIDER_ID } from '../protocol.mjs'
import { resolveSpawnTarget } from './spawn-target.mjs'

// pbridge doctor: 각 AI CLI 가 지금 일을 받을 수 있는지와, 못 받으면 그 이유를 그 CLI 가 내는 값으로 판정한다.
// status: ok(받을 수 있다) · warn(agy 의 일부 모델 그룹만 막혔다) · blocked(받을 수 없다) · missing(실행 파일이 없다) · error(판정 명령이 실패했다)
// reason: not_installed · auth · quota · network · config · null
// 출력의 schema_version 은 결과의 키 · 뜻이 바뀔 때 올린다. 0.10.0 까지의 출력에는 이 키가 없었다.

const execFileAsync = promisify(execFile)
export const DOCTOR_RUNTIMES = ['cc', 'agy', 'codex']
const DOCTOR_SCHEMA_VERSION = 1

// run · firstLine · parseJson · readAgyUsage 는 pbridge usage(usage.mjs)도 쓴다
export const run = async (bin, args, timeoutMs, { cwd } = {}) => {
  const target = resolveSpawnTarget(bin, args)
  try {
    const { stdout, stderr } = await execFileAsync(target.command, target.args, {
      encoding: 'utf8',
      timeout: timeoutMs,
      cwd,
      maxBuffer: 16 << 20,
      windowsHide: true,
    })
    return { exitCode: 0, stdout, stderr, notFound: false }
  } catch (err) {
    return { exitCode: err.code ?? 1, stdout: err.stdout || '', stderr: err.stderr || err.message || '', notFound: err.code == 'ENOENT' }
  }
}

export const firstLine = (text) => String(text || '').trim().split('\n')[0].slice(0, 200)

export const parseJson = (text) => {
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

// http · https URL 만 받고, 출력 · 요청에 쓰지 않도록 사용자 이름 · 비밀번호를 지운다. 그 밖의 값은 null 이다.
const displayUrl = (raw) => {
  try {
    const url = new URL(raw)
    if (url.protocol != 'http:' && url.protocol != 'https:') return null
    url.username = ''
    url.password = ''
    return url.toString()
  } catch {
    return null
  }
}

// HTTP 응답이 오면(상태 코드와 무관하게) 도달한 것이다. 인증 헤더는 보내지 않는다.
// URL 은 클론한 저장소의 .claude/settings.json 에서 올 수 있으므로 redirect 를 따라가지 않는다(3xx 도 응답으로 본다).
const probeHttp = async (url) => {
  try {
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(3000) })
    return { reachable: true, http_status: res.status }
  } catch (err) {
    return { reachable: false, error: err.cause?.code || err.name }
  }
}

// Claude Code 가 ANTHROPIC_BASE_URL 을 읽는 곳을 앞선 것부터 적는다. 앞의 값이 뒤의 값을 가린다.
// 2026-12-15 claude -p 2.1.346 실측: --settings > <cwd>/.claude/settings.local.json > <cwd>/.claude/settings.json > 사용자 settings.json > 프로세스 env.
// 하위 폴더에서 시작한 세션은 상위 폴더의 .claude/ 를 git 루트여도 읽지 않았다. managed settings 는 이 Mac 에 없어 재지 않았고 읽지 않는다.
const settingsFiles = (config, cwd, settingsPath) => [
  ...(settingsPath ? [{ source: 'settings', path: settingsPath }] : []),
  { source: 'project_local', path: path.join(cwd, '.claude', 'settings.local.json') },
  { source: 'project', path: path.join(cwd, '.claude', 'settings.json') },
  { source: 'user', path: path.join(config.claudeDir, 'settings.json') },
]

// 빈 문자열은 설정하지 않은 것으로 본다. URL 이 아닌 문자열도 Claude Code 는 그대로 써서 요청 때 「Invalid URL」 로 끝나므로 set 은 true 다.
// http · https 가 아닌 URL 도 base_url 이 null 이 되어 요청하지 않고 blocked(config) 로 판정한다.
const baseUrlField = (raw) => {
  if (typeof raw != 'string' || raw.trim() == '') return { set: false, base_url: null }
  return { set: true, base_url: displayUrl(raw.trim()) }
}

// settings 파일 하나에서 env.ANTHROPIC_BASE_URL 만 꺼낸다. 다른 값(키 · 토큰)은 출력하지 않는다.
// JSON 이 아닌 파일은 Claude Code 가 「These settings did not load」 를 내고 건너뛰므로 loaded false 로 둔다.
const readSettingsFile = ({ source, path: file }) => {
  const unloaded = (error) => ({ source, path: file, loaded: false, error, set: false, base_url: null })
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (err) {
    return unloaded(err.code == 'ENOENT' ? 'not_found' : 'unreadable')
  }
  const json = parseJson(text)
  if (json == null || typeof json != 'object') return unloaded('invalid_json')
  return { source, path: file, loaded: true, error: null, ...baseUrlField(json.env?.ANTHROPIC_BASE_URL) }
}

// claude --bg 세션은 부른 셸이 아니라 daemon 의 env 를 받는다. 그래서 이 값은 pbridge doctor 를 부른 프로세스의 것이고, effective.source 로 구분한다.
const processEnvSource = () => ({ source: 'process_env', path: null, loaded: true, error: null, ...baseUrlField(process.env.ANTHROPIC_BASE_URL) })

const probeBaseUrl = async (baseUrl) => probeHttp(new URL('v1/models', baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`))

// --settings 파일 하나(없으면 null)로 cwd 에서 시작할 세션의 판정. 이긴 ANTHROPIC_BASE_URL 이 있으면 그 엔드포인트의 응답으로,
// 없으면 claude auth status 로 판정한다. 엔드포인트에는 인증 헤더를 보내지 않으므로 HTTP 401 도 응답으로 본다.
const checkClaudeSettings = async ({ bin, version, auth }, config, cwd, settingsPath) => {
  const sources = [...settingsFiles(config, cwd, settingsPath).map(readSettingsFile), processEnvSource()]
  const winner = sources.find((s) => s.set)
  const probe = winner?.base_url ? await probeBaseUrl(winner.base_url) : {}
  const effective = winner ? { source: winner.source, base_url: winner.base_url, reachable: null, http_status: null, error: null, ...probe } : null
  const details = { settings: settingsPath, cwd, auth_method: auth.status?.authMethod ?? null, sources, effective }
  const label = settingsPath ? `--settings ${path.basename(settingsPath)}: ` : ''
  const make = (status, reason, summary) => result('cc', bin, version, { status, reason, summary: label + summary, details })
  const given = settingsPath ? sources[0] : null
  if (given?.error == 'invalid_json') return make('blocked', 'config', `${settingsPath} is not valid JSON, so Claude Code skips it`)
  if (given?.error) return make('blocked', 'config', `${settingsPath} could not be read (${given.error}); claude exits 1`)
  if (effective && !effective.base_url) return make('blocked', 'config', `ANTHROPIC_BASE_URL from ${effective.source} is not an http or https URL`)
  if (effective && !effective.reachable) return make('blocked', 'network', `${effective.base_url} (from ${effective.source}) did not respond: ${effective.error}`)
  if (effective) return make('ok', null, `${effective.base_url} (from ${effective.source}) answered HTTP ${effective.http_status}`)
  if (!auth.status) return make('error', null, `claude auth status: ${auth.message}`)
  if (!auth.status.loggedIn) return make('blocked', 'auth', 'not logged in (claude auth login); ANTHROPIC_BASE_URL is not set')
  return make('ok', null, `logged in (${auth.status.authMethod}); ANTHROPIC_BASE_URL is not set`)
}

// --settings 파일마다 결과 하나를 낸다. --settings 가 없으면 settings 가 null 인 결과 하나다.
const checkClaude = async (config, { settings, cwd }) => {
  const bin = config.claudeBin
  const paths = settings.length > 0 ? settings : [null]
  const { missing, version } = await versionOf(bin)
  if (missing) return paths.map((settingsPath) => ({ ...missingResult('cc', bin), details: { settings: settingsPath, cwd } }))
  const authRun = await run(bin, ['auth', 'status', '--json'], 30_000)
  const auth = { status: parseJson(authRun.stdout), message: firstLine(authRun.stderr || authRun.stdout) }
  return Promise.all(paths.map((settingsPath) => checkClaudeSettings({ bin, version, auth }, config, cwd, settingsPath)))
}

// agy models 는 --json 이 없고 한 줄이 「id<TAB>표시 이름」이다. 탭이 없는 줄(「Fetching available models...」)은 건너뛴다.
const parseAgyModels = (stdout) =>
  String(stdout || '')
    .split('\n')
    .filter((line) => line.includes('\t'))
    .map((line) => line.split('\t').map((part) => part.trim()))
    .map(([id, display]) => ({ id, display }))

// 그룹 설명은 「Models within this group: 이름, 이름, …」이다. 모델의 표시 이름은 그 이름이거나 뒤에 「 (High)」 같은 노력 수준을 붙인 것이다.
// 「Orchestrator (Neon)」 처럼 이름 자체에 괄호가 있으면 그대로 일치한다(2026-12-15 agy 1.5.31 의 모델 20개가 모두 한 그룹에만 맞았다).
const GROUP_PREFIX = 'Models within this group: '
const groupMemberNames = (description) => {
  const text = String(description || '')
  if (!text.startsWith(GROUP_PREFIX)) return []
  return text.slice(GROUP_PREFIX.length).split(', ').map((name) => name.trim()).filter(Boolean)
}
const memberOf = (display, names) => names.some((name) => display == name || display.replace(/ \([^()]*\)$/, '') == name)

// 모델마다 맞는 그룹이 정확히 하나일 때만 그 그룹에 넣는다. 맞는 그룹이 없거나 둘 이상인 id 는 ungrouped 다.
const assignAgyModels = (groups, models) => {
  const names = groups.map((group) => groupMemberNames(group.description))
  const byGroup = groups.map(() => [])
  const ungrouped = []
  for (const model of models) {
    const hits = names.flatMap((list, index) => (memberOf(model.display, list) ? [index] : []))
    if (hits.length == 1) byGroup[hits[0]].push(model.id)
    else ungrouped.push(model.id)
  }
  return { byGroup, ungrouped }
}

// remaining_fraction 이 0 이 되기 전에도 agy 는 요청을 거절한다: 2026-12-26 agy 1.6.4 는 0.00006286666757659987 에서 429 를 냈다.
// 같은 날 gemini-4-carbon-high 카드들은 5시간 한도의 97.7% 를 세션 시간의 합 약 3000초에 썼다. 1% 는 카드 하나의 약 30초 분량이라 작업을 마치지 못한다.
const AGY_MIN_REMAINING_FRACTION = 0.01

// agy usage --json 의 command.data.groups[].buckets[]: 꺼지지 않은 버킷의 remaining_fraction 이 AGY_MIN_REMAINING_FRACTION 보다 작으면 그 그룹은 막혔다.
// models 는 그 그룹의 모델 id 이고, agy models 가 실패하면 null 이다.
const agyGroups = (usage, modelList) => {
  const groups = usage?.command?.data?.groups || []
  const { byGroup, ungrouped } = assignAgyModels(groups, modelList || [])
  const list = groups.map((group, index) => {
    const exhausted = (group.buckets || []).filter((b) => !b.disabled && Number(b.remaining_fraction) < AGY_MIN_REMAINING_FRACTION)
    return {
      name: group.name,
      blocked: exhausted.length > 0,
      models: modelList ? byGroup[index] : null,
      buckets: (group.buckets || []).map((b) => ({
        window: b.window,
        remaining_fraction: b.remaining_fraction,
        disabled: Boolean(b.disabled),
        reset_time: b.reset_time || null,
      })),
      reset_time: exhausted.map((b) => b.reset_time).filter(Boolean).sort().at(-1) || null,
    }
  })
  return { groups: list, ungrouped_models: modelList ? ungrouped : null }
}

// usage 는 agy usage --json 의 출력이고, 읽지 못했으면 null 이고 message 가 이유다
export const readAgyUsage = async (bin) => {
  const { stdout, stderr, notFound } = await run(bin, ['usage', '--json'], 30_000)
  const usage = parseJson(stdout)
  if (usage?.status == 'SUCCESS') return { usage, message: null, notFound }
  return { usage: null, message: `agy usage: ${firstLine(usage?.response || stderr || stdout)}`, notFound }
}

const checkAgy = async (config) => {
  const bin = config.agyBin
  const { missing, version } = await versionOf(bin)
  if (missing) return missingResult('agy', bin)
  const [{ usage, message }, models] = await Promise.all([readAgyUsage(bin), run(bin, ['models'], 30_000)])
  if (!usage) return result('agy', bin, version, { status: 'error', summary: message })
  const modelList = models.exitCode == 0 ? parseAgyModels(models.stdout) : null
  const details = { ...agyGroups(usage, modelList), models_error: modelList ? null : firstLine(models.stderr || models.stdout) }
  const blocked = details.groups.filter((g) => g.blocked)
  const describe = blocked.map((g) => `${g.name} exhausted until ${g.reset_time ?? 'unknown'}`).join('; ')
  if (details.groups.length > 0 && blocked.length == details.groups.length) {
    return result('agy', bin, version, { status: 'blocked', reason: 'quota', summary: describe, details })
  }
  if (blocked.length > 0) return result('agy', bin, version, { status: 'warn', reason: 'quota', summary: describe, details })
  return result('agy', bin, version, { status: 'ok', summary: `${details.groups.length} model group(s) have quota left`, details })
}

// codex doctor --json 의 check id 앞부분(network · auth · config)을 reason 으로 쓴다
const codexReason = (checkId) => {
  const prefix = String(checkId).split('.')[0]
  if (prefix == 'network' || prefix == 'auth') return prefix
  return 'config'
}

const checkCodex = async (config, { provider }) => {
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

const CHECKS = { cc: checkClaude, agy: checkAgy, codex: checkCodex }

// settings: claude --settings 에 넘길 파일 경로 목록(cc 결과를 파일마다 하나씩 낸다). cwd: cc 세션이 시작할 폴더(기본은 현재 폴더).
export const runDoctor = async (config, { runtime = null, provider = null, settings = [], cwd = null } = {}) => {
  if (runtime && !CHECKS[runtime]) throw new Error(`doctor supports runtime ${DOCTOR_RUNTIMES.join(', ')}, got "${runtime}"`)
  if (provider && !CODEX_PROVIDER_ID.test(provider)) throw new Error(`--provider must be a codex model provider id (letters, digits, "_" or "-"), got "${provider}"`)
  if (settings.some((value) => typeof value != 'string' || value == '')) throw new Error('--settings needs a settings file path')
  if (cwd != null && (typeof cwd != 'string' || cwd == '')) throw new Error('--cwd needs a folder path')
  const runtimes = runtime ? [runtime] : DOCTOR_RUNTIMES
  const options = { provider, settings: settings.map((value) => path.resolve(value)), cwd: path.resolve(cwd ?? process.cwd()) }
  const results = (await Promise.all(runtimes.map((name) => CHECKS[name](config, options)))).flat()
  return { schema_version: DOCTOR_SCHEMA_VERSION, generated_at: new Date().toISOString(), results }
}

// 일을 받을 수 없는 runtime 이 하나라도 있으면 1 이다(warn 은 일부만 막혀 일을 받을 수 있으므로 0)
export const doctorExitCode = (report) => (report.results.some((r) => ['blocked', 'missing', 'error'].includes(r.status)) ? 1 : 0)
