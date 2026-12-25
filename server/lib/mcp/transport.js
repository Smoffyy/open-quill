import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { isBlockedError } from './net.js';
import { via, isMember, patchServer, headersOf } from './store.js';

const PROTOCOL_VERSION = '2025-06-18';
export const CALL_TIMEOUT = 30000;
const INIT_TIMEOUT = 15000;
const NOTIFY_TIMEOUT = 5000;
const LIST_CHANGED_DELAY = 500;
const STDIO_BUF_MAX = 32 * 1024 * 1024;
const PRIVATE_ENV = ['DB_ENCRYPTION_KEY'];
const CLIENT_INFO = { name: 'open-quill', version: '1.0.0' };
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function failureText(e) {
  const blocked = isBlockedError(e);
  if (blocked) return blocked.message;
  const cause = e?.cause;
  if (e?.message === 'fetch failed' && cause) {
    const code = cause.code || cause.errors?.[0]?.code || '';
    if (code === 'ECONNREFUSED') return 'Nothing is listening at that address. Check that the MCP server is running and the port is right.';
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'That host name did not resolve.';
    if (code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT') return 'The connection timed out.';
    if (/CERT|SSL|TLS/.test(code)) return 'The server certificate was not accepted.';
    return `Could not connect: ${code || cause.message || 'unknown error'}.`;
  }
  return String(e?.message || e);
}

function parseHeaders(raw) {
  const out = {};
  for (const line of String(raw || '').split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

export function parseEnv(raw) {
  const out = {};
  for (const line of String(raw || '').split('\n')) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    const i = s.indexOf('=');
    if (i <= 0) continue;
    const key = s.slice(0, i).trim();
    let value = s.slice(i + 1).trim();
    if (value.length >= 2 && value[0] === value[value.length - 1] && (value[0] === '"' || value[0] === "'")) value = value.slice(1, -1);
    if (ENV_KEY.test(key)) out[key] = value;
  }
  return out;
}

export function splitArgs(raw) {
  const text = String(raw || '').trim();
  if (text.startsWith('[')) {
    try {
      const arr = JSON.parse(text);
      if (Array.isArray(arr) && arr.every(a => typeof a === 'string' || typeof a === 'number')) return arr.map(String);
    } catch {}
  }
  const out = [];
  let cur = '';
  let quote = '';
  let open = false;
  for (const ch of text) {
    if (quote) {
      if (ch === quote) quote = '';
      else cur += ch;
    } else if (ch === '"' || (ch === "'" && !cur && !open)) {
      quote = ch;
      open = true;
    } else if (/\s/.test(ch)) {
      if (cur || open) out.push(cur);
      cur = '';
      open = false;
    } else cur += ch;
  }
  if (cur || open) out.push(cur);
  return out;
}

function envValue(env, name) {
  const key = Object.keys(env).find(k => k.toLowerCase() === name.toLowerCase());
  return key ? env[key] : '';
}

export function resolveCommand(command, env = process.env, platform = process.platform) {
  if (platform !== 'win32') return { file: command, shell: false };
  const exts = (envValue(env, 'PATHEXT') || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean).map(e => e.toLowerCase());
  const named = path.extname(command) ? [command] : exts.map(e => command + e);
  const dirs = /[\\/]/.test(command) ? [''] : envValue(env, 'PATH').split(';').filter(Boolean);
  for (const dir of dirs) {
    for (const name of named) {
      const full = dir ? path.join(dir, name) : name;
      try {
        if (fs.statSync(full).isFile()) return { file: full, shell: /\.(cmd|bat)$/i.test(full) };
      } catch {}
    }
  }
  return { file: command, shell: false };
}

export function shellQuote(arg) {
  const s = String(arg);
  if (s && /^[\w\-.,:/\\@=+]+$/.test(s)) return s;
  return '"' + s.replace(/"/g, '""') + '"';
}

const stdioClients = new Map();
const httpSessions = new Map();
const sseClients = new Map();
const listTimers = new Map();
const serverCaps = new Map();

export function capabilitiesOf(id) {
  return serverCaps.get(id);
}

function killTree(proc, sync = false) {
  if (!proc || proc.exitCode != null) return;
  if (process.platform === 'win32' && proc.pid) {
    const args = ['/pid', String(proc.pid), '/T', '/F'];
    try {
      if (sync) spawnSync('taskkill', args, { stdio: 'ignore', windowsHide: true });
      else spawn('taskkill', args, { stdio: 'ignore', windowsHide: true }).on('error', () => {});
    } catch {}
    return;
  }
  try { proc.kill(); } catch {}
}

export function disconnect(id, sync = false) {
  const c = stdioClients.get(id);
  if (c) {
    killTree(c.proc, sync);
    stdioClients.delete(id);
  }
  const session = httpSessions.get(id);
  if (session?.sessionId && session.url && !sync) {
    fetch(session.url, { ...session.via, method: 'DELETE', headers: session.headers, signal: AbortSignal.timeout(NOTIFY_TIMEOUT) }).catch(() => {});
  }
  httpSessions.delete(id);
  const sse = sseClients.get(id);
  if (sse) {
    try { sse.client?.ctl.abort(); } catch {}
    sseClients.delete(id);
  }
}

let listChanged = () => {};

export function onListChanged(fn) {
  listChanged = fn;
}

function scheduleRefresh(id, userId) {
  clearTimeout(listTimers.get(id));
  const timer = setTimeout(() => { listTimers.delete(id); listChanged(id, userId); }, LIST_CHANGED_DELAY);
  if (typeof timer.unref === 'function') timer.unref();
  listTimers.set(id, timer);
}

function answerServer(msg, write) {
  if (msg.method === 'ping') write({ jsonrpc: '2.0', id: msg.id, result: {} });
  else write({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } });
}

function stdioClient(server) {
  const existing = stdioClients.get(server.id);
  if (existing && existing.proc.exitCode == null) return existing;
  stdioClients.delete(server.id);
  const env = { ...process.env, ...parseEnv(server.env) };
  for (const k of PRIVATE_ENV) delete env[k];
  const args = splitArgs(server.args);
  const run = resolveCommand(server.command, env);
  const proc = run.shell
    ? spawn([run.file, ...args].map(shellQuote).join(' '), { stdio: ['pipe', 'pipe', 'pipe'], env, shell: true, windowsHide: true })
    : spawn(run.file, args, { stdio: ['pipe', 'pipe', 'pipe'], env, windowsHide: true });
  const client = { proc, seq: 0, pending: new Map(), buf: '', ready: null, stderr: '' };
  const write = (obj) => { try { proc.stdin.write(JSON.stringify(obj) + '\n'); } catch {} };
  proc.stderr.on('data', (chunk) => { client.stderr = (client.stderr + chunk.toString('utf8')).slice(-4000); });
  proc.stdout.on('data', (chunk) => {
    client.buf += chunk.toString('utf8');
    if (client.buf.length > STDIO_BUF_MAX) {
      client.buf = '';
      fail(new Error('MCP server sent a message larger than the limit.'));
      killTree(proc);
      return;
    }
    let idx;
    while ((idx = client.buf.indexOf('\n')) !== -1) {
      const line = client.buf.slice(0, idx).trim();
      client.buf = client.buf.slice(idx + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.method && msg.id != null) { answerServer(msg, write); continue; }
      if (msg.method === 'notifications/tools/list_changed') { scheduleRefresh(server.id, null); continue; }
      if (msg.id != null && client.pending.has(msg.id)) {
        const { resolve, reject, timer } = client.pending.get(msg.id);
        client.pending.delete(msg.id);
        clearTimeout(timer);
        if (msg.error) reject(Object.assign(new Error(msg.error.message || 'MCP error'), { rpc: true }));
        else resolve(msg.result);
      }
    }
  });
  const fail = (err) => {
    for (const { reject, timer } of client.pending.values()) { clearTimeout(timer); reject(err); }
    client.pending.clear();
    if (stdioClients.get(server.id) === client) stdioClients.delete(server.id);
  };
  proc.stdin.on('error', () => {});
  proc.on('error', (e) => fail(new Error(e?.code === 'ENOENT'
    ? `Could not start the MCP server: "${server.command}" was not found. Install it, or give the full path to the program.`
    : `Could not start the MCP server: ${e?.message || e}`)));
  proc.on('exit', (code) => {
    const detail = client.stderr.trim().slice(-500);
    const missing = run.shell && /is not recognized as an internal or external command/i.test(detail);
    fail(new Error(missing
      ? `Could not start the MCP server: "${server.command}" was not found. Install it, or give the full path to the program.`
      : 'MCP server process exited' + (code != null ? ` (code ${code})` : '') + '.' + (detail ? ' ' + detail : '')));
  });
  client.write = write;
  stdioClients.set(server.id, client);
  return client;
}

function stdioRequest(client, method, params, timeoutMs) {
  return new Promise((resolve, reject) => {
    if (client.proc.exitCode != null) { reject(new Error('MCP server process exited.')); return; }
    const id = ++client.seq;
    const timer = setTimeout(() => { client.pending.delete(id); reject(new Error(`MCP request timed out after ${Math.round(timeoutMs / 1000)}s.`)); }, timeoutMs);
    client.pending.set(id, { resolve, reject, timer });
    try { client.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params: params || {} }) + '\n'); }
    catch (e) { client.pending.delete(id); clearTimeout(timer); reject(e); }
  });
}

