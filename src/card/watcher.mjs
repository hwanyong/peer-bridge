import fs from 'node:fs'
import { ensureHomeDir } from '../config.mjs'
import { cardsDir, ensureCardsDir, isSessionId } from './store.mjs'

// 카드 세션의 상태 파일이 바뀐 것을 알린다. 상태 파일은 감독 프로세스와 pbridge card 명령이 pbridged 를 거치지 않고 쓰므로 폴더를 지켜본다.
// 감독 프로세스가 상태를 적지 못하고 죽은 것은 파일이 바뀌지 않아 알리지 못한다. 그 상태는 목록을 다시 읽을 때 나온다(store.mjs 의 observedState)

// 이어서 온 변경을 모으는 시간
const GATHER_MS = 100

export class CardWatcher {
  // onChanged(sessionId) 는 상태 파일이 새로 생기거나 바뀔 때 불린다
  constructor({ config, onChanged }) {
    this.config = config
    this.onChanged = onChanged
    this.watcher = null
    this.changed = new Set()
    this.timer = null
  }

  start() {
    if (this.watcher) return
    ensureHomeDir(this.config.homeDir)
    ensureCardsDir(cardsDir(this.config))
    this.watcher = fs.watch(cardsDir(this.config), { persistent: false }, (event, file) => this._collect(file))
    // 폴더를 지울 때 난다. 다음 구독에서 다시 지켜본다
    this.watcher.on('error', () => this.stop())
  }

  stop() {
    this.watcher?.close()
    this.watcher = null
    clearTimeout(this.timer)
    this.timer = null
    this.changed.clear()
  }

  _collect(file) {
    const [sessionId, extension, ...rest] = String(file).split('.')
    if (!isSessionId(sessionId) || extension != 'json' || rest.length > 0) return
    this.changed.add(sessionId)
    this.timer ??= setTimeout(() => this._notify(), GATHER_MS)
  }

  _notify() {
    const changed = [...this.changed]
    this.changed.clear()
    this.timer = null
    for (const sessionId of changed) this.onChanged(sessionId)
  }
}
