import { EventEmitter } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveRuntimeBin } from '../config.mjs';
import { RpcError } from '../protocol.mjs';

const execFileAsync = promisify(execFile);

function parsePaseoJson(raw) {
  const txt = String(raw || '').trim();
  if (!txt) return {};
  try {
    return JSON.parse(txt);
  } catch {
    const firstBrace = txt.indexOf('{');
    const firstBracket = txt.indexOf('[');
    const start =
      firstBrace === -1
        ? firstBracket
        : firstBracket === -1
          ? firstBrace
          : Math.min(firstBrace, firstBracket);
    if (start >= 0) {
      try {
        return JSON.parse(txt.slice(start));
      } catch {
        // fall through
      }
    }
    return { raw: txt };
  }
}

export class PaseoClient {
  constructor({ paseoBin = resolveRuntimeBin('paseo'), host = null, home = null, execFn = null } = {}) {
    this.paseoBin = paseoBin;
    this.host = host || null;
    this.home = home || null;
    this.execFn =
      execFn ||
      (async (bin, args, opts) => {
        try {
          const { stdout, stderr } = await execFileAsync(bin, args, {
            maxBuffer: 16 * 1024 * 1024,
            timeout: opts?.timeoutMs || 180_000,
            cwd: opts?.cwd || process.cwd(),
            env: { ...process.env, ...(opts?.env || {}) },
            ...(process.platform === 'win32'
              ? { windowsHide: true, shell: /\.(cmd|bat)$/i.test(String(bin || '')) }
              : {}),
          });
          return { code: 0, stdout, stderr };
        } catch (err) {
          return {
            code: typeof err.code === 'number' ? err.code : 1,
            stdout: err.stdout || '',
            stderr: err.stderr || err.message || '',
          };
        }
      });
  }

  _globalFlags() {
    const flags = ['--json'];
    if (this.host) flags.push('--host', this.host);
    if (this.home) flags.push('--home', this.home);
    return flags;
  }

  async _exec(subArgs, opts = {}) {
    const args = [...this._globalFlags(), ...subArgs];
    const res = await this.execFn(this.paseoBin, args, opts);
    const parsed = parsePaseoJson(res.stdout || res.stderr);
    if (parsed?.error) {
      const code =
        parsed.error.code === 'DAEMON_NOT_RUNNING'
          ? 'PASEO_DAEMON_UNAVAILABLE'
          : parsed.error.code || 'PASEO_ERROR';
      throw new RpcError(code, parsed.error.message || 'Paseo CLI error', parsed.error);
    }
    if (res.code !== 0) {
      const msg = (res.stderr || res.stdout || `paseo exited with code ${res.code}`).trim();
      throw new RpcError('PASEO_ERROR', msg);
    }
    return parsed;
  }

  async listAgents({ cwd = null, includeAll = false, global = false } = {}) {
    const args = ['ls'];
    if (includeAll) args.push('--all');
    if (global || !cwd) args.push('--global');
    const out = await this._exec(args, { cwd: cwd || process.cwd(), timeoutMs: 15_000 });
    const agents = Array.isArray(out)
      ? out
      : Array.isArray(out.agents)
        ? out.agents
        : Array.isArray(out.items)
          ? out.items
          : [];
    if (cwd) {
      return agents.filter((a) => !a.cwd || a.cwd === cwd);
    }
    return agents;
  }

  async inspectAgent(agentId) {
    return this._exec(['inspect', agentId], { timeoutMs: 15_000 });
  }

  async runAgent({
    prompt,
    title = null,
    provider = null,
    model = null,
    mode = null,
    workspaceId = null,
    cwd = null,
    labels = [],
    wait = true,
    waitTimeout = null,
    timeoutMs = 180_000,
  } = {}) {
    const args = ['run'];
    if (!wait) args.push('--no-wait');
    if (title) args.push('--title', title);
    if (provider) args.push('--provider', provider);
    if (model) args.push('--model', model);
    if (mode) args.push('--mode', mode);
    if (workspaceId) args.push('--workspace', workspaceId);
    if (cwd) args.push('--cwd', cwd);
    if (waitTimeout) args.push('--wait-timeout', waitTimeout);
    for (const lbl of labels) {
      args.push('--label', lbl);
    }
    args.push('--', String(prompt || ''));
    return this._exec(args, { cwd: cwd || process.cwd(), timeoutMs });
  }

  async sendAgentPrompt({
    agentId,
    prompt,
    behavior = 'steer',
    wait = true,
    timeoutMs = 180_000,
  } = {}) {
    const args = ['send', '--behavior', behavior];
    if (!wait) args.push('--no-wait');
    args.push(agentId, '--prompt', String(prompt || ''));
    return this._exec(args, { timeoutMs });
  }

  async stopAgent(agentId) {
    return this._exec(['stop', agentId], { timeoutMs: 15_000 });
  }

  async deleteAgent(agentId) {
    return this._exec(['delete', agentId], { timeoutMs: 15_000 });
  }
}

function extractPaseoAgentId(res) {
  return (
    res?.agentId ||
    res?.agent_id ||
    res?.id ||
    res?.agent?.agentId ||
    res?.agent?.id ||
    null
  );
}

function extractPaseoResponse(res) {
  if (typeof res === 'string') return res;
  if (!res || typeof res !== 'object') return '';
  const direct =
    res.response ??
    res.output ??
    res.result ??
    res.lastMessage ??
    res.last_message ??
    res.message ??
    res.text;
  if (typeof direct === 'string') return direct;
  if (direct && typeof direct === 'object' && typeof direct.content === 'string') {
    return direct.content;
  }
  return JSON.stringify(res);
}

export class PaseoAgentWorker extends EventEmitter {
  constructor({
    peerId,
    name,
    client,
    sessionId = null,
    provider = null,
    model = null,
    agentMode = null,
    workspaceId = null,
    cwd = null,
    behavior = 'steer',
    wait = true,
  }) {
    super();
    this.peerId = peerId;
    this.name = name;
    this.runtime = 'paseo';
    this.client = client;
    this.sessionId = sessionId || null;
    this.provider = provider || null;
    this.model = model || null;
    this.agentMode = agentMode || null;
    this.workspaceId = workspaceId || null;
    this.cwd = cwd || process.cwd();
    this.behavior = behavior || 'steer';
    this.wait = wait !== false;
    this.closed = false;
    this.pid = null;
    this.turnQueue = Promise.resolve();
  }

  start() {
    if (this.sessionId) {
      queueMicrotask(() => this.emit('session_id', this.sessionId));
    }
    return this;
  }

  sendTurn(content, { timeoutMs = 180_000, behavior = null, wait = null } = {}) {
    const run = async () => {
      if (this.closed) {
        throw new Error('paseo worker is closed');
      }
      this.emit('turn_start', { content });
      const effectiveWait = wait !== null ? Boolean(wait) : this.wait;
      const effectiveBehavior = behavior || this.behavior;

      let raw;
      if (!this.sessionId) {
        raw = await this.client.runAgent({
          prompt: content,
          title: `peer-bridge:${this.name}`,
          provider: this.provider,
          model: this.model,
          mode: this.agentMode,
          workspaceId: this.workspaceId,
          cwd: this.cwd,
          labels: ['peer-bridge=spawned'],
          wait: effectiveWait,
          timeoutMs,
        });
        const agentId = extractPaseoAgentId(raw);
        if (agentId) {
          this.sessionId = agentId;
          this.emit('session_id', agentId);
        }
      } else {
        raw = await this.client.sendAgentPrompt({
          agentId: this.sessionId,
          prompt: content,
          behavior: effectiveBehavior,
          wait: effectiveWait,
          timeoutMs,
        });
      }

      const result = {
        status: raw?.status === 'error' || raw?.is_error ? 'ERROR' : 'DONE',
        is_error: Boolean(raw?.status === 'error' || raw?.is_error),
        error: raw?.error?.message || (raw?.is_error ? String(raw.error || 'paseo error') : null),
        response: extractPaseoResponse(raw),
        session_id: this.sessionId,
        raw,
      };
      this.emit('turn_result', result);
      return result;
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