async function stdioEnsureReady(server) {
  const client = stdioClient(server);
  if (!client.ready) {
    client.ready = (async () => {
      const result = await stdioRequest(client, 'initialize', { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO }, INIT_TIMEOUT);
      serverCaps.set(server.id, result?.capabilities || {});
      client.write({ jsonrpc: '2.0', method: 'notifications/initialized' });
    })().catch(e => { client.ready = null; throw e; });
  }
  await client.ready;
  return client;
}

export function parseSse(text) {
  const events = [];
  for (const block of String(text || '').split(/\r?\n\r?\n/)) {
    let event = 'message';
    const data = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    }
    if (data.length) events.push({ event, data: data.join('\n') });
  }
  return events;
}

export function pickResponse(text, contentType, id) {
  if ((contentType || '').includes('text/event-stream')) {
    const msgs = [];
    for (const e of parseSse(text)) { try { msgs.push(JSON.parse(e.data)); } catch {} }
    return msgs.find(m => m && m.id != null && String(m.id) === String(id) && !m.method)
      || msgs.find(m => m && m.error && m.id == null)
      || null;
  }
  try { return JSON.parse(text); } catch { return null; }
}

function httpHeaders(server, session) {
  const headers = { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream' };
  if (session?.protocolVersion) headers['MCP-Protocol-Version'] = session.protocolVersion;
  if (session?.sessionId) headers['Mcp-Session-Id'] = session.sessionId;
  return { ...headers, ...parseHeaders(headersOf(server)) };
}

function plainBody(text) {
  const raw = String(text || '').trim();
  const flat = /<html|<!doctype/i.test(raw) ? raw.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ') : raw;
  return flat.replace(/\s+/g, ' ').trim().slice(0, 200);
}

function httpFailure(status, text) {
  const body = plainBody(text);
  const lead = status === 401 || status === 403
    ? 'The MCP server refused the credentials. Check the headers'
    : status === 404 ? 'Nothing answers MCP at this URL. Check the path (often /mcp or /sse)'
      : status === 405 ? 'This URL does not accept MCP requests'
        : 'The MCP server returned an error';
  return Object.assign(new Error(`MCP HTTP ${status}: ${lead}.${body ? ' ' + body : ''}`), { status });
}

let httpSeq = 0;

async function httpRequest(server, method, params, session, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const id = ++httpSeq;
  try {
    const res = await fetch(server.url, { ...via(server),
      method: 'POST', headers: httpHeaders(server, session), signal: controller.signal,
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params: params || {} })
    });
    const newSession = res.headers.get('mcp-session-id') || session?.sessionId || null;
    const text = await res.text();
    if (!res.ok) throw httpFailure(res.status, isMember(server) ? '' : text);
    const msg = pickResponse(text, res.headers.get('content-type'), id);
    if (!msg) throw new Error('MCP server returned an unreadable response.');
    if (msg.error) throw Object.assign(new Error(msg.error.message || 'MCP error'), { rpc: true });
    return { result: msg.result, sessionId: newSession };
  } catch (e) {
    if (e?.name === 'AbortError') throw new Error(`MCP request timed out after ${Math.round(timeoutMs / 1000)}s.`, { cause: e });
    throw e;
  } finally { clearTimeout(timer); }
}

