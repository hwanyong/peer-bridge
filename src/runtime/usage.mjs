import os from 'node:os'
import path from 'node:path'
import { DOCTOR_RUNTIMES, firstLine, parseJson, readAgyUsage, run } from './doctor.mjs'
import { findLastJsonLine, listCodexSessionFiles } from './host-discovery.mjs'

// pbridge usage: 각 AI 의 사용 한도와 쓴 비율. 그 CLI 가 내는 값만 옮기고, 읽지 못한 값은 0 이 아니라 null 이다.
// limits[]: name(그 AI 가 붙인 한도 이름 또는 모델 그룹) · window_minutes(한도가 초기화되는 간격, 모르면 null) · used_percent(0 ~ 100) ·
//   resets_at(ISO, 모르면 null) · resets_text(CLI 가 문장으로만 내는 초기화 시각)
// status: ok · unknown(읽지 못함. summary 에 이유) · not_installed
// observed_at: 그 값이 기록된 시각. codex 는 지금 물어보는 명령이 없어 마지막으로 쓴 때의 기록이다
const USAGE_SCHEMA_VERSION = 1
const WINDOW_MINUTES = { '5h': 300, weekly: 10_080 }
// 최근 세션에 한도 기록이 없을 수 있어(요청 전에 끝난 세션) 몇 개까지 되짚어 읽는다
const CODEX_FILES_TO_READ = 10

const percent = (value) => Math.round(value * 10) / 10

const known = (limits, observedAt) => ({ status: 'ok', summary: null, observed_at: observedAt, limits })
const unknown = (summary) => ({ status: 'unknown', summary, observed_at: null, limits: [] })
const notInstalled = (bin) => ({ status: 'not_installed', summary: `${bin} was not found on PATH`, observed_at: null, limits: [] })

const readAgy = async ({ agyBin }) => {
  const { usage, message, notFound } = await readAgyUsage(agyBin)
  if (notFound) return notInstalled(agyBin)
  if (!usage) return unknown(message)
  const groups = usage.command?.data?.groups ?? []
  const limits = groups.flatMap(({ name, buckets = [] }) =>
    buckets.filter((bucket) => !bucket.disabled && Number.isFinite(bucket.remaining_fraction)).map((bucket) => ({
      name,
      window_minutes: WINDOW_MINUTES[bucket.window] ?? null,
      used_percent: percent((1 - bucket.remaining_fraction) * 100),
      resets_at: bucket.reset_time || null,
      resets_text: null,
    })))
  return limits.length > 0 ? known(limits, new Date().toISOString()) : unknown('agy usage listed no limits')
}

// 「Current session: 12% used · resets 3pm (America/Vancouver)」 「Current week (all models): 57% used · day 3 of 7 · resets Dec 30 at 8am (…)」
const CLAUDE_LIMIT = /^Current (session|week)(?: \(([^)]+)\))?: (\d+(?:\.\d+)?)% used(?:.*? resets (.+))?$/

// 설정 · 훅 · 플러그인을 읽지 않게 하고(--safe-mode) 세션 기록을 남기지 않는다. 사용자의 훅이 새로 고칠 때마다 실행되지 않게 하려는 것이다
const readClaude = async ({ claudeBin }) => {
  const res = await run(claudeBin, ['-p', '/usage', '--output-format', 'json', '--safe-mode', '--no-session-persistence'], 60_000, { cwd: os.tmpdir() })
  if (res.notFound) return notInstalled(claudeBin)
  const text = parseJson(res.stdout)?.result
  if (typeof text != 'string') return unknown(`claude -p /usage: ${firstLine(res.stderr || res.stdout)}`)
  const limits = text.split('\n').map((line) => line.trim().match(CLAUDE_LIMIT)).filter(Boolean).map(([, period, name, used, resets]) => ({
    name: name ?? null,
    window_minutes: period == 'week' ? WINDOW_MINUTES.weekly : WINDOW_MINUTES['5h'],
    used_percent: Number(used),
    resets_at: null,
    resets_text: resets ?? null,
  }))
  return limits.length > 0 ? known(limits, new Date().toISOString()) : unknown(`claude -p /usage: ${firstLine(text)}`)
}

// 초기화 시각이 지난 한도는 지금 얼마를 썼는지 알 수 없다
const codexLimit = (name, { used_percent: used, window_minutes: minutes, resets_at: resetsAt }) => ({
  name,
  window_minutes: minutes ?? null,
  used_percent: resetsAt && resetsAt * 1000 < Date.now() ? null : used,
  resets_at: resetsAt ? new Date(resetsAt * 1000).toISOString() : null,
  resets_text: null,
})

const readCodex = async ({ codexBin, codexDir }) => {
  const version = await run(codexBin, ['--version'], 15_000)
  if (version.notFound) return notInstalled(codexBin)
  for (const { path: file } of listCodexSessionFiles(codexDir).slice(0, CODEX_FILES_TO_READ)) {
    const line = findLastJsonLine(file, '"rate_limits":{')
    const rates = line?.payload?.rate_limits
    const windows = [rates?.primary, rates?.secondary].filter(Boolean)
    if (windows.length > 0) return known(windows.map((window) => codexLimit(rates.limit_name ?? null, window)), line.timestamp ?? null)
  }
  return unknown(`No recent Codex session in ${path.join(codexDir, 'sessions')} recorded a usage limit`)
}

const READERS = { cc: readClaude, agy: readAgy, codex: readCodex }

export const readUsage = async (config, { runtime = null } = {}) => {
  if (runtime && !READERS[runtime]) throw new Error(`usage supports runtime ${DOCTOR_RUNTIMES.join(', ')}, got "${runtime}"`)
  const runtimes = runtime ? [runtime] : DOCTOR_RUNTIMES
  const usage = await Promise.all(runtimes.map(async (name) => ({ runtime: name, ...(await READERS[name](config)) })))
  return { schema_version: USAGE_SCHEMA_VERSION, generated_at: new Date().toISOString(), usage }
}

const describeLimit = ({ name, window_minutes: minutes, used_percent: used, resets_at: at, resets_text: text }) => {
  const window = minutes ? `${minutes % 1440 == 0 ? `${minutes / 1440}d` : `${minutes / 60}h`}` : '-'
  return `  ${window.padEnd(5)}${(used == null ? 'unknown' : `${used}% used`).padEnd(13)}${[name, (at ?? text) && `resets ${at ?? text}`].filter(Boolean).join(', ')}`
}

export const describeUsage = ({ usage }) =>
  usage.flatMap((item) => [`${item.runtime.padEnd(7)}${item.status}${item.summary ? `  ${item.summary}` : ''}`, ...item.limits.map(describeLimit)]).join('\n')
