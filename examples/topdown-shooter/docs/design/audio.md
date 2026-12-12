# 기술 설계 10: 소리

2026-12-11 사용자가 9a6f74f 판을 실행해 본 뒤 낸 요청(원문: 「클릭을 유지만 해도 발사가 연속으로 되는 총이 구분되었으면 좋겠고, 사운드도 나왔으면 좋겠어.」)의 뒤 절반이다. 처음 요청(「터미널 텍스트와 색상만으로 게임 효과 모든 것」)에서는 소리가 범위 밖이었다(`docs/plan.md` 7절, 이번에 고쳤다). 앞 절반(연사 표시)은 `gameplay.md` 3절 · `render.md` 3절 · 4절 · 5절에 있다. 판단은 `docs/process/decisions.md` D-50 ~ D-58 · D-67 ~ D-72 이다. 소리의 원천은 처음에 합성(D-53)이었고, 같은 날 사용자가 ElevenLabs 사용을 허락해(원문: 「elevenlabs 사용해도 돼.」) 생성한 원본 파일로 바꿨다(D-70 · D-71).

## 1. 재생 수단

Node.js 에는 소리를 내는 내장 모듈이 없고 외부 패키지는 0개로 둔다(`architecture.md` 1절). 그래서 효과음 하나마다 운영체제의 재생 명령을 자식 프로세스로 띄운다(`child_process.spawn`). 재생 수단(이하 backend)은 시작할 때 한 번 정한다.

| backend | 쓰는 곳 | 명령 | 확인 |
|---|---|---|---|
| `afplay` | macOS | `/usr/bin/afplay <wav>` | 이 Mac 에서 잰 값이 아래 표에 있다 |
| `paplay` · `pw-play` · `aplay` | Linux(PulseAudio · PipeWire · ALSA). PATH 에서 이 차례로 처음 찾은 것 | `paplay <wav>` · `pw-play <wav>` · `aplay -q <wav>` | 이 Mac 에서는 돌려 보지 못했다. README 에 「확인하지 않음」으로 적는다 |
| `bell` | `auto` 에서 위 명령이 없거나 SSH 로 접속한 터미널, `--sound bell` | 터미널에 BEL(`\x07`)을 쓴다 | 소리 한 가지뿐이고 터미널 설정에 따라 화면 깜박임이 되거나 아무것도 하지 않는다 |
| `off` | `--sound off`, 또는 `--sound player` 에서 실행 중 재생이 잇달아 실패했을 때(5절) | 없음 | |

`auto` 의 차례: ① SSH 접속이면 `bell` ② 재생 명령이 있고 WAV 를 만들 수 있으면 그 명령 ③ 아니면 `bell`. BEL 은 늘 쓸 수 있으므로 `auto` 가 처음부터 `off` 가 되는 경우는 없다(D-67).

명령은 PATH 의 디렉터리마다 `fs.accessSync(path, X_OK)` 로 찾는다(`which` 를 띄우지 않는다). Windows 는 재생 명령을 띄우는 비용이 큰 PowerShell 밖에 없어 `bell` 로 둔다.

SSH 로 접속한 경우(`SSH_CONNECTION` 또는 `SSH_TTY` 가 있다) `auto` 는 `bell` 을 고른다. 재생 명령은 게임이 도는 컴퓨터에서 소리를 내므로, 사용자 앞의 컴퓨터에 소리가 전해지는 것은 터미널이 받는 BEL 뿐이다.

이 Mac 에서 잰 값(2026-12-11, `tools/measure-afplay.mjs`, 0.12초 길이의 무음 WAV 를 `afplay -v 0` 으로 30번 차례로 재생):

| 잰 것 | 최소 | 중앙값 | 최대 |
|---|---|---|---|
| `spawn()` 호출이 돌아오기까지(ms, 메인 스레드를 막는 시간) | 0.41 | 0.62 | 2.36 |
| 프로세스가 끝나기까지(ms) | 379 | 886 | 892 |