async function httpNotify(server, method, session) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NOTIFY_TIMEOUT);
  try {
    await fetch(server.url, { ...via(server), method: 'POST', headers: httpHeaders(server, session), signal: controller.signal, body: JSON.stringify({ jsonrpc: '2.0', method, params: {} }) });
  } catch {} finally { clearTimeout(timer); }
}

async function httpEnsureSession(server) {
  const cached = httpSessions.get(server.id);
  if (cached) return cached;
  const { result, sessionId } = await httpRequest(server, 'initialize', { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO }, null, INIT_TIMEOUT);
  serverCaps.set(server.id, result?.capabilities || {});
  const negotiated = typeof result?.protocolVersion === 'string' && result.protocolVersion ? result.protocolVersion : PROTOCOL_VERSION;
  const session = { sessionId, protocolVersion: negotiated, url: server.url, via: via(server) };
  session.headers = httpHeaders(server, session);
  await httpNotify(server, 'notifications/initialized', session);
  httpSessions.set(server.id, session);
  return session;
}

async function sseOpen(server, userId) {
  const ctl = new AbortController();
  const client = { ctl, endpoint: '', pending: new Map(), seq: 0, closed: false };
  const fail = (err) => {
    client.closed = true;
    for (const { reject, timer } of client.pending.values()) { clearTimeout(timer); reject(err); }
    client.pending.clear();
    if (sseClients.get(server.id)?.client === client) sseClients.delete(server.id);
  };
  const timer = setTimeout(() => ctl.abort(), INIT_TIMEOUT);
  let res;
  try {
    res = await fetch(server.url, { ...via(server), headers: { Accept: 'text/event-stream', ...parseHeaders(headersOf(server)) }, signal: ctl.signal });
  } catch (e) {
    clearTimeout(timer);
    throw e?.name === 'AbortError' ? new Error('MCP server did not open an event stream in time.') : e;
  }
  if (!res.ok) { clearTimeout(timer); throw httpFailure(res.status, isMember(server) ? '' : await res.text().catch(() => '')); }
  if (!(res.headers.get('content-type') || '').includes('text/event-stream')) { clearTimeout(timer); ctl.abort(); throw new Error('MCP server did not answer with an event stream.'); }
  let found, lost;
  const endpoint = new Promise((resolve, reject) => { found = resolve; lost = reject; });
  (async () => {
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const cut = buf.lastIndexOf('\n\n');
        if (cut === -1) continue;
        const ready = buf.slice(0, cut);
        buf = buf.slice(cut + 2);
        for (const e of parseSse(ready)) {
          if (e.event === 'endpoint') {
            const named = new URL(e.data.trim(), server.url);
            if (named.origin !== new URL(server.url).origin) throw new Error('The MCP server named a message endpoint on another host.');
            client.endpoint = named.href;
            found();
            continue;
          }
          let msg;
          try { msg = JSON.parse(e.data); } catch { continue; }
          if (msg.method && msg.id != null) {
            answerServer(msg, (reply) => { fetch(client.endpoint, { ...via(server), method: 'POST', headers: { 'Content-Type': 'application/json', ...parseHeaders(headersOf(server)) }, body: JSON.stringify(reply) }).catch(() => {}); });
          } else if (msg.method === 'notifications/tools/list_changed') scheduleRefresh(server.id, userId);
          else if (msg.id != null && client.pending.has(msg.id)) {
            const p = client.pending.get(msg.id);
            client.pending.delete(msg.id);
            clearTimeout(p.timer);
            if (msg.error) p.reject(Object.assign(new Error(msg.error.message || 'MCP error'), { rpc: true }));
            else p.resolve(msg.result);
          }
        }
      }
      const closed = new Error('The MCP event stream closed.');
      fail(closed);
      lost(closed);
    } catch (e) {
      const err = e?.name === 'AbortError' ? new Error('The MCP connection was closed.') : e;
      fail(err);
      lost(err);
      ctl.abort();
    }
  })();
  await Promise.race([endpoint, new Promise((_, reject) => { ctl.signal.addEventListener('abort', () => reject(new Error('MCP server opened an event stream but never named its message endpoint.')), { once: true }); })]);
  clearTimeout(timer);
  return client;
}

