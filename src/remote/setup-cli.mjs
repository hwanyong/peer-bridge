import { createInterface } from 'node:readline/promises'
import { findComputers } from './find.mjs'
import { failed } from './outcome.mjs'
import { assertRemoteName } from './registry.mjs'
import { APPROVALS, STEPS } from './setup.mjs'
import { assertDestination } from './ssh.mjs'

// pbridge remote find · pbridge remote setup 의 인자와 출력.
// --json 은 단계의 상태가 바뀔 때마다 JSON 한 줄을 낸다. 마지막 줄은 type 이 end 다. 확인이 필요하면 묻지 않고 그 단계에서 끝내므로,
// 부른 쪽이 확인을 받은 뒤 next 의 args 를 붙여 다시 실행한다. 터미널에서 --json 없이 실행하면 그 자리에서 묻고 이어 간다
const SCHEMA_VERSION = 1
const EXIT_CODES = { done: 0, failed: 1, confirm: 2 }

const STEP_LABELS = { find: 'Search', login: 'SSH login', pbridge: 'peer-bridge', register: 'Registration', ai: 'AI login' }
const PLACES = { here: 'On this computer', there: 'On that computer' }

export const FIND_USAGE = 'pbridge remote find [--json]'
export const SETUP_USAGE = `pbridge remote setup <name> <ssh-destination> [--as <self-name>] [--step <${Object.keys(STEPS).join('|')}>] [--check] [--host-key <fingerprint>] [--approve <${APPROVALS.join('|')}>[,...]] [--json]`

const SETUP_FLAGS = { as: 'text', step: 'text', 'host-key': 'text', approve: 'text', check: 'switch', json: 'switch' }

// 모르는 플래그와, 값이 없거나 뒤의 인자를 값으로 가져간 플래그를 거절한다
const assertFlags = (flags, known, usage) => {
  const wrong = Object.entries(flags).find(([key, value]) => !Object.hasOwn(known, key) || (known[key] == 'switch') != (value === true))
  if (!wrong) return
  const [key] = wrong
  const reason = !Object.hasOwn(known, key) ? `Unknown option --${key}.` : known[key] == 'switch' ? `--${key} takes no value. Put it at the end.` : `--${key} needs a value.`
  throw new Error(`${reason} Usage: ${usage}`)
}

const jsonReporter = () => {
  const write = (line) => process.stdout.write(`${JSON.stringify({ schema_version: SCHEMA_VERSION, ...line })}\n`)
  return {
    running: (step, message) => write({ type: 'step', step, state: 'running', code: null, message, changed: false, details: {}, next: [] }),
    settled: (step, outcome) => write({ type: 'step', step, ...outcome }),
    end: (step, state) => write({ type: 'end', step, state }),
  }
}

const describeNext = (item, rerunLine) => {
  if (item.kind == 'command') return [`  ${PLACES[item.where]}: ${item.command}`, ...(item.text ? [`    ${item.text}`] : [])]
  if (item.kind == 'instruction') return [`  ${PLACES[item.where]}: ${item.text}`]
  return ['  This will change:', ...item.changes.map(({ where, text }) => `    ${PLACES[where]}: ${text}`), ...(rerunLine ? [`  To go on, run: ${rerunLine} ${item.args.join(' ')}`] : [])]
}

const describeDetails = ({ computers = [], ais = [], ssh_error: sshError, output }) => [
  ...computers.map(({ name, destination }) => `  ${destination}  (${name})`),
  ...ais.map(({ name, state, summary }) => `  ${name}: ${state.replaceAll('_', ' ')}. ${summary}`),
  ...(sshError || output ? (sshError || output).split('\n').map((line) => `  | ${line}`) : []),
]

// 컴퓨터 이름 · ssh 의 stderr · 상대의 출력에 든 제어 문자가 터미널을 조작하지 못하게 \x1b 같은 글자로 바꾼다
const visible = (text) => text.replaceAll('\r\n', '\n').replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, (char) => `\\x${char.charCodeAt(0).toString(16).padStart(2, '0')}`)

