// 멀티 플레이 서버 진입점: 인자 해석(network.md 2절), 키 만들기(7절), 빌드 hash(9절), 서버 시작.

import { openSync, writeSync } from 'node:fs'
import { buildHash } from './net/build-hash.mjs'
import { GIVE_MAX, MAX_PLAYERS, MIN_PASSWORD_BYTES, SEED_MAX, WAVE_MAX, deriveKey, isValidGive } from './net/protocol.mjs'
import { startServer } from './net/server.mjs'

const USAGE = `사용법: SHOOTER_PASSWORD=<암호> node src/server.mjs [인자…]
  --port <정수>               듣는 포트(기본 48620)
  --bind <주소>               듣는 주소(기본 127.0.0.1). 밖에서 받으려면 0.0.0.0
  --password <암호>           접속 암호(${MIN_PASSWORD_BYTES}바이트 이상). ps 에 보이므로 환경 변수 SHOOTER_PASSWORD 를 권한다
  --max-players <1~${MAX_PLAYERS}>         한 판의 플레이어 수 위 끝(기본 ${MAX_PLAYERS})
  --seed <정수>               시드(1 ~ ${SEED_MAX}, 기본: 판마다 무작위)
  --wave <1~${WAVE_MAX}>               이 웨이브부터 시작한다(시험용)
  --god                       플레이어가 피해를 받지 않는다(시험용)
  --no-spawn                  적이 나오지 않는다(시험용)
  --give <무기id,…>           시작할 때 무기를 준다(시험용, ${GIVE_MAX}개 이하)
  --log <경로>                서버 사건을 JSONL 로 쓴다(없으면 stdout)`

const DEFAULT_PORT = 48620
const PORT_MAX = 65535
const POSITIVE_INTEGER = /^[1-9]\d*$/

const FLAGS = {
  '--god': 'god',
  '--no-spawn': 'noSpawn',
}

const parseRange = (raw, low, high) => {
  if (!POSITIVE_INTEGER.test(raw)) return null
  const value = Number(raw)
  return value >= low && value <= high ? value : null
}

// 인자 이름 → [칸, 값 해석]. 해석이 null 을 내면 맞지 않는 값이다
const VALUES = {
  '--port': ['port', (raw) => parseRange(raw, 1, PORT_MAX)],
  '--bind': ['bind', (raw) => raw],
  '--password': ['password', (raw) => raw],
  '--max-players': ['maxPlayers', (raw) => parseRange(raw, 1, MAX_PLAYERS)],
  '--seed': ['seed', (raw) => parseRange(raw, 1, SEED_MAX)],
  '--wave': ['wave', (raw) => parseRange(raw, 1, WAVE_MAX)],
  '--give': ['give', (raw) => {
    const ids = raw.split(',').filter((id) => id != '')
    return isValidGive(ids) ? ids : null
  }],
  '--log': ['log', (raw) => raw],
}

const failUsage = (message) => {
  process.stderr.write(`${message}\n${USAGE}\n`)
  process.exit(2)
}

const parseArgs = (argv, env) => {
  const args = {
    port: DEFAULT_PORT,
    bind: '127.0.0.1',
    password: env.SHOOTER_PASSWORD ?? null,
    maxPlayers: MAX_PLAYERS,
    seed: null,
    wave: 1,
    god: false,
    noSpawn: false,
    give: [],
    log: null,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (FLAGS[arg]) {
      args[FLAGS[arg]] = true
      continue
    }
    if (!VALUES[arg]) failUsage(`모르는 인자: ${arg}`)
    if (i + 1 >= argv.length) failUsage(`${arg} 의 값이 없다`)
    const [key, parse] = VALUES[arg]
    i += 1
    const value = parse(argv[i])
    if (value == null) failUsage(`${arg} 의 값이 맞지 않는다: ${argv[i]}`)
    args[key] = value
  }
  if (args.password == null || args.password == '') failUsage('암호가 없다. SHOOTER_PASSWORD 또는 --password 를 준다')
  if (Buffer.byteLength(args.password) < MIN_PASSWORD_BYTES) failUsage(`암호가 ${MIN_PASSWORD_BYTES}바이트보다 짧다`)
  return args
}

// 쓰기는 동기다. 서버가 죽는 경로에서도 앞 줄을 잃지 않는다(core/log.mjs 와 같은 이유)
const createServerLog = (path) => {
  const fd = path ? openSync(path, 'a') : 1
  return (row) => writeSync(fd, `${JSON.stringify({ time: new Date().toISOString(), ...row })}\n`)
}

const run = async () => {
  const args = parseArgs(process.argv.slice(2), process.env)
  const key = await deriveKey(args.password)
  const log = createServerLog(args.log)
  const config = {
    port: args.port,
    bind: args.bind,
    maxPlayers: args.maxPlayers,
    seed: args.seed,
    options: { wave: args.wave, god: args.god, noSpawn: args.noSpawn, give: args.give },
    key,
    build: buildHash(),
    log,
  }
  try {
    await startServer(config)
  } catch (error) {
    process.stderr.write(`listen 실패(${args.bind}:${args.port}): ${error.code ?? error.message}\n`)
    process.exit(1)
  }
  process.on('SIGINT', () => process.exit(0))
  process.on('SIGTERM', () => process.exit(0))
}

await run()