function sseRequest(server, client, method, params, timeoutMs) {
  return new Promise((resolve, reject) => {
    if (client.closed) { reject(new Error('The MCP connection was closed.')); return; }
    const id = ++client.seq;
    const timer = setTimeout(() => { client.pending.delete(id); reject(new Error(`MCP request timed out after ${Math.round(timeoutMs / 1000)}s.`)); }, timeoutMs);
    client.pending.set(id, { resolve, reject, timer });
    fetch(client.endpoint, { ...via(server),
      method: 'POST', headers: { 'Content-Type': 'application/json', ...parseHeaders(headersOf(server)) },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params: params || {} })
    }).then(async (res) => {
      if (!res.ok) {
        const p = client.pending.get(id);
        if (p) { client.pending.delete(id); clearTimeout(p.timer); p.reject(httpFailure(res.status, isMember(server) ? '' : await res.text().catch(() => ''))); }
      }
    }).catch((e) => {
      const p = client.pending.get(id);
      if (p) { client.pending.delete(id); clearTimeout(p.timer); p.reject(e); }
    });
  });
}

async function sseEnsureReady(server, userId) {
  const cur = sseClients.get(server.id);
  if (cur && !cur.client?.closed) return cur.ready;
  const entry = { client: null, ready: null };
  entry.ready = (async () => {
    const client = await sseOpen(server, userId);
    entry.client = client;
    const result = await sseRequest(server, client, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: CLIENT_INFO }, INIT_TIMEOUT);
    serverCaps.set(server.id, result?.capabilities || {});
    fetch(client.endpoint, { ...via(server), method: 'POST', headers: { 'Content-Type': 'application/json', ...parseHeaders(headersOf(server)) }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) }).catch(() => {});
    return client;
  })();
  sseClients.set(server.id, entry);
  entry.ready.catch(() => {
    try { entry.client?.ctl.abort(); } catch {}
    if (sseClients.get(server.id) === entry) sseClients.delete(server.id);
  });
  return entry.ready;
}

