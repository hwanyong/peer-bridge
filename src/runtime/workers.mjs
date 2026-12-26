import { EventEmitter } from 'node:events';
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, execFileSync } from 'node:child_process';
import { codexSessionArgs } from '../adapters/codex/session-args.mjs'
import { createLineSplitter, resolveAgyModels } from '../protocol.mjs';
import { terminateChild } from './processes.mjs'
import { resolveSpawnTarget } from './spawn-target.mjs';
import { inheritedEnv } from './session-env.mjs'
import { findCodexSessionFiles, readCodexSessionModel } from './host-discovery.mjs'

// SSH 세션에 띄운 pbridged(화면 로그인 세션이 없었거나, 다른 버전이 띄웠다. client/login-session.mjs)의 claude 와 agy 는 화면에서 한
// 로그인을 쓰지 못하므로 할 일을 덧붙인다. command 를 SSH 세션에서 실행하면 두 CLI 모두 Keychain 대신 파일에 로그인을 저장한다
// (claude: code.claude.com/docs/en/authentication, agy 1.6.4 의 cli.log: 「Using file-based token storage because SSH session detected」)
const explainSshLogin = (text, command) => {
  const restart = process.platform == 'darwin' ? 'If you are logged in on its screen, run "pbridge daemon stop" there and connect again. Otherwise ' : ''
  return `${text} (pbridged on ${os.hostname()} was started over SSH and cannot use the login made on its screen. ${restart}ssh to it once and run "${command}".)`
}

const explainClaudeLogin = (text) => {
  if (process.platform != 'darwin' || !process.env.SSH_CONNECTION || !/not logged in/i.test(text)) return text
  return explainSshLogin(text, 'claude auth login')
}

const explainAgyLogin = (text) => {
  if (!process.env.SSH_CONNECTION || !/authentication (required|failed)/i.test(text)) return text
  return explainSshLogin(text, 'agy login --no-browser')
}

// Never through a shell: message bodies, cwd and session ids are arguments (see spawn-target.mjs).
function spawnPortable(bin, args, { cwd, env, stdio = ['pipe', 'pipe', 'pipe'] }) {
  const target = resolveSpawnTarget(bin, args);
  return spawn(target.command, target.args, { cwd, env, stdio, windowsHide: true });
}

class BaseStreamWorker extends EventEmitter {
  constructor({ peerId, runtime, bin, args, cwd, env }) {
    super();
    this.peerId = peerId;
    this.runtime = runtime;
    this.bin = bin;
    this.args = args;
    this.cwd = cwd || process.cwd();
    this.env = { ...inheritedEnv(), ...(env || {}) };
    this.proc = null;
    this.sessionId = null;
    this.closed = false;
    this.stderrTail = '';
    this.pendingTurn = null;
    this.turnQueue = Promise.resolve();
  }

