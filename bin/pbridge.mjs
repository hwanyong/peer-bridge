#!/usr/bin/env node
import { runCli } from '../src/cli/main.mjs';
import { forgetSshdStdio } from '../src/runtime/session-env.mjs';

forgetSshdStdio();

// 앞서 쓴 출력이 다 나간 뒤에 불리는 빈 쓰기의 콜백을 기다린다. macOS 에서 파이프로 이어진 stdout · stderr 는 쓰기가
// 비동기라, 바로 process.exit 하면 아직 쓰지 못한 출력이 버려진다(spawnSync 로 받은 --json 출력이 65,536 B 에서 잘렸다).
// 읽는 쪽이 먼저 닫으면(EPIPE) 'error' 이벤트가 오고, 처리기가 없으면 예외로 죽으므로 그 이벤트도 받는다
const drained = (stream) =>
  new Promise((resolve) => {
    stream.once('error', resolve)
    stream.write('', resolve)
  })

const code = await runCli(process.argv.slice(2));
await Promise.all([drained(process.stdout), drained(process.stderr)])
process.exit(code);