같은 파일을 22번 잇달아 띄우면 `spawn()` 22번에 9.38ms, 모두 끝나기까지 1972ms 였다. 0.12초 소리 하나가 프로세스로는 약 0.9초 살아 있으므로, 쏘는 수만큼 띄우면 미니건(22발/초)에서 동시에 20개 가까이 떠 있게 된다. 그래서 2절의 두 가지 제한을 둔다. `afplay` 가 소리를 내기 시작하기까지의 지연은 재지 못했다(세션은 소리를 듣지 못한다). 사용자가 들어 보고 판정한다(`verification.md` 3절 T14-6).

## 2. 재생 횟수 제한

| 제한 | 값(처음 값, k14 가 재서 고칠 수 있다) | 뜻 |
|---|---|---|
| 소리마다 최소 간격 `minInterval` | 아래 3절 표 | 같은 소리 id 를 이 초 안에 다시 내지 않는다. 시각은 실제 시간(`performance.now()`)이다. 게임 시간은 일시 정지 · 따라잡기 틱으로 실제와 어긋난다 |
| 같은 틱의 같은 소리 | 한 번 | 산탄총 · 폭발 연쇄처럼 한 틱에 같은 이벤트가 여럿이면 한 번만 낸다 |
| 동시 재생 수 `maxVoices` | 8(`src/data/sounds.mjs` 의 상수 `MAX_VOICES`. `openAudio` 가 `audio.maxVoices` 에 넣고 `playSounds` 는 `audio.maxVoices` 를 읽는다. `node -e` 확인은 이 값을 바꾼다) | 살아 있는 자식 프로세스 수. 꽉 찼을 때 새 소리의 `priority` 가 살아 있는 것 중 가장 낮은 것보다 높으면 그중 가장 먼저 띄운 것을 `SIGTERM` 으로 끝내고 띄운다. 아니면 버린다 |
| `bell` 최소 간격 | 0.5초 | `bell` backend 는 3절 표의 `bell` 이 「예」인 소리만 내고, 어느 소리든 BEL 사이를 0.5초 이상 둔다 |

미니건 · 화염방사기처럼 쏘는 속도가 빠른 무기의 소리는 발마다가 아니라 `minInterval` 마다 낸다. 화염방사기는 0.4초 길이의 소리를 0.35초마다 내어 누르는 동안 이어지게 한다.

잰 프로세스 수명(약 0.9초)으로 셈하면 미니건 소리를 초당 10번 내는 동안 살아 있는 프로세스는 9개 안팎이다. 그래서 `maxVoices` 8 에서는 미니건만 쏴도 버려지는 소리(`soundDropped`)가 생기는 것이 정상이다. 같은 priority 끼리는 교체하지 않으므로 소리가 끊기지 않고 간격이 조금 벌어진다.

## 3. 소리 표 (`src/data/sounds.mjs`)

소리의 원천은 저장소의 원본 WAV `src/data/sounds/<소리 id>.wav` 다. ElevenLabs 효과음 생성(`eleven_text_to_sound_v3`)으로 소리 id 마다 한 번 만들어 넣었다(3.1절, D-70). 원본은 고치지 않는다. 시작할 때 이 표의 자르기 설정(이하 clip)대로 잘라 음량을 곱한 WAV 를 만든다(4절). 효과 레시피(`effects.md`)처럼 수치는 데이터 파일에, 자르기 · 재생 로직은 `src/audio/` 에 둔다.

clip 칸: `start`(초, 원본에서 자르기 시작할 자리. 원본 앞의 무음을 건너뛴다) · `seconds`(자른 길이) · `fadeOut`(초, 끝에서 0 으로 줄이는 길이) · `gain`(0 보다 큰 수, 소리 사이의 크기 맞추기. 자른 구간 최댓값 × `gain` 이 32767 이하, D-88). 자른 앞쪽에는 고정 0.002초 fade-in 을 둔다(파형 중간에서 잘라 생기는 클릭 잡음을 막는다).

clip 수치는 k14 가 정한다. 원본마다 길이 · 최댓값(절댓값) · 앞 무음 길이(최댓값의 5% 를 처음 넘는 표본의 시각)를 출력하는 `tools/measure-sounds.mjs` 를 만들고, 그 출력으로 `start` · `gain` 을 정한다(D-71). `gain` 은 자른 구간 최댓값을 12000 에 맞추는 값이다(D-88). 원본을 다시 생성하면 이 명령을 다시 돌려 고친다. `seconds` 의 위 끝은 아래 표다. 초당 세 번 넘게 날 수 있는 소리에만 둔다. 2절의 프로세스 수 셈은 0.12초 소리로 잰 수명에 기대므로 이 길이를 넘으면 맞지 않는다.