function legacyUrl(url) {
  try { return /\/sse\/?$/.test(new URL(url).pathname); } catch { return false; }
}

export function guessUrls(url) {
  try {
    const u = new URL(url);
    if (u.pathname !== '/' && u.pathname !== '') return [];
    return ['/mcp', '/sse'].map(p => new URL(p, u).href);
  } catch { return []; }
}

export async function rpc(server, method, params, timeoutMs = CALL_TIMEOUT, userId = null) {
  if (server.transport === 'stdio') {
    const client = await stdioEnsureReady(server);
    return stdioRequest(client, method, params, timeoutMs);
  }
  if (server.http_mode === 'sse' || legacyUrl(server.url)) {
    const client = await sseEnsureReady(server, userId);
    return sseRequest(server, client, method, params, timeoutMs);
  }
  const attempt = async () => {
    const session = await httpEnsureSession(server);
    return (await httpRequest(server, method, params, session, timeoutMs)).result;
  };
  try { return await attempt(); }
  catch (e) {
    if (e?.rpc) throw e;
    const expired = e?.status === 404 && httpSessions.get(server.id)?.sessionId;
    const fresh = !httpSessions.get(server.id);
    httpSessions.delete(server.id);
    if (fresh && (e?.status === 404 || e?.status === 405 || e?.status === 400)) {
      try {
        const client = await sseEnsureReady(server, userId);
        patchServer(server.id, { http_mode: 'sse' }, userId);
        return await sseRequest(server, client, method, params, timeoutMs);
      } catch { throw e; }
    }
    if (!expired) throw e;
  }
  try { return await attempt(); }
  catch (e) {
    httpSessions.delete(server.id);
    throw e;
  }
}

export function shutdownTransports() {
  for (const t of listTimers.values()) clearTimeout(t);
  listTimers.clear();
  for (const id of new Set([...stdioClients.keys(), ...sseClients.keys()])) disconnect(id, true);
  httpSessions.clear();
}