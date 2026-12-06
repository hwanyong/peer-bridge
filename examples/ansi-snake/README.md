# ANSI Snake

A truecolor terminal snake game for Node.js 18+ with zero dependencies — built end-to-end via multi-agent `peer-bridge` orchestration (`spawn`, `fanout`, `cross-review`). It features 5 themed stages, 5 item types, portals, moving hazards, combos, directional particle bursts, color waves, high scores, and an autopilot demo.

## Run

```sh
npm start                                   # interactive TUI (needs a TTY)
node bin/ansi-snake.mjs --stage 3 --seed 7  # start on stage 3 with a fixed seed
node bin/ansi-snake.mjs --demo 400          # autopilot demo; animated on a TTY, final frame + summary otherwise
npm test                                    # node --test test/*.test.mjs
```

| Flag | Value | Default |
|---|---|---|
| `--demo [ticks]` | number of engine ticks to run with the autopilot | off; `400` when the flag has no value |
| `--stage <n>` | first stage, `1`-`5` | `1` |
| `--seed <n>` | integer seed for item placement | current time (demo: `42`) |
| `--color <mode>` | `truecolor`, `ansi256` or `mono` | `truecolor` if `COLORTERM` says so, `mono` if `NO_COLOR` is set, else `ansi256` |
| `--store <file>` | score file path (also `ANSI_SNAKE_STORE`) | `~/.ansi-snake.json` |

The demo prints `DEMO ticks=<n> stage=<id> score=<n> result=<running|collision|all_clear>` as its last line. Bad arguments exit with code 2. Interactive mode without a TTY exits with code 1.

## Controls

| Key | Action |
|---|---|
| Arrows / `W` `A` `S` `D` | steer, move in menus |
| `Enter` | select |
| `P` / `Space` | pause and resume |
| `T` | toggle autopilot |
| `R` | retry after game over |
| `Esc` | back to menu |
| `Q` / `Ctrl-C` | quit |

## Stages and items

| Stage | Name | Target | Features |
|---|---|---|---|
| 1 | Neon Meadow | 100 | open field |
| 2 | Twin Pillars | 150 | two pillars |
| 3 | Portal Labyrinth | 200 | walls, 2 portal pairs |
| 4 | Magma Crossfire | 250 | cross walls, 3 hazards |
| 5 | Cyber Core | 320 | core block, 2 portal pairs, 2 diagonal hazards |

| Item | Points | Effect | From stage |
|---|---|---|---|
| ● apple | 10 | grow 1 | 1 |
| ★ golden star | 50 | grow 2, rainbow wave, expires after 60 ticks | 1 |
| ♨ turbo chili | 20 | faster ticks (x0.6) for 40 ticks | 2 |
| ❄ frost berry | 15 | slower ticks (x1.5) for 40 ticks | 2 |
| ◆ shield gem | 5 | absorbs one collision (up to 3) | 3 |

Eating again within 25 ticks raises the combo. Points are multiplied by the combo count, up to x5. Clearing a stage unlocks the next one.

## Modules

| File | Exports |
|---|---|
| `src/stages.mjs` | `STAGES`, `getStage(id)` |
| `src/items.mjs` | `ITEM_TYPES`, `pickItemType(rng, stageId)` |
| `src/engine.mjs` | `createRng(seed)`, `DIRS`, `SnakeEngine` (`queueDir`, `step` → events `eat` `combo` `portal` `shield_break` `stage_clear` `collision`, `getEffectiveTickMs`, `chooseAutoDir`, `getSnapshot`) |
| `src/store.mjs` | `ScoreStore` (`load`, `save`, `addScore`, `getHighScores`, `getOptions`, `setOptions`, `unlockStage`, `getUnlockedStage`) |
| `src/ansi.mjs` | SGR colour helpers, `stripAnsi`, `visualWidth`, `padEndVisual`, `truncateVisual` |
| `src/vfx.mjs` | `VfxEngine` (`handleEvents(events, snapshot)`, `update()`, `getSegmentColor`, `getShakeOffset`, `getBorderColor`, `getStats`) |
| `src/screens.mjs` | `MENU_ITEMS`, `OPTION_ITEMS`, menu and overlay `render*` functions |
| `src/renderer.mjs` | `renderGameFrame({ snapshot, vfx, colorMode, hint })` |
| `bin/ansi-snake.mjs` | CLI entry point |

The engine is deterministic for a given seed. `step()` advances one tick. The caller schedules ticks with `getEffectiveTickMs()` and draws frames at its own rate (the TUI draws at about 30 fps and calls `vfx.update()` once per frame).