| 소리 id | 초당 최대 횟수(셈) | `seconds` 위 끝 |
|---|---|---|
| `shot.smg` · `shot.rifle` · `shot.minigun` | 10(`minInterval` 0.1) | 0.15 |
| `enemyShot` | 6.7(`minInterval` 0.15, 소총병 · 산탄병 · 거한이 함께 쏠 때) | 0.2 |
| `shot.pistol` | 5(`minInterval` 0, 권총 `rate` 5) | 0.3 |
| `shot.flamer` | 2.9(`minInterval` 0.35) | 0.4(0.35초마다 다시 내어 0.05초 겹친다) |

| 소리 id | 내는 이벤트(`architecture.md` 5절) | 조건 | minInterval(초) | priority | bell | 소리의 성격(생성 설명은 3.1절) |
|---|---|---|---|---|---|---|
| `shot.<무기 id>` 7개(`kind` 가 `rocket` 이 아닌 무기) | `shot` | 쏜 개체가 플레이어이고 무기 `kind` 가 `rocket` 이 아니다 | 무기마다. 권총 · 산탄총 · 저격소총 0, 기관단총 · 돌격소총 · 미니건 0.1, 화염방사기 0.35 | 3 | 아니오 | 무기마다 다르게. 산탄총 · 저격소총은 낮고 길게, 기관단총은 짧고 높게, 화염방사기는 불이 이어지는 소리 0.4초 |
| `enemyShot` | `shot` | 쏜 개체가 적이고 그 자리가 화면 안(`inView`) | 0.15 | 1 | 아니오 | 플레이어 사격보다 작고 둔하게 |
| `explosion` | `explosion` | 없음 | 0.08 | 5 | 예 | 낮고 길게, 0.6초 이상 |
| `hurt` | `damage` | `targetId` 가 플레이어 | 0.25 | 4 | 예 | 짧은 신음 |
| `kill` | `death` | 적이고 그 자리가 화면 안 | 0.08 | 2 | 아니오 | 짧고 둔한 소리 |
| `pickup` | `pickup` | 없음 | 0 | 3 | 아니오 | 올라가는 소리 |
| `reload` | `reload` | `ownerId` 가 플레이어 | 0 | 2 | 아니오 | 짧은 딸깍 두 번 |
| `throw` | `throw` | 없음 | 0 | 2 | 아니오 | 짧은 바람 소리 |
| `rocket` | `rocketLaunch` | 쏜 개체가 플레이어이거나, 적이고 그 자리가 화면 안 | 0 | 3 | 아니오 | 잡음이 길게 이어진다 |
| `dash` | `dash` | 없음 | 0 | 2 | 아니오 | 짧은 바람 소리 |
| `wave` | `waveStart` | 없음 | 0 | 4 | 예 | 두 음 |

- 로켓은 `rocketLaunch` 로만 소리를 낸다. 플레이어의 로켓발사기는 `fireWeapon` 의 `kind == 'rocket'` 분기가 `launchRocket` 을 부르고(`src/game/ordnance.mjs` 49행이 `rocketLaunch`) 이어서 `src/game/weapons.mjs` 176행이 `shot` 을 내므로 두 이벤트가 함께 온다. 그래서 `shot` 중 무기 `kind` 가 `rocket` 인 것은 소리를 내지 않는다. 적 중화기병은 `launchRocket` 을 직접 불러(`src/game/enemies.mjs` 169행) `shot` 없이 `rocketLaunch` 만 오며, 화면 안이면 같은 `rocket` 소리를 낸다. 예고선(`telegraph`) 뒤 날아오는 로켓을 소리로도 알린다(D-68).
- `sounds.mjs` 는 `WEAPONS.list` 에서 `kind` 가 `rocket` 이 아닌 모든 무기 id 에 `shot.<id>` 가 있는지 모듈을 읽을 때 검사하고, 없으면 예외를 던진다. 무기가 늘었는데 소리 표에 적지 않으면 그 무기가 소리 없이 쏘는 것을 시작할 때 잡는다.
- 소리 모듈은 난수를 쓰지 않는다(`game.rng` 도 부르지 않는다). 같은 원본 · clip · 음량은 늘 같은 파일이 되고, 소리가 켜져 있어도 같은 시드의 판이 같게 흐른다(T7-2 · T14-5).
- `sounds.mjs` 는 위 표의 모든 id 에 원본 파일 이름이 있는지는 모듈을 읽을 때 검사하지만, 파일을 읽는 것은 `openAudio` 다(4절 「원본 읽기 실패」). `node -e` 로 `createGame` 만 하는 확인이 파일을 읽지 않게 하기 위해서다.