// rerunLine 은 확인할 것이 있을 때 다시 실행할 명령이다. 그 자리에서 물을 것이면 null 이다
const textReporter = (rerunLine) => {
  const write = (lines) => process.stdout.write(`${visible(lines.join('\n'))}\n`)
  return {
    running: (step, message) => write([`[${STEP_LABELS[step]}] ${message}`]),
    settled: (step, { state, code, message, changed, details, next }) => {
      const label = { done: changed ? 'Done' : 'OK', confirm: `Needs your confirmation (${code})`, failed: `Failed (${code})` }[state]
      write([`[${STEP_LABELS[step]}] ${label}: ${message}`, ...describeDetails(details), ...next.flatMap((item) => describeNext(item, rerunLine))])
    },
    end: () => {},
  }
}

const isYes = async (question) => {
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  const answer = await prompt.question(question)
  prompt.close()
  return /^y(es)?$/i.test(answer.trim())
}

// 단계 하나를 끝까지 실행한다. 단계가 낸 예외(RpcError 등)도 실패 결과로 만든다
const runOnce = async (run) => {
  try {
    return await run()
  } catch (err) {
    return failed(err.code ?? 'UNEXPECTED', err.message)
  }
}

// canAsk 이면 확인을 받은 뒤 같은 단계를 다시 실행한다
const settle = async ({ step, ctx, reporter, canAsk }) => {
  const outcome = await runOnce(() => STEPS[step](ctx))
  reporter.settled(step, outcome)
  if (outcome.state != 'confirm' || !canAsk) return outcome
  const isHostKey = outcome.code == 'HOST_KEY_UNKNOWN'
  if (!(await isYes(isHostKey ? 'Is it the same fingerprint? [y/N] ' : 'Go on? [y/N] '))) return outcome
  const [, value] = outcome.next.find(({ kind }) => kind == 'confirm').args
  if (isHostKey) ctx.hostKey = value
  else ctx.approved.add(value)
  return settle({ step, ctx, reporter, canAsk })
}

const readSetupRequest = ({ positionals, flags }) => {
  assertFlags(flags, SETUP_FLAGS, SETUP_USAGE)
  const [, , name, destination, ...rest] = positionals
  if (!name || !destination || rest.length > 0) throw new Error(`Usage: ${SETUP_USAGE}`)
  assertRemoteName(name, 'The computer name')
  assertDestination(destination)
  if (flags.as) assertRemoteName(flags.as, 'The --as name')
  if (flags.step && !Object.hasOwn(STEPS, flags.step)) throw new Error(`Unknown step "${flags.step}". Usage: ${SETUP_USAGE}`)
  const approved = flags.approve?.split(',') ?? []
  const unknown = approved.find((item) => !APPROVALS.includes(item))
  if (unknown != undefined) throw new Error(`Unknown --approve value "${unknown}". Usage: ${SETUP_USAGE}`)
  if (flags.check && (approved.length > 0 || flags['host-key'])) throw new Error('--check changes nothing, so it does not take --approve or --host-key.')
  return { name, destination, selfName: flags.as, approved: new Set(approved), hostKey: flags['host-key'] ?? null }
}

export const runSetupCommand = async ({ positionals, flags }) => {
  const request = readSetupRequest({ positionals, flags })
  const canAsk = !flags.json && !flags.check && Boolean(process.stdin.isTTY && process.stdout.isTTY)
  const rerunLine = ['pbridge remote setup', request.name, request.destination, ...(flags.as ? ['--as', flags.as] : []), ...(flags.step ? ['--step', flags.step] : [])].join(' ')
  const reporter = flags.json ? jsonReporter() : textReporter(canAsk ? null : rerunLine)
  const steps = flags.step ? [flags.step] : Object.keys(STEPS)
  const position = { step: steps[0] }
  const ctx = { ...request, remote: null, say: (message) => reporter.running(position.step, message) }
  for (const step of steps) {
    position.step = step
    const { state } = await settle({ step, ctx, reporter, canAsk })
    if (state == 'done' && step != steps.at(-1)) continue
    reporter.end(step, state)
    return EXIT_CODES[state]
  }
}

export const runFindCommand = async ({ positionals, flags }) => {
  assertFlags(flags, { json: 'switch' }, FIND_USAGE)
  if (positionals.length > 2) throw new Error(`Usage: ${FIND_USAGE}`)
  const reporter = flags.json ? jsonReporter() : textReporter(null)
  const outcome = await runOnce(() => findComputers((message) => reporter.running('find', message)))
  reporter.settled('find', outcome)
  reporter.end('find', outcome.state)
  return EXIT_CODES[outcome.state]
}