  start() {
    this.proc = spawnPortable(this.bin, this.args, {
      cwd: this.cwd,
      env: this.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const splitStdout = createLineSplitter((line) => this._handleStdoutLine(line));
    this.proc.stdout.on('data', splitStdout);

    // Each stderr line is also emitted as 'stderr': some CLIs write warnings only there
    // (claude ignoring the permissions of an untrusted folder).
    const splitStderr = createLineSplitter((line) => this.emit('stderr', line));
    this.proc.stderr.on('data', (chunk) => {
      this.stderrTail = (this.stderrTail + chunk.toString('utf8')).slice(-2000);
      splitStderr(chunk);
    });

    this.proc.on('error', (err) => {
      this._rejectPendingTurn(err);
      this.emit('error', err);
    });

    this.proc.on('exit', (code, signal) => {
      this.closed = true;
      const err = new Error(`${this.runtime} worker exited (code=${code}, signal=${signal})`);
      this._rejectPendingTurn(err);
      this.emit('exit', { code, signal, stderr: this.stderrTail });
    });

    return this;
  }

  get pid() {
    return this.proc?.pid ?? null;
  }

  _handleStdoutLine(_line) {
    throw new Error('Not implemented');
  }

  _formatInput(_content) {
    throw new Error('Not implemented');
  }

  _resolvePendingTurn(result) {
    if (!this.pendingTurn) return;
    const { resolve, timer } = this.pendingTurn;
    clearTimeout(timer);
    this.pendingTurn = null;
    resolve(result);
  }

  _rejectPendingTurn(err) {
    if (!this.pendingTurn) return;
    const { reject, timer } = this.pendingTurn;
    clearTimeout(timer);
    this.pendingTurn = null;
    reject(err);
  }

  sendTurn(content, { timeoutMs = 180_000 } = {}) {
    const run = async () => {
      if (this.closed || !this.proc || !this.proc.stdin.writable) {
        throw new Error(`${this.runtime} worker is closed`);
      }
      this.emit('turn_start', { content });
      const turnPromise = new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pendingTurn = null;
          // The CLI keeps working on the timed-out turn, and its late result would resolve the next
          // queued turn. Stop the process first: stop() ends stdin synchronously, so the next queued
          // turn sees a closed worker instead of writing to it.
          this.stop({ graceMs: 0 }).catch(() => {});
          reject(new Error(`${this.runtime} worker turn timed out after ${timeoutMs}ms; worker stopped`));
        }, timeoutMs);
        this.pendingTurn = { resolve, reject, timer, textParts: [] };
      });
      this.proc.stdin.write(`${JSON.stringify(this._formatInput(content))}\n`);
      const res = await turnPromise;
      this.emit('turn_result', res);
      return res;
    };

    const next = this.turnQueue.then(run, run);
    this.turnQueue = next.catch(() => {});
    return next;
  }

  async stop({ graceMs = 2000 } = {}) {
    if (!this.proc || this.closed) return;
    const exitPromise = new Promise((resolve) => {
      if (this.closed) return resolve();
      this.once('exit', () => resolve());
    });

    try {
      this.proc.stdin.end();
    } catch {
      // ignore
    }

    const graceful = await Promise.race([
      exitPromise.then(() => true),
      new Promise((r) => setTimeout(() => r(false), graceMs)),
    ]);

    if (!graceful && !this.closed) {
      try {
        terminateChild(this.proc, 'SIGTERM');
      } catch {
        // ignore
      }
      const termed = await Promise.race([
        exitPromise.then(() => true),
        new Promise((r) => setTimeout(() => r(false), 1500)),
      ]);
      if (!termed && !this.closed) {
        try {
          terminateChild(this.proc, 'SIGKILL');
        } catch {
          // ignore
        }
      }
    }
  }
}

export class AgyStreamWorker extends BaseStreamWorker {
  constructor({ peerId, agyBin, conversationId, model, effort = null, cwd, env }) {
    const { cliModel } = resolveAgyModels(model);
    const args = [];
    if (conversationId) {
      args.push('--conversation', conversationId);
    }
    args.push('--input-format', 'stream-json', '--output-format', 'stream-json', '--model', cliModel);
    // agy 1.5.29 --help: "--effort  Reasoning effort for the current CLI session (none|low|medium|high|xhigh|max)"
    if (effort) args.push('--effort', effort);
    super({ peerId, runtime: 'agy', bin: agyBin, args, cwd, env });
    this.sessionId = conversationId || null;
  }

  _formatInput(content) {
    return { event: 'user', message: { content } };
  }

  _handleStdoutLine(line) {
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      return;
    }

    if (ev.conversation_id && ev.conversation_id !== this.sessionId) {
      this.sessionId = ev.conversation_id;
      this.emit('session_id', this.sessionId);
    }

    if (ev.event === 'step_update' && ev.step_update?.text_delta && this.pendingTurn) {
      this.pendingTurn.textParts.push(ev.step_update.text_delta);
      this.emit('progress', ev.step_update.text_delta);
    }

    if (ev.event === 'result') {
      const status = ev.result?.status || 'DONE';
      const response =
        ev.result?.response ??
        (this.pendingTurn ? this.pendingTurn.textParts.join('') : '');
      const result = {
        status,
        is_error: status === 'ERROR' || Boolean(ev.result?.error),
        error: ev.result?.error ? explainAgyLogin(String(ev.result.error)) : null,
        response,
        session_id: this.sessionId,
      };
      this._resolvePendingTurn(result);
    }
  }
}

export class CcStreamWorker extends BaseStreamWorker {
  constructor({ peerId, claudeBin, model, effort = null, permissionMode, noMcp = false, settingsPath = null, allowedTools = null, cwd, env }) {
    const args = [
      '-p',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--verbose',
    ];
    if (model) args.push('--model', model);
    if (effort) args.push('--effort', effort);
    if (permissionMode) args.push('--permission-mode', permissionMode);
    if (settingsPath) args.push('--settings', settingsPath);
    // Each value goes to claude as one argument; claude splits comma or space separated lists itself.
    if (allowedTools?.length) args.push('--allowedTools', ...allowedTools);
    if (noMcp) {
      args.push('--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}');
    }
    super({ peerId, runtime: 'cc', bin: claudeBin, args, cwd, env });
  }

  _formatInput(content) {
    return {
      type: 'user',
      message: { role: 'user', content },
    };
  }

  _handleStdoutLine(line) {
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      return;
    }

    if (ev.session_id && ev.session_id !== this.sessionId) {
      this.sessionId = ev.session_id;
      this.emit('session_id', this.sessionId);
    }

    if (ev.type === 'assistant' && Array.isArray(ev.message?.content)) {
      for (const block of ev.message.content) {
        if (block?.type === 'tool_use' && block.name) {
          const inp = block.input || {};
          const detail =
            inp.file_path || inp.path || inp.command || inp.pattern || inp.description || '';
          const shortDetail = String(detail).split('/').slice(-2).join('/').slice(0, 60);
          this.emit('progress', shortDetail ? `Tool: ${block.name} ${shortDetail}` : `Tool: ${block.name}`);
        } else if (block?.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
          this.emit('progress', block.text.trim());
        }
      }
    }

    if (ev.type === 'result') {
      const text = ev.is_error ? explainClaudeLogin(String(ev.result || 'claude error')) : ev.result
      const result = {
        status: ev.is_error ? 'ERROR' : 'DONE',
        is_error: Boolean(ev.is_error),
        error: ev.is_error ? text : null,
        response: typeof ev.result === 'string' ? text : '',
        session_id: this.sessionId || ev.session_id || null,
        duration_ms: ev.duration_ms ?? null,
      };
      this._resolvePendingTurn(result);
    }
  }
}

// codex 의 workspace-write sandbox 는 .git 을 읽기 전용으로 둔다. 그래서 git worktree add · git commit 이
// `.git/...lock: Operation not permitted` 로 실패한다(codex-cli 0.177.4, 2026-12-15 실측).
// 작업 폴더가 속한 저장소의 .git 디렉터리(linked worktree 면 원 저장소의 .git)를 돌려준다. 아니면 null.
// git 의 --git-common-dir 은 gitfile(.git 파일)과 .git/commondir 에 적힌 경로를 따라가므로, 그 답을 그대로 쓰면
// 한 턴이 .git/commondir 를 고쳐 다음 워커가 .git 이 아닌 폴더에 쓰기를 받게 할 수 있다. 그래서 작업 폴더의
// 실제 경로에서 위로 올라가며 처음 만나는 .git 디렉터리(심볼릭 링크 아님)를 직접 찾고, git 의 답이 그것과 같을 때만 쓴다
const writableGitDir = (cwd) => {
  try {
    const out = execFileSync('git', ['-C', cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000,
      windowsHide: true,
    })
    const common = out.trim()
    if (!common) return null
    let dir = fs.realpathSync(cwd)
    while (!fs.lstatSync(path.join(dir, '.git'), { throwIfNoEntry: false })?.isDirectory()) {
      const parent = path.dirname(dir)
      if (parent == dir) return null
      dir = parent
    }
    const enclosing = path.join(dir, '.git')
    return fs.realpathSync(common) == enclosing ? enclosing : null
  } catch {
    // git 이 없거나 저장소가 아니거나 경로를 읽을 수 없다
    return null
  }
}