### 3.1 원본 생성 요청

`cc:shooter-sound` 세션에 한 번에 보낸 목록이다(소리마다 생성 1회, 2026-12-11 13:18Z, thread `thr_0mxj0hmq7fc77cd8124`, 설계 검토 APPROVED 뒤). 도구와 인자는 그 세션이 ElevenLabs MCP 의 도구 스키마(`creative_get_flow_node_types` · `creative_get_model_schema` · `creative_run_flow_nodes`)에서 읽어 2026-12-11 13:14Z 에 답한 값이다(설계 검토 (c), thread `thr_0mxj0bua8a0139947c0`). 소리마다 `creative_add_flow_node` 로 sfx 노드를 만들어 `model_parameters` 에 아래 값을 넣고 `creative_run_flow_nodes` 로 생성한다. `creative_generate_in_flow` 에는 `model_parameters` 인자가 없어 길이 · `loop` 를 줄 수 없으므로 쓰지 않는다.

| 인자 | 보내는 값 | 스키마의 값 범위 · 기본값 |
|---|---|---|
| `model_id` | `eleven_text_to_sound_v3` | `eleven_text_to_sound_v3`(기본) · `eleven_text_to_sound_v2` |
| `duration_seconds` | 아래 표의 생성 길이 | 0.5 ~ 30, 선택 인자 |
| `loop` | `false` | boolean, 기본 `false` |
| `prompt_influence` | 0.6(설명을 따르는 정도) | 0 ~ 1, 기본 0.3 |
| `generations_count` | 1 | 1 ~ 4. 빼면 sfx 는 4개가 청구된다 |

출력 형식은 고를 수 없다(sfx 스키마의 인자는 `duration_seconds` · `prompt_influence` · `loop` 세 가지뿐이다). 생성 전에 `creative_run_flow_nodes` 의 `estimate_only` 로 크레딧을 읽어 결과 보고에 적는다. 받은 파일은 그 세션이 `afconvert` 로 PCM 16비트 · 모노 · 22050Hz WAV 로 바꿔 `src/data/sounds/<소리 id>.wav` 에 둔다. 생성 길이는 API 의 범위(0.5 ~ 30초) 안에서 자를 여유를 두고 골랐다. 재생 길이는 clip 의 `seconds` 가 정한다.

| 소리 id | 생성 설명(영어 프롬프트) | 생성 길이(초) | `loop` |
|---|---|---|---|
| `shot.pistol` | Single 9mm pistol gunshot, close and dry, sharp crack with a short tail, no reverb, no music | 0.6 | 아니오 |
| `shot.smg` | Single submachine gun shot, loud and close, snappy high-pitched pop, very short and dry, no music | 0.5 | 아니오 |
| `shot.shotgun` | Single pump-action shotgun blast, close, deep heavy boom with a short tail, no pump or reload sound, no music | 1.0 | 아니오 |
| `shot.rifle` | Single assault rifle gunshot, punchy mid-pitched crack, short and dry, no music | 0.6 | 아니오 |
| `shot.sniper` | Single high-powered sniper rifle shot, heavy sharp crack followed by a long rolling echo tail, no music | 1.5 | 아니오 |
| `shot.flamer` | Flamethrower spraying a continuous stream of fire, steady roaring whoosh, no ignition click, no music | 1.0 | 아니오 |
| `shot.minigun` | Single round from an electric minigun, very short buzzy mechanical pop, dry, no spin-up, no music | 0.5 | 아니오 |
| `enemyShot` | Single rifle gunshot heard from a distance, muffled, loud and clear recording, short, no music | 0.5 | 아니오 |
| `explosion` | Large explosion, deep boom with crackling debris and low rumble fading out, no music | 2.0 | 아니오 |
| `hurt` | Short pained grunt of a male soldier being hit, single grunt, no words, no music | 0.5 | 아니오 |
| `kill` | Loud, close, short dull thud of a body hitting the ground, no voice, no music | 0.5 | 아니오 |
| `pickup` | Video game item pickup sound, short bright rising chime, no music | 0.6 | 아니오 |
| `reload` | Gun magazine reload, two quick metallic clicks, no gunshot, no music | 0.8 | 아니오 |
| `throw` | Short whoosh of a hand grenade being thrown through the air, no explosion, no music | 0.5 | 아니오 |
| `rocket` | Rocket launcher firing, sharp launch thump followed by a hissing rocket trail flying away, no explosion, no music | 2.0 | 아니오 |
| `dash` | Quick swift whoosh of a person dashing sideways, cloth movement, no voice, no music | 0.5 | 아니오 |
| `wave` | Two-tone alert horn signalling the start of a new enemy wave, video game, no voice | 1.2 | 아니오 |

