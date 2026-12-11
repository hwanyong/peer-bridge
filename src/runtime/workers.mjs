import { EventEmitter } from 'node:events';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createLineSplitter, resolveAgyModels } from '../protocol.mjs';
import { resolveSpawnTarget } from './spawn-target.mjs';

const execFileAsync = promisify(execFile);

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
    this.env = { ...process.env, ...(env || {}) };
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
        this.proc.kill('SIGTERM');
      } catch {
        // ignore
      }
      const termed = await Promise.race([
        exitPromise.then(() => true),
        new Promise((r) => setTimeout(() => r(false), 1500)),
      ]);
      if (!termed && !this.closed) {
        try {
          this.proc.kill('SIGKILL');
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
        error: ev.result?.error || null,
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
      const result = {
        status: ev.is_error ? 'ERROR' : 'DONE',
        is_error: Boolean(ev.is_error),
        error: ev.is_error ? String(ev.result || 'claude error') : null,
        response: typeof ev.result === 'string' ? ev.result : '',
        session_id: this.sessionId || ev.session_id || null,
        duration_ms: ev.duration_ms ?? null,
      };
      this._resolvePendingTurn(result);
    }
  }
}

export class CodexExecWorker extends EventEmitter {
  constructor({ peerId, codexBin, sessionId, model, effort = null, modelProvider, sandboxMode, cwd, env }) {
    super();
    this.peerId = peerId;
    this.runtime = 'codex';
    this.bin = codexBin;
    this.sessionId = sessionId || null;
    this.model = model || null;
    // codex has no --effort flag; its config key is model_reasoning_effort (codex exec --help names it)
    this.effort = effort || null;
    // id of a [model_providers.<id>] table in ~/.codex/config.toml; resume takes -c but not --profile
    this.modelProvider = modelProvider || null;
    this.sandboxMode = sandboxMode || 'workspace-write';
    this.cwd = cwd || process.cwd();
    this.env = { ...process.env, ...(env || {}) };
    this.closed = false;
    this.activeProc = null;
    this.turnQueue = Promise.resolve();
    this.stderrTail = '';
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

  _buildArgs() {
    if (!this.sessionId) {
      const args = [
        'exec',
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
      if (this.model) args.push('-m', this.model);
      if (this.effort) args.push('-c', `model_reasoning_effort=${this.effort}`);
      if (this.modelProvider) args.push('-c', `model_provider=${this.modelProvider}`);
      args.push('-');
      return args;
    }
    const args = ['exec', 'resume', '--json', '--skip-git-repo-check'];
    if (this.sandboxMode === 'danger-full-access') {
      args.push('--dangerously-bypass-approvals-and-sandbox');
    }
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
      const args = this._buildArgs();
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
            proc.kill('SIGTERM');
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
                  proc.kill('SIGTERM');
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
        proc.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
    this.emit('exit', { code: 0, signal: null, stderr: this.stderrTail });
  }
}

export class GeminiCliWorker extends EventEmitter {
  constructor({ peerId, geminiBin, sessionId, model, approvalMode, cwd, env }) {
    super();
    this.peerId = peerId;
    this.runtime = 'gemini';
    this.bin = geminiBin;
    this.sessionId = sessionId || null;
    this.model = model || null;
    this.approvalMode = approvalMode || 'yolo';
    this.cwd = cwd || process.cwd();
    this.env = { ...process.env, ...(env || {}) };
    this.closed = false;
    this.activeProc = null;
    this.turnQueue = Promise.resolve();
    this.stderrTail = '';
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

  sendTurn(content, { timeoutMs = 180_000 } = {}) {
    const run = async () => {
      if (this.closed) {
        throw new Error('gemini worker is closed');
      }
      this.emit('turn_start', { content });
      const text = String(content ?? '');
      const args = [];
      if (this.sessionId) {
        args.push('-r', this.sessionId);
      }
      // The prompt goes on stdin, never in argv: gemini's --help documents -p as "Appended to input on
      // stdin (if any)", and argv is capped (32,767 chars on Windows) and visible in `ps`.
      args.push('-p', '', '-o', 'stream-json', '--approval-mode', this.approvalMode);
      if (this.model) {
        args.push('-m', this.model);
      }

      return new Promise((resolve, reject) => {
        const proc = spawnPortable(this.bin, args, {
          cwd: this.cwd,
          env: this.env,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        this.activeProc = proc;
        let settled = false;
        let deltaText = '';
        let fullMessage = '';
        let fallbackJsonText = '';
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
            proc.kill('SIGTERM');
          } catch {
            // ignore
          }
          finish(new Error(`gemini worker turn timed out after ${timeoutMs}ms`));
        }, timeoutMs);

        const splitStdout = createLineSplitter((line) => {
          let ev;
          try {
            ev = JSON.parse(line);
          } catch {
            return;
          }
          if (ev.type === 'init' && ev.session_id && ev.session_id !== this.sessionId) {
            this.sessionId = ev.session_id;
            this.emit('session_id', this.sessionId);
          } else if (ev.type === 'message' && (ev.role === 'assistant' || ev.role === 'model')) {
            if (typeof ev.content === 'string') {
              if (ev.delta) {
                deltaText += ev.content;
              } else {
                fullMessage = fullMessage ? `${fullMessage}\n${ev.content}` : ev.content;
                this.emit('progress', ev.content);
              }
            }
          } else if (ev.type === 'error') {
            turnError = ev.error?.message || ev.message || 'gemini error';
          } else if (ev.type === 'result') {
            if (ev.status === 'error' || ev.error) {
              turnError = ev.error?.message || String(ev.error || 'gemini turn failed');
            }
          } else if (typeof ev.response === 'string') {
            if (ev.session_id && ev.session_id !== this.sessionId) {
              this.sessionId = ev.session_id;
              this.emit('session_id', this.sessionId);
            }
            fallbackJsonText = ev.response;
            if (ev.error) {
              turnError = ev.error?.message || String(ev.error);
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
            finish(new Error('gemini worker stopped'));
            return;
          }
          const response = (deltaText || fullMessage || fallbackJsonText).trim();
          const isError = Boolean(turnError) || (code !== null && code !== 0) || Boolean(signal);
          const errorMsg =
            turnError || (isError ? stderr.trim() || `gemini exited (code=${code}, signal=${signal})` : null);
          finish(null, {
            status: isError ? 'ERROR' : 'DONE',
            is_error: isError,
            error: errorMsg,
            response,
            session_id: this.sessionId,
          });
        });

        try {
          proc.stdin.write(text);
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
        proc.kill('SIGTERM');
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
// sessionId continues an earlier service session (agy conversation, codex thread, gemini session);
// cc headless workers always start a new Claude Code session.
export function createHeadlessWorker({
  runtime,
  config,
  peerId,
  sessionId = null,
  model = null,
  effort = null,
  modelProvider = null,
  settingsPath = null,
  allowedTools = null,
  permissionMode,
  noMcp = false,
  sandboxMode,
  approvalMode,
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
      sandboxMode,
      cwd,
      env,
    });
  }
  if (runtime === 'gemini') {
    // gemini 0.46.0 has no effort or reasoning flag (gemini --help), so effort is not passed
    return new GeminiCliWorker({ peerId, geminiBin: config.geminiBin, sessionId, model, approvalMode, cwd, env });
  }
  throw new Error(`No headless worker for runtime "${runtime}"`);
}

function shellQuote(arg) {
  return `'${String(arg).replace(/'/g, `'\\''`)}'`;
}

export async function spawnTmuxPane({ tmuxBin, runtime, bin, args, cwd, name, tmuxSocket }) {
  const socketArgs = tmuxSocket ? ['-L', tmuxSocket] : [];
  const cmdStr = [bin, ...args].map(shellQuote).join(' ');
  const sessionName = 'pbridge';

  const hasSession = await execFileAsync(tmuxBin, [...socketArgs, 'has-session', '-t', sessionName])
    .then(() => true)
    .catch(() => false);

  let paneId;
  if (!hasSession) {
    const { stdout } = await execFileAsync(tmuxBin, [
      ...socketArgs,
      'new-session',
      '-d',
      '-s',
      sessionName,
      '-n',
      `${runtime}-${name}`,
      '-c',
      cwd,
      '-P',
      '-F',
      '#{pane_id}',
      cmdStr,
    ]);
    paneId = stdout.trim();
  } else {
    const { stdout } = await execFileAsync(tmuxBin, [
      ...socketArgs,
      'new-window',
      '-t',
      sessionName,
      '-n',
      `${runtime}-${name}`,
      '-c',
      cwd,
      '-P',
      '-F',
      '#{pane_id}',
      cmdStr,
    ]);
    paneId = stdout.trim();
  }

  return { paneId, tmuxSession: sessionName, tmuxSocket: tmuxSocket || null };
}

export async function killTmuxPane({ tmuxBin, paneId, tmuxSocket }) {
  if (!paneId) return;
  const socketArgs = tmuxSocket ? ['-L', tmuxSocket] : [];
  await execFileAsync(tmuxBin, [...socketArgs, 'kill-pane', '-t', paneId]).catch(() => {});
}