export class CodexExecWorker extends EventEmitter {
  constructor({ peerId, codexBin, sessionId, model, effort = null, modelProvider, profile = null, sandboxMode, hasNetworkAccess = false, cwd, env }) {
    super();
    this.peerId = peerId;
    this.runtime = 'codex';
    this.bin = codexBin;
    this.sessionId = sessionId || null;
    this.model = model || null;
    // codex has no --effort flag; its config key is model_reasoning_effort (codex exec --help names it)
    this.effort = effort || null;
    // id of a [model_providers.<id>] table in ~/.codex/config.toml, passed as -c model_provider=<id>
    this.modelProvider = modelProvider || null;
    // $CODEX_HOME/<profile>.config.toml 의 이름. resume 은 `exec resume -p` 를 거절하고 `exec -p <name> resume` 은 받는다.
    // resume 턴에 빼면 기본 config.toml 로 돌아가므로(2026-12-16 codex-cli 0.177.4 측정) 모든 턴에 넘긴다
    this.profile = profile || null
    this.sandboxMode = sandboxMode || 'workspace-write';
    this.cwd = cwd || process.cwd();
    // workspace-write 일 때 sandbox 가 쓰기를 허용할 .git. 2026-12-15 사용자 결정으로 .git 전체(hooks · config 포함)다
    this.gitDir = this.sandboxMode == 'workspace-write' ? writableGitDir(this.cwd) : null
    this.hasNetworkAccess = hasNetworkAccess
    this.env = { ...inheritedEnv(), ...(env || {}) };
    this.closed = false;
    this.activeProc = null;
    this.turnQueue = Promise.resolve();
    this.stderrTail = '';
  }

  // workspace-write sandbox 는 인터넷과 로컬 소켓을 함께 막는다. 이 값은 둘을 함께 연다(codex-cli 0.177.4 · 0.178.0, 2026-12-26 측정).
  // 이 키만 바꾸므로 config.toml 의 다른 sandbox_workspace_write 값은 그대로 쓰인다
  _networkArgs() {
    return this.hasNetworkAccess ? ['-c', 'sandbox_workspace_write.network_access=true'] : []
  }

  // 첫 턴과 resume 턴에 같이 넘긴다. resume 은 --add-dir 을 받지 않고 -c 는 받는다.
  // ~/.codex/config.toml 에 sandbox_workspace_write.writable_roots 가 있으면 이 턴에서는 이 값이 그것을 대신한다
  _writableRootArgs() {
    if (!this.gitDir) return []
    return ['-c', `sandbox_workspace_write.writable_roots=${JSON.stringify([this.gitDir])}`]
  }

  get pid() {
    return this.activeProc?.pid ?? null;
  }

  start() {
    if (this.sessionId) {
      queueMicrotask(() => this.emit('session_id', this.sessionId));
    }
    return this;
  }

  _profileArgs() {
    return this.profile ? ['-p', this.profile] : []
  }

  // 이 턴을 처리한 provider · model · effort 를 codex 가 쓴 세션 파일에서 읽어 "model_info" 로 알린다.
  // `codex exec --json` 의 이벤트에는 이 값이 없고, -m · -c 로 주지 않은 값은 config.toml 의 값이 쓰이기 때문이다.
  // 세션 파일은 codex 가 받은 env 의 CODEX_HOME(없으면 $HOME/.codex) 아래에 있다. PBRIDGE_CODEX_DIR 과는 관계없다
  _emitModelInfo() {
    if (!this.sessionId) return
    const codexDir = this.env.CODEX_HOME || path.join(this.env.HOME || os.homedir(), '.codex')
    const [file] = findCodexSessionFiles(codexDir, this.sessionId)
    if (!file) return
    const info = readCodexSessionModel(file)
    if (!info.provider && !info.model && !info.effort) return
    this.emit('model_info', info)
  }

  // 이 워커의 세션 id 를 codex 의 셸 명령과 MCP 서버에 넘기는 인자. 등록된 MCP 서버가 바뀔 수 있어 턴마다 만든다
  async _sessionArgs() {
    const session = this.env.PBRIDGE_SESSION
    if (!session) return []
    const onStart = (child) => {
      this.activeProc = child
      if (this.closed) terminateChild(child, 'SIGTERM')
    }
    const { args, problem } = await codexSessionArgs({ bin: this.bin, session, profile: this.profile, cwd: this.cwd, env: this.env, onStart })
    this.activeProc = null
    if (problem && !this.closed) this.emit('stderr', problem)
    return args
  }

  _buildArgs(sessionArgs) {
    if (!this.sessionId) {
      const args = [
        'exec',
        ...this._profileArgs(),
        '--json',
        '--skip-git-repo-check',
        '-C',
        this.cwd,
      ];
      if (this.sandboxMode === 'danger-full-access') {
        args.push('--dangerously-bypass-approvals-and-sandbox');
      } else if (!this.sandboxMode || this.sandboxMode === 'workspace-write') {
        // codex-cli 0.174+: --approve-for-me implies workspace-write and conflicts with -s
        args.push('--approve-for-me');
      } else {
        args.push('-s', this.sandboxMode);
      }
      args.push(...this._writableRootArgs(), ...this._networkArgs(), ...sessionArgs)
      if (this.model) args.push('-m', this.model);
      if (this.effort) args.push('-c', `model_reasoning_effort=${this.effort}`);
      if (this.modelProvider) args.push('-c', `model_provider=${this.modelProvider}`);
      args.push('-');
      return args;
    }
    const args = ['exec', ...this._profileArgs(), 'resume', '--json', '--skip-git-repo-check'];
    if (this.sandboxMode === 'danger-full-access') {
      args.push('--dangerously-bypass-approvals-and-sandbox');
    }
    args.push(...this._writableRootArgs(), ...this._networkArgs(), ...sessionArgs)
    if (this.model) args.push('-m', this.model);
    if (this.effort) args.push('-c', `model_reasoning_effort=${this.effort}`);
    if (this.modelProvider) args.push('-c', `model_provider=${this.modelProvider}`);
    args.push(this.sessionId, '-');
    return args;
  }

  sendTurn(content, { timeoutMs = 180_000 } = {}) {
    const run = async () => {
      if (this.closed) {
        throw new Error('codex worker is closed');
      }
      this.emit('turn_start', { content });
      const args = this._buildArgs(await this._sessionArgs())
      if (this.closed) throw new Error('codex worker stopped')
      return new Promise((resolve, reject) => {
        const proc = spawnPortable(this.bin, args, {
          cwd: this.cwd,
          env: this.env,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        this.activeProc = proc;
        let settled = false;
        const textParts = [];
        let turnError = null;
        let stderr = '';

        const finish = (err, result) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (this.activeProc === proc) this.activeProc = null;
          if (err) {
            reject(err);
          } else {
            this.emit('turn_result', result);
            resolve(result);
          }
        };

        const timer = setTimeout(() => {
          try {
            terminateChild(proc, 'SIGTERM');
          } catch {
            // ignore
          }
          finish(new Error(`codex worker turn timed out after ${timeoutMs}ms`));
        }, timeoutMs);

        let reconnectErrors = 0;
        const splitStdout = createLineSplitter((line) => {
          let ev;
          try {
            ev = JSON.parse(line);
          } catch {
            return;
          }
          if (ev.type === 'thread.started' && ev.thread_id && ev.thread_id !== this.sessionId) {
            this.sessionId = ev.thread_id;
            this.emit('session_id', this.sessionId);
          } else if (ev.type === 'turn.started') {
            this.emit('progress', 'Codex turn started...');
          } else if (ev.type === 'item.completed') {
            reconnectErrors = 0;
            if (ev.item?.type === 'agent_message' && typeof ev.item?.text === 'string') {
              textParts.push(ev.item.text);
              this.emit('progress', ev.item.text);
            } else if (ev.item?.type === 'command_execution' && ev.item?.command) {
              this.emit('progress', `Cmd: ${String(ev.item.command).slice(0, 70)}`);
            } else if (ev.item?.type === 'file_change' && ev.item?.path) {
              this.emit('progress', `File: ${String(ev.item.path).split('/').slice(-2).join('/')}`);
            } else if (typeof ev.item?.text === 'string') {
              textParts.push(ev.item.text);
            }
          } else if (ev.type === 'turn.failed' || ev.type === 'error') {
            const msg = ev.error?.message || ev.message || 'codex turn failed';
            turnError = msg;
            this.emit('progress', `[error] ${msg}`);
            if (/reconnecting|connection failed/i.test(msg)) {
              reconnectErrors++;
              if (reconnectErrors >= 3) {
                try {
                  terminateChild(proc, 'SIGTERM');
                } catch {
                  // ignore
                }
                finish(new Error(`codex network unreachable after ${reconnectErrors} reconnects: ${msg}`));
              }
            }
          }
        });

        proc.stdout.on('data', splitStdout);
        const splitStderr = createLineSplitter((line) => this.emit('stderr', line));
        proc.stderr.on('data', (chunk) => {
          stderr = (stderr + chunk.toString('utf8')).slice(-2000);
          this.stderrTail = stderr;
          splitStderr(chunk);
        });

        proc.on('error', (err) => finish(err));
        proc.on('exit', (code, signal) => {
          if (this.closed && !settled) {
            finish(new Error('codex worker stopped'));
            return;
          }
          const isError = Boolean(turnError) || (code !== null && code !== 0) || Boolean(signal);
          const errorMsg =
            turnError || (isError ? stderr.trim() || `codex exited (code=${code}, signal=${signal})` : null);
          this._emitModelInfo()
          finish(null, {
            status: isError ? 'ERROR' : 'DONE',
            is_error: isError,
            error: errorMsg,
            response: textParts.join('\n').trim(),
            session_id: this.sessionId,
          });
        });

        try {
          proc.stdin.write(String(content ?? ''));
          proc.stdin.end();
        } catch (err) {
          finish(err);
        }
      });
    };

    const next = this.turnQueue.then(run, run);
    this.turnQueue = next.catch(() => {});
    return next;
  }

  async stop() {
    if (this.closed) return;
    this.closed = true;
    const proc = this.activeProc;
    this.activeProc = null;
    if (proc && !proc.killed) {
      try {
        terminateChild(proc, 'SIGTERM');
      } catch {
        // ignore
      }
    }
    this.emit('exit', { code: 0, signal: null, stderr: this.stderrTail });
  }
}

export class MockStreamWorker extends EventEmitter {
  constructor({ peerId, runtime, sessionId, responder }) {
    super();
    this.peerId = peerId;
    this.runtime = runtime;
    this.sessionId = sessionId || `mock-${peerId}`;
    this.closed = false;
    this.pid = process.pid;
    this.responder = responder || ((content) => `echo(${this.runtime}): ${content}`);
    this.turnQueue = Promise.resolve();
  }

  start() {
    queueMicrotask(() => this.emit('session_id', this.sessionId));
    return this;
  }

  sendTurn(content) {
    const run = async () => {
      if (this.closed) throw new Error('mock worker closed');
      this.emit('turn_start', { content });
      const response = await this.responder(content, this);
      const res = { status: 'DONE', is_error: false, error: null, response, session_id: this.sessionId };
      this.emit('turn_result', res);
      return res;
    };
    const next = this.turnQueue.then(run, run);
    this.turnQueue = next.catch(() => {});
    return next;
  }

  async stop() {
    if (this.closed) return;
    this.closed = true;
    this.emit('exit', { code: 0, signal: null, stderr: '' });
  }
}

// The headless worker of a runtime, as both the broker (peer.spawn) and `pbridge card` start one.
// sessionId continues an earlier service session (agy conversation, codex thread);
// cc headless workers always start a new Claude Code session.
export function createHeadlessWorker({
  runtime,
  config,
  peerId,
  sessionId = null,
  model = null,
  effort = null,
  modelProvider = null,
  profile = null,
  settingsPath = null,
  allowedTools = null,
  permissionMode,
  noMcp = false,
  sandboxMode,
  hasNetworkAccess = false,
  cwd,
  env,
}) {
  if (runtime === 'agy') {
    return new AgyStreamWorker({ peerId, agyBin: config.agyBin, conversationId: sessionId, model, effort, cwd, env });
  }
  if (runtime === 'cc') {
    return new CcStreamWorker({
      peerId,
      claudeBin: config.claudeBin,
      model,
      effort,
      permissionMode,
      noMcp,
      settingsPath,
      allowedTools,
      cwd,
      env,
    });
  }
  if (runtime === 'codex') {
    return new CodexExecWorker({
      peerId,
      codexBin: config.codexBin,
      sessionId,
      model,
      effort,
      modelProvider,
      profile,
      sandboxMode,
      hasNetworkAccess,
      cwd,
      env,
    });
  }
  throw new Error(`No headless worker for runtime "${runtime}"`);
}