- 생성 길이 합은 14.8초다(위 표 셋째 열을 더한 값).
- `loop` 는 모두 끈다. 화염방사기도 0.4초만 잘라 0.35초마다 다시 내므로 이어지는 소리는 겹침 0.05초와 fade 가 만든다. 끊김 없이 이어지게 만든 2초 원본은 쓰지 않는다(설계 검토 (b)). 크기는 생성 뒤 `wc -c src/data/sounds/*.wav` 로 재서 이 줄에 적는다: 17개 합 715256 바이트(2026-12-11). 17개 모두 PCM 16비트 · 모노 · 22050Hz 이고 chunk 가 `fmt ` 16 · `FLLR` 4044 · `data` 다. 길이는 `dash` · `enemyShot` · `hurt` · `kill` · `shot.minigun` · `shot.smg` · `throw` 가 0.48초(요청 0.5)이고 `shot.sniper` 가 1.48초(요청 1.5), 나머지는 요청한 길이다. 최댓값(절댓값)이 낮은 원본은 `shot.smg` 238 · `kill` 410 · `enemyShot` 797 이다(32767 기준, `node` 로 `data` chunk 를 읽어 쟀다).
- 생성한 원본을 공개 저장소에 넣는 것은 사용자가 허락했다(2026-12-11, thread `user-request-5`, 원문: 「공개 저장소에 넣어도 돼」, D-74). `src/data/sounds/*.wav` 를 그대로 커밋한다.
- 들리는 것은 사용자가 판정한다(T14-6). 마음에 들지 않는 id 는 설명을 고쳐 그 id 만 다시 생성하고, `tools/measure-sounds.mjs` 로 clip 을 고친다.

## 4. WAV 만들기와 보관

| 항목 | 값 |
|---|---|
| 원본 형식 | RIFF WAV, PCM 16비트, 모노, 22050Hz. `afconvert` 가 `fmt ` · `data` 사이에 `FLLR` chunk 를 넣으므로(2026-12-11 `afconvert -f WAVE -d LEI16@22050 -c 1` 출력의 chunk 를 `node` 로 읽어 `fmt ` 16 · `FLLR` 4044 · `data` 를 확인했다) chunk 를 차례로 읽어 `fmt ` 와 `data` 를 찾는다. 머리 44바이트를 가정하지 않는다. 크기가 홀수인 chunk 뒤에는 채움 바이트 1개가 있으므로 다음 chunk 는 `8 + size + (size & 1)` 뒤에서 읽는다 |
| 만드는 형식 | RIFF WAV, PCM 16비트, 모노, 22050Hz. 머리는 44바이트(`RIFF` · `fmt ` · `data`)만 쓴다 |
| 음량 | 표본 값에 `--volume <0~100>`(기본 70) ÷ 100 × clip `gain` 을 곱해 반올림해 굽는다. `volume ÷ 100` 은 1 이하이고 자른 구간 최댓값 × `gain` 은 32767 이하라 16비트 범위를 넘지 않는다. 자른 구간 최댓값 × `gain` 이 32767 을 넘으면 `clipWav` 가 소리 id 가 든 이유로 던지고 `openAudio` 가 종료 코드 2 로 끝낸다(D-88). backend 마다 음량 인자가 다르고 `aplay` 에는 없어서, 음량을 파일에 넣으면 모든 backend 에서 같다(D-56 · D-71) |
| 보관 자리 | `${os.tmpdir()}/peer-bridge-demo-shooter-sounds/<hash>/<소리 id>.wav`. `<hash>` 는 소리 표 전체 · 원본 파일마다의 바이트 · 음량 · 표본율 · 처리 판 번호의 SHA-256 앞 12자다. 표 · 원본 · 음량이 바뀌면 다른 폴더가 된다 |
| 다시 쓰는 판정 | 폴더가 있는지가 아니라 소리 표의 모든 id 에 `<id>.wav` 가 있고 크기가 `44 + round(seconds × 22050) × 2` 바이트인지로 본다. 하나라도 어긋나면 다시 만든다. 만드는 도중 끝난 판, 두 게임이 동시에 만든 판, dirhelper 가 파일만 지운 폴더가 여기서 걸린다 |
| 만드는 차례 | 같은 부모 폴더 안에 `fs.mkdtempSync` 로 임시 폴더를 만들어 모든 파일을 쓴 뒤 `<hash>` 로 `renameSync` 한다. 판정에 걸린 옛 `<hash>` 폴더가 있으면 먼저 `rmSync({ recursive: true })` 한다. `rename` 이 `EEXIST` · `ENOTEMPTY` 로 실패하면(다른 게임이 먼저 옮겼다) 임시 폴더를 지우고 판정을 한 번 더 한다. 그래도 어긋나면 쓰기 실패로 본다 |
| 쓰기 실패 | `EACCES` · `ENOSPC` · `EROFS` 등으로 만들지 못하면 `auto` 는 `bell` 로, `player` 는 stderr 에 이유를 내고 종료 코드 2 로 끝난다(터미널을 열기 전이라 되돌릴 화면 상태가 없다, 5절 「부르는 차례」). `auto` 가 `bell` 로 바꾼 이유는 `audio.reason` 에 두고 `--log` 시작 줄의 `soundReason` 에 적는다 |
| 원본 읽기 실패 | 원본이 없거나(`ENOENT`) 형식이 위 「원본 형식」과 다르거나 `start + seconds` 가 원본 길이를 넘으면 쓰기 실패와 같이 처리하고, 이유에 소리 id 를 적는다. `start + seconds` 초과는 실행 환경이 아니라 `sounds.mjs` 의 데이터 결함이라 T14-1 ① 에서 잡는 것이 주 경로이고, 실행 중 처리는 안전장치다 |
| 지우기 | 게임은 지우지 않는다. macOS 는 `$TMPDIR` 의 3일 지난 파일을 매일 지운다(`/System/Library/LaunchDaemons/com.apple.bsd.dirhelper.plist` 의 `CLEAN_FILES_OLDER_THAN_DAYS`) |
| 만드는 때 | `openAudio`(5절)가 인자 해석 바로 뒤, `openTerminal` 전에. 만드는 데 걸린 ms 를 `audio.buildMs` 에 두고 `--log` 시작 줄의 `soundBuildMs` 에 적는다 |

## 5. 모듈과 연결

| 파일 | 하는 일 | 주인 |
|---|---|---|
| `src/data/sounds.mjs` | 3절 표(`SOUNDS`: id → 원본 파일 이름 · clip · minInterval · priority · bell), 무기 id → 소리 id | T14 |
| `src/data/sounds/*.wav` | 원본 17개(3.1절). 메인 세션이 넣고 카드는 고치지 않는다 | 메인 세션 |
| `src/audio/wav.mjs` | `readWav(buffer) -> { sampleRate, channels, bits, samples: Int16Array }`(chunk 를 차례로 읽고 홀수 크기 chunk 뒤 1바이트를 건너뛴다) · `clipWav(samples, clip, { sampleRate, volume }) -> Buffer`(자르기 · fade · 음량 · 44바이트 머리) | T14 |
| `tools/measure-sounds.mjs` | 원본마다 길이 · 최댓값 · 앞 무음 길이 출력(3절) | T14 |
| `src/audio/sound.mjs` | backend 고르기, WAV 보관, `openAudio` · `playSounds` · `toggleMute` · `closeAudio` | T14 |

```js
openAudio(options, env) -> { audio, error }   // main.mjs 가 parseArgs 바로 뒤, openTerminal 전에 부른다. env 는 process.env(PATH · SSH_CONNECTION · SSH_TTY 를 읽는다).
                                               // error 는 --sound player 에서 재생 명령이 없거나 WAV 를 쓰지 못했을 때의 이유 문자열, 아니면 null
audio = {
  backend,          // 'afplay' | 'paplay' | 'pw-play' | 'aplay' | 'bell' | 'off'
  command,          // backend 의 실행 파일 경로. bell · off 면 null
  files,            // 소리 id → WAV 경로
  muted: false,     // M 으로 바꾼다
  voices: [],       // 살아 있는 자식 { child, id, priority, startedAt }
  lastAt: {},       // 소리 id → minInterval 을 지나 마지막으로 낸 실제 시각(ms). 동시 재생 수가 차서 버려도 적는다. 적지 않으면 꽉 찬 동안 틱마다 다시 시도해 soundDropped 가 틱 수만큼 는다
  bellAt: 0,
  maxVoices,        // 처음 값 MAX_VOICES(2절)
  buildMs,          // WAV 를 만들거나 판정하는 데 걸린 ms(4절)
  reason,           // auto 가 bell 로 정한 이유(SSH · 재생 명령 없음 · 쓰기 실패), 없으면 null
  failStreak: 0,    // 연속 실패(위 표)
  counts: { played: 0, dropped: 0, evicted: 0, failed: 0, voicesMax: 0 },   // --log 요약 줄이 1초마다 읽고 비운다
  writeBell: null,  // main.mjs 가 openTerminal 뒤 backend 와 상관없이 () => term.bell() 을 넣는다. 실행 중 bell 로 바뀌어도(5절 실패 표) 쓸 수 있다
}
playSounds(game)    // tick.mjs 차례 13a. game.audio 가 null · muted · backend 'off' 면 바로 돌아간다
toggleMute(game)    // controls.mjs 가 M 키에서 부른다
closeAudio(audio)   // main.mjs 가 루프가 끝난 뒤 term.close() 앞에서 부른다. 살아 있는 voices 에 SIGTERM
```

- 부르는 차례(`src/main.mjs` 의 `startGame`): ① `parseArgs` ② `openAudio`. `error` 가 있으면 사용법 오류와 같이 stderr 에 이유를 내고 종료 코드 2 로 끝난다. 아직 raw 모드 · 대체 화면에 들어가지 않았으므로 `term.close()` 가 필요 없다 ③ `openTerminal` ④ `audio.writeBell = () => term.bell()` ⑤ `game.audio = audio`. backend 고르기(PATH 의 `X_OK` 검사 · SSH)와 WAV 만들기가 모두 ② 안에 있다. 이 차례라 stdin 이 TTY 가 아닌 자리(세션 셸)에서도 ② 의 종료 코드 2 를 확인할 수 있다(T14-4 ①).
- `playSounds` 가 BEL 을 낼 차례인데 `audio.writeBell` 이 `null` 이면(`node -e` 확인) BEL 을 건너뛰고 `counts.played` 를 올리지 않는다. 예외를 던지지 않는다.
- `game.audio` 는 `log` 와 같은 꼴이다. `createGame` 이 `null` 로 두고 `main.mjs` 가 `openAudio` 결과를 넣는다. `resetGame` 은 `caps` · `input` · `debug` · `log` 와 함께 `audio` 도 남긴다(음소거가 다시 시작해도 남는다). `node -e` 확인은 `audio` 가 `null` 이라 소리를 내지 않는다.
- 틱 차례 13a: `writeEvents`(13) 다음, 이벤트를 지우는 14 앞. `status != 'playing'` 인 틱은 차례 2 에서 끝나므로 일시 정지 · 제목 · 게임 오버에서는 소리가 나지 않는다. 시험장(`--sandbox`)은 `playing` 이라 소리가 난다.
- `toggleMute` 는 `M` 에서만 불린다(6절). `tick.mjs` 1행 주석(「뒤 카드는 이 파일을 고치지 않고」)은 k14 가 차례 13a 를 더하며 2026-12-11 추가 카드의 예외를 적어 고친다.
- 자식 프로세스는 `spawn(command, args, { stdio: 'ignore' })` 로 띄운다. 실패 경로는 아래 표다. 「연속 실패」는 성공(종료 코드 0, 또는 이 모듈이 교체 · `closeAudio` 로 보낸 `SIGTERM` 으로 끝남)이 한 번 오면 0 으로 돌아간다.

| 경우 | 처리 |
|---|---|
| `spawn` 이 그 자리에서 예외를 던진다(`EAGAIN` · `EMFILE`) | `try` 로 받는다. 그 소리는 버리고 `counts.failed` 와 연속 실패를 1 올린다 |
| `error` 이벤트(`ENOENT` · `EACCES`) | `counts.failed` · 연속 실패를 1 올린다 |
| 종료 코드가 0 이 아니거나 이 모듈이 보내지 않은 신호로 끝났다(오디오 장치 없음 · 파일 없음) | `counts.failed` · 연속 실패를 1 올린다 |
| 연속 실패가 5번 | backend 를 바꾼다. `auto` 로 고른 것이면 `bell`, `--sound player` 면 `off`. `--log` 에 `{"kind":"sound","t":…,"backend":…,"reason":…}` 한 줄 |
| `voices` 에서 빼는 때 | `exit` 와 `error` 중 먼저 온 것. 같은 자식을 두 번 빼지 않는다(`voices` 에 없으면 아무것도 하지 않는다). `close` 는 쓰지 않는다(`stdio: 'ignore'` 라 `exit` 뒤에 따로 기다릴 스트림이 없다) |
- 신호(`SIGTERM` · `SIGHUP`)로 끝나는 경로(`terminal.mjs`)는 `closeAudio` 를 부르지 않는다. 남은 자식은 길어야 1초 안에 스스로 끝난다(1절 표).
- `term.bell()` 은 `terminal.mjs` 에 더한다. 터미널에 쓰는 바이트열은 이 파일이 갖기 때문이다(`architecture.md` 2절). 본문은 `term.write('\x07')` 한 줄이다(`screen.flush` 가 쓰는 `term.write` 와 같은 `stdout.write` 라 프레임 바이트열 사이에 끼지 않는다).

## 6. 끄는 방법과 보이는 자리

| 방법 | 동작 |
|---|---|
| `--sound auto\|player\|bell\|off` | 기본 `auto`(1절). `player` 는 재생 명령을 못 찾으면 사용법 오류처럼 stderr 에 이유를 내고 종료 코드 2 로 끝난다 |
| `--volume <0~100>` | 기본 70. 범위 밖이면 종료 코드 2 |
| `M` 키 | `title` · `playing` · `paused` · `over` 에서 음소거를 켜고 끈다(`controls.mjs`). `help` 에서는 다른 키처럼 도움말을 닫기만 한다(`pickTransition` 이 먼저 `closeHelp` 를 고르고 한 틱에 전환 하나만 처리한다). 다시 시작해도 남는다 |
| HUD | 아래 아래 줄(`render.md` 4절)에 음소거면 `소리 꺼짐`(어두운 색). `drawStatusRow` 에서 G 모드 표시 뒤, 처치 알림의 너비(`room`)를 `x` 로 셈하기 전에 놓는다. backend 가 `off` 면 아무것도 쓰지 않는다 |
| 제목 화면 | 기능 감지 줄에 `소리: afplay` · `소리: BEL` · `소리: 없음`. 음소거면 뒤에 `꺼짐`(제목에는 HUD 가 없어 M 의 결과가 이 줄에만 보인다) |
| 도움말 | `M` · `소리 켜기 / 끄기` 행 |
| `--log` | 시작 줄에 `sound`(backend) · `soundReason` · `soundBuildMs`, 요약 줄에 `soundPlayed` · `soundDropped` · `soundEvicted` · `soundFailed` · `soundVoicesMax`, backend 가 바뀔 때 `sound` 줄 |

## 7. 확인 방법

세션은 소리를 들을 수 없다. 그래서 자동 확인은 `--log` 의 수 · 프로세스 수 · 파일로 하고, 소리가 어떻게 들리는지는 사용자가 판정한다. 자동 확인은 사용자가 쓰는 Mac Studio 에서 돌므로 `--volume 0` 으로 한다. 시나리오는 `verification.md` 3절 T14-1 ~ T14-6 이다.
