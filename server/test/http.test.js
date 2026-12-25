
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { presetById } from '../lib/shared/presets.js';
import { unzipBuffer } from '../sandbox/zip.js';

const SERVER_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DB_NAME = 'oqhttptest';
const DB_DIR = path.join(SERVER_ROOT, 'data', 'databases', DB_NAME);
const EMAIL = 'integration@test.local';
const PASSWORD = 'integration-password';
const START_TIMEOUT_MS = 30000;
const SETUP_TOKEN = 'integration-setup-token';

let child = null;
let readyMs = 0;
let PORT = 0;
let ORIGIN = '';
let cookie = '';

const DEV_PROXY_ORIGIN = 'http://localhost:5173';

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function request(method, pathname, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  let payload;
  if (opts.body !== undefined) {
    payload = JSON.stringify(opts.body);
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = Buffer.byteLength(payload);
  } else if (opts.raw !== undefined) {
    payload = opts.raw;
    headers['Content-Length'] = payload.length;
  }
  if (opts.origin !== undefined) headers.Origin = opts.origin;
  if (opts.secFetchSite !== undefined) headers['Sec-Fetch-Site'] = opts.secFetchSite;
  if (opts.cookie) headers.Cookie = opts.cookie;

  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, method, path: pathname, headers }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const buffer = Buffer.concat(chunks);
        const text = buffer.toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, text, json, buffer });
      });
    });
    req.on('error', reject);
    req.setTimeout(opts.timeoutMs || 15000, () => req.destroy(new Error(`timed out: ${method} ${pathname}`)));
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

const browser = (method, pathname, opts = {}) =>
  request(method, pathname, { origin: ORIGIN, secFetchSite: 'same-origin', cookie, ...opts });

function handshake(headers, pathname = '/ws') {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}${pathname}`, { headers });
    const done = (result) => { clearTimeout(timer); try { ws.terminate(); } catch {} resolve(result); };
    const timer = setTimeout(() => done({ open: false, status: 0, error: 'timeout' }), 8000);
    ws.on('open', () => done({ open: true, status: 101 }));
    ws.on('unexpected-response', (_req, res) => done({ open: false, status: res.statusCode }));
    ws.on('error', (e) => done({ open: false, status: 0, error: e.message }));
  });
}

const SESSION_FRAMES = new Set(['hello', 'presence', 'waiting']);

function exchange(headers, send, { frames = 1, timeoutMs = 8000 } = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers });
    const got = [];
    const finish = (fn, arg) => { clearTimeout(timer); try { ws.terminate(); } catch {} fn(arg); };
    const timer = setTimeout(() => finish(resolve, got), timeoutMs);
    ws.on('open', () => ws.send(JSON.stringify(send)));
    ws.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      if (SESSION_FRAMES.has(m?.type)) return;
      got.push(m);
      if (got.length >= frames) finish(resolve, got);
    });
    ws.on('error', (e) => finish(reject, e));
    ws.on('unexpected-response', (_q, res) => finish(reject, new Error('handshake ' + res.statusCode)));
  });
}

function startServer() {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, ['index.js'], {
      cwd: SERVER_ROOT,
      env: { ...process.env, OPEN_QUILL_DB: DB_NAME, PORT: String(PORT), HOST: '127.0.0.1', OPEN_QUILL_SETUP_TOKEN: SETUP_TOKEN, CODE_COMMANDS: 'trusted' },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let log = '';
    const timer = setTimeout(() => {
      try { proc.kill(); } catch {}
      reject(new Error(`server did not start within ${START_TIMEOUT_MS}ms:\n${log}`));
    }, START_TIMEOUT_MS);
    const watch = (buf) => {
      log += buf.toString();
      if (log.includes('running on')) { clearTimeout(timer); resolve(proc); }
    };
    proc.stdout.on('data', watch);
    proc.stderr.on('data', watch);
    proc.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited (${code}):\n${log}`)); });
  });
}

function removeDb() {
  fs.rmSync(DB_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}

async function waitForReady() {
  const started = Date.now();
  const deadline = started + START_TIMEOUT_MS;
  for (;;) {
    try {
      const res = await request('GET', '/api/auth/context', { timeoutMs: 2000 });
      if (res.status === 200) return Date.now() - started;
    } catch {}
    if (Date.now() >= deadline) throw new Error(`server listened but never answered within ${START_TIMEOUT_MS}ms`);
    await new Promise(r => { setTimeout(r, 50); });
  }
}

before(async () => {
  removeDb();
  PORT = await freePort();
  ORIGIN = `http://127.0.0.1:${PORT}`;
  child = await startServer();
  readyMs = await waitForReady();

  const blind = await request('POST', '/api/auth/register', {
    origin: ORIGIN, secFetchSite: 'same-origin', body: { email: EMAIL, password: PASSWORD }
  });
  assert.equal(blind.status, 403, 'the first account needs the setup token');
  assert.equal(blind.json.setup, true);
  const res = await request('POST', '/api/auth/register', {
    origin: ORIGIN, secFetchSite: 'same-origin', body: { email: EMAIL, password: PASSWORD, setupToken: SETUP_TOKEN }
  });
  assert.equal(res.status, 200, `registration failed: ${res.text}`);
  cookie = String(res.headers['set-cookie']?.[0] || '').split(';')[0];
  assert.match(cookie, /^token=\S+/, 'registration must return a session cookie');
  assert.equal((await browser('GET', '/api/admin/auth/signup')).json.policy, 'approval', 'a new server lets nobody in unseen');
  await browser('PUT', '/api/admin/auth/signup', { body: { policy: 'open', perHour: 0 } });
});

after(async () => {
  if (child && child.exitCode === null) {
    const gone = new Promise(r => { child.once('exit', r); });
    try { child.kill(); } catch {}
    await Promise.race([gone, new Promise(r => { setTimeout(r, 5000); })]);
  }
  removeDb();
});

test('the server answers as soon as it is listening', () => {
  assert.ok(readyMs < 10000, `server took ${readyMs}ms to answer its first request; startup must not block the event loop`);
});

test('the app answers and serves its policy header', async () => {
  const root = await request('GET', '/');
  assert.equal(root.status, 200);
  const csp = root.headers['content-security-policy'];
  assert.ok(csp, 'app HTML carries the local-only policy');
  assert.match(csp, /(^|; )default-src 'self'(;|$)/);
  assert.match(csp, /(^|; )connect-src [^;]*'self'/);
  assert.equal(root.headers['x-content-type-options'], 'nosniff');
  assert.equal(root.headers['referrer-policy'], 'same-origin');

  const ctx = await request('GET', '/api/auth/context');
  assert.equal(ctx.status, 200);
  assert.equal(ctx.headers['content-security-policy'], undefined, 'the policy is for documents, not the JSON API');
  assert.equal(ctx.headers['cache-control'], 'no-store', 'authenticated JSON must not be cached');
  assert.equal(ctx.json.firstRun, false);
  assert.deepEqual(Object.keys(ctx.json).sort(), ['appFont', 'appIcon', 'appName', 'firstRun', 'ldap', 'providers', 'signup', 'uiPreset']);
});

test('a browser on this origin can complete the whole sign-in loop', async () => {
  assert.equal((await request('GET', '/api/me')).status, 401, 'no cookie, no session');
  assert.equal((await browser('GET', '/api/me')).status, 200);

  const wrong = await browser('POST', '/api/auth/login', { body: { email: EMAIL, password: 'not-it' } });
  assert.equal(wrong.status, 401);
  assert.match(wrong.json.error, /Incorrect email or password/, 'must not say which half was wrong');

  const login = await browser('POST', '/api/auth/login', { body: { email: EMAIL, password: PASSWORD } });
  assert.equal(login.status, 200);
  const fresh = String(login.headers['set-cookie']?.[0] || '').split(';')[0];

  assert.equal((await browser('POST', '/api/auth/logout', { cookie: fresh })).status, 200);
  assert.equal((await browser('GET', '/api/me', { cookie: fresh })).status, 401, 'the revoked session is gone');
  assert.equal((await browser('GET', '/api/me')).status, 200, 'other sessions survive');
});

test('signing in never creates an account', async () => {
  const res = await browser('POST', '/api/auth/login', { body: { email: 'ghost@test.local', password: PASSWORD } });
  assert.equal(res.status, 401);
  const dup = await browser('POST', '/api/auth/register', { body: { email: EMAIL, password: PASSWORD } });
  assert.equal(dup.status, 409, 'registering an existing email is a conflict, not a second account');
});

test('writes behind a dev proxy are allowed', async () => {
  const viaProxy = await request('POST', '/api/chats', {
    origin: DEV_PROXY_ORIGIN, secFetchSite: 'same-origin', cookie, body: {}
  });
  assert.equal(viaProxy.status, 200, 'Sec-Fetch-Site is what makes this work');

  const oldBrowser = await request('POST', '/api/chats', { origin: DEV_PROXY_ORIGIN, headers: { Host: 'localhost:5173' }, cookie, body: {} });
  assert.equal(oldBrowser.status, 200, 'the proxy keeps the Host for a browser without Sec-Fetch-Site');
});

test('writes from another site are refused', async () => {
  const shapes = [
    { label: 'declared cross-site', origin: 'https://evil.example', secFetchSite: 'cross-site' },
    { label: 'a sibling subdomain', origin: 'https://wiki.quill.example', secFetchSite: 'same-site' },
    { label: 'another local port', origin: 'http://localhost:8000' },
    { label: 'origin only', origin: 'https://evil.example' },
    { label: 'sandboxed iframe', origin: 'null' },
    { label: 'lookalike host', origin: `http://127.0.0.1.evil.example` }
  ];
  for (const { label, ...headers } of shapes) {
    for (const method of ['POST', 'PATCH', 'DELETE']) {
      const res = await request(method, '/api/me', { ...headers, cookie, body: { displayName: 'pwned' } });
      assert.equal(res.status, 403, `${method} ${label} must be refused`);
    }
  }
  assert.notEqual((await browser('GET', '/api/me')).json.user.displayName, 'pwned');

  assert.equal((await request('GET', '/api/me', { origin: 'https://evil.example', cookie })).status, 200);
  assert.equal((await request('GET', '/api/auth/context')).status, 200);
});

test('the websocket refuses connections it should', async () => {
  assert.equal((await handshake({ Cookie: cookie, Origin: ORIGIN })).open, true, 'the real UI connects');
  assert.equal((await handshake({ Cookie: cookie, Origin: DEV_PROXY_ORIGIN, 'Sec-Fetch-Site': 'same-origin' })).open, true, 'behind a dev proxy');
  assert.equal((await handshake({ Cookie: cookie, Origin: DEV_PROXY_ORIGIN, Host: 'localhost:5173' })).open, true, 'dev proxy, no Sec-Fetch-Site');

  assert.equal((await handshake({ Cookie: cookie, Origin: 'https://wiki.quill.example', 'Sec-Fetch-Site': 'same-site' })).status, 403, 'a sibling subdomain');
  assert.equal((await handshake({ Cookie: cookie, Origin: 'http://localhost:8000' })).status, 403, 'another local port');
  assert.equal((await handshake({ Cookie: cookie, Origin: 'https://evil.example' })).status, 403);
  assert.equal((await handshake({ Cookie: cookie, Origin: 'null' })).status, 403);
  assert.equal((await handshake({ Origin: ORIGIN })).status, 401, 'no session');
  assert.equal((await handshake({ Cookie: cookie, Origin: ORIGIN }, '/notws')).status, 400, 'only /ws is a socket');
});

test('a message sent on the socket is answered', async () => {
  const frames = await exchange({ Cookie: cookie, Origin: ORIGIN }, { type: 'chat', chatId: 'no-such-chat', modelId: 'no-such-model', content: 'hello' });
  assert.ok(frames.length, 'the server answered');
  assert.equal(frames[0].type, 'error');
  assert.match(frames[0].error, /Invalid chat or model/);
});

test('health answers without a session, names every check and gives no detail', async () => {
  for (const route of ['/health', '/api/health']) {
    const r = await request('GET', route);
    assert.equal(r.status, 200);
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.equal(r.json.status, 'ok');
    assert.deepEqual(Object.keys(r.json.checks).sort(), ['api', 'database', 'interface', 'storage', 'websocket']);
    for (const state of Object.values(r.json.checks)) assert.ok(['ok', 'skipped'].includes(state), route + ' reports a bare status');
  }
  assert.equal((await request('GET', '/api/admin/health')).status, 401, 'the detailed report needs a session');
  const detail = await browser('GET', '/api/admin/health');
  assert.equal(detail.status, 200);
  assert.equal(detail.json.checks.database.status, 'ok');
  assert.ok(detail.json.version && detail.json.uptimeMs >= 0);
  assert.ok(Array.isArray(detail.json.providers) && Array.isArray(detail.json.mcp));
  assert.ok(detail.json.eventLoop.utilization >= 0 && detail.json.eventLoop.utilization <= 1);
});

test('a malformed request body is answered as the caller\'s mistake, not a server fault', async () => {
  const bad = await browser('POST', '/api/chats', { raw: '{"title": ', headers: { 'Content-Type': 'application/json' } });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error, 'The request body is not valid JSON.');
  assert.equal((await request('GET', '/api/auth/context')).status, 200, 'and the server carries on');
});

test('every refusal on the socket names its chat and ends the turn', async () => {
  const headers = { Cookie: cookie, Origin: ORIGIN };
  const incognito = await exchange(headers, { type: 'incognito', modelId: 'no-such-model', messages: [] }, { frames: 2 });
  assert.deepEqual(incognito.map(f => [f.type, f.chatId]), [['error', 'incognito'], ['done', 'incognito']]);
  const chat = await exchange(headers, { type: 'chat', chatId: 'no-such-chat', modelId: 'no-such-model', content: 'hello' }, { frames: 2 });
  assert.deepEqual(chat.map(f => [f.type, f.chatId]), [['error', 'no-such-chat'], ['done', 'no-such-chat']]);
});

test('malformed frames do not take the socket down', async () => {
  const junk = ['not json', '123', 'null', '[]', JSON.stringify({ type: 'stop', chatId: { evil: true } }), JSON.stringify({ noType: 1 })];
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { Cookie: cookie, Origin: ORIGIN } });
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  for (const j of junk) ws.send(j);
  const reply = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 6000);
    ws.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw); } catch { m = null; }
      if (SESSION_FRAMES.has(m?.type)) return;
      clearTimeout(timer);
      resolve(m);
    });
    ws.send(JSON.stringify({ type: 'chat', chatId: 'no-such-chat', modelId: 'x' }));
  });
  try { ws.terminate(); } catch {}
  assert.equal(reply?.type, 'error', 'the handler survived the junk');
  assert.equal((await request('GET', '/api/auth/context')).status, 200, 'and so did the server');
});

test('profile input is validated rather than stored as sent', async () => {
  const tooBig = await browser('PATCH', '/api/me', { body: { prefs: { blob: 'x'.repeat(300000) } } });
  assert.equal(tooBig.status, 413);

  const wrongShape = await browser('PATCH', '/api/me', { body: { prefs: [1, 2] } });
  assert.equal(wrongShape.status, 400);

  const coerced = await browser('PATCH', '/api/me', { body: { displayName: { nested: 'object' } } });
  assert.equal(coerced.status, 200);
  assert.equal(typeof coerced.json.user.displayName, 'string', 'never stored as the object it arrived as');

  const ok = await browser('PATCH', '/api/me', { body: { displayName: 'Integration', prefs: { theme: 'dark' } } });
  assert.equal(ok.json.user.displayName, 'Integration');
  assert.deepEqual(ok.json.user.prefs, { theme: 'dark' });
});

test('an assistant message is edited in place; a user message is refused', async () => {
  const imported = await browser('POST', '/api/chats/import', {
    body: { title: 'edit target', messages: [{ role: 'user', content: 'the question' }, { role: 'assistant', content: 'the first answer' }] }
  });
  assert.equal(imported.status, 200);
  assert.equal(imported.json.imported, 1);

  const list = await browser('GET', '/api/chats');
  const chats = Array.isArray(list.json) ? list.json : list.json.chats;
  const target = chats.find(c => c.title === 'edit target');
  assert.ok(target, 'imported chat should be listed');

  const before = await browser('GET', `/api/chats/${target.id}`);
  const user = before.json.messages.find(m => m.role === 'user');
  const assistant = before.json.messages.find(m => m.role === 'assistant');
  assert.ok(user && assistant);

  const ok = await browser('PATCH', `/api/chats/${target.id}/messages/${assistant.id}`, { body: { content: 'a corrected answer' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.content, 'a corrected answer');

  const after = await browser('GET', `/api/chats/${target.id}`);
  assert.equal(after.json.messages.find(m => m.id === assistant.id).content, 'a corrected answer');
  assert.equal(after.json.messages.length, before.json.messages.length, 'editing must not branch');

  const refused = await browser('PATCH', `/api/chats/${target.id}/messages/${user.id}`, { body: { content: 'rewritten' } });
  assert.equal(refused.status, 400, 'a user edit has to go through the ws edit frame so the turn reruns');
  const stillThere = await browser('GET', `/api/chats/${target.id}`);
  assert.equal(stillThere.json.messages.find(m => m.id === user.id).content, 'the question');

  for (const bad of [{ content: '' }, { content: '   ' }, { content: 42 }, { content: null }]) {
    const r = await browser('PATCH', `/api/chats/${target.id}/messages/${assistant.id}`, { body: bad });
    assert.equal(r.status, 400, JSON.stringify(bad));
  }
  const unchanged = await browser('GET', `/api/chats/${target.id}`);
  assert.equal(unchanged.json.messages.find(m => m.id === assistant.id).content, 'a corrected answer');

  const missing = await browser('PATCH', `/api/chats/${target.id}/messages/nope`, { body: { content: 'x' } });
  assert.equal(missing.status, 404);
});

const importFile = (body) => {
  const boundary = 'oqimport';
  const raw = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="import.json"\r\nContent-Type: application/json\r\n\r\n`),
    Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)),
    Buffer.from(`\r\n--${boundary}--\r\n`)
  ]);
  return browser('POST', '/api/chats/import', { raw, headers: { 'Content-Type': 'multipart/form-data; boundary=' + boundary } });
};

const chatNamed = async (title) => (await browser('GET', '/api/chats')).json.find(c => c.title === title);

test('an import keeps every chat with its dates, and importing it again adds nothing', async () => {
  const at = Date.parse('2024-05-01T12:00:00Z');
  const chats = Array.from({ length: 620 }, (_, i) => ({
    key: 'chatgpt:bulk-' + i, title: 'bulk ' + i, tags: ['ChatGPT'], updated_at: at + i,
    messages: [{ id: '1', parent_id: null, role: 'user', content: 'question ' + i, created_at: at }]
  }));
  const first = await importFile({ chats });
  assert.deepEqual([first.status, first.json.imported, first.json.skipped], [200, 620, 0]);
  const last = await chatNamed('bulk 619');
  assert.deepEqual([last.updated_at, last.tags], [at + 619, ['ChatGPT']]);
  assert.ok((await browser('GET', '/api/chats/import')).json.keys.includes('chatgpt:bulk-0'));

  const again = await importFile({ chats });
  assert.deepEqual([again.json.imported, again.json.skipped], [0, 620]);

  assert.equal((await importFile('{ not json')).status, 400);
  assert.equal((await importFile({ chats: [] })).status, 400);
  const hostile = await importFile({ chats: [null, 5, { messages: 'x' }, { messages: [null, { role: 'system', content: 'no' }] }], folders: 'x', projects: [null] });
  assert.deepEqual([hostile.status, hostile.json.imported], [200, 0]);
});

test('imported branches, order and files survive, and files of others are left out', async () => {
  const mine = await uploadFile(browser, 'note.txt', 'text/plain', 'my note');
  const at = Date.parse('2024-06-01T12:00:00Z');
  const r = await importFile({ chats: [{
    title: 'branched import', active_leaf: 'a2', messages: [
      { id: 'q', parent_id: null, role: 'user', content: 'ask', created_at: at, attachments: [{ url: mine, name: 'note.txt' }, { url: '/uploads/someone-else.txt', name: 'theirs' }] },
      { id: 'sys', parent_id: 'q', role: 'system', content: 'dropped' },
      { id: 'a1', parent_id: 'sys', role: 'assistant', content: 'one', created_at: at - 5000, model_name: 'gpt-5', model_id: 'nope' },
      { id: 'a2', parent_id: 'q', role: 'assistant', content: 'two', created_at: Date.now() + 86400000 }
    ]
  }] });
  assert.equal(r.json.imported, 1);
  const chat = await chatNamed('branched import');
  const { messages } = (await browser('GET', '/api/chats/' + chat.id)).json;
  assert.deepEqual(messages.map(m => m.content), ['ask', 'two']);
  assert.deepEqual(messages[0].attachments.map(a => a.url), [mine]);
  assert.equal(messages[1].branchCount, 2);
  assert.equal(messages[1].created_at, at + 1, 'a date in the future falls back to just after the question');
  const { nodes } = (await browser('GET', `/api/chats/${chat.id}/tree`)).json;
  const one = nodes.find(n => n.preview === 'one');
  assert.deepEqual([one.modelName, one.created_at], ['gpt-5', at + 1]);
});

test('an export holds folders, projects, tags, branches and files, and restores after a delete', async () => {
  const folder = (await browser('POST', '/api/folders', { body: { name: 'Export folder' } })).json;
  const project = (await browser('POST', '/api/projects', { body: { name: 'Export project' } })).json;
  await browser('PATCH', '/api/projects/' + project.id, { body: { instructions: 'Be brief', notes: 'Decided' } });
  const url = await uploadFile(browser, 'kept.txt', 'text/plain', 'kept body');
  const at = Date.parse('2024-07-01T12:00:00Z');
  await importFile({ chats: [{ title: 'round trip', active_leaf: 'b', messages: [
    { id: 'q', parent_id: null, role: 'user', content: 'see file', created_at: at, attachments: [{ url, name: 'kept.txt', type: 'text/plain' }] },
    { id: 'a', parent_id: 'q', role: 'assistant', content: 'first', created_at: at + 1000 },
    { id: 'b', parent_id: 'q', role: 'assistant', content: 'second', reasoning: 'thought', created_at: at + 2000 }
  ] }] });
  const chat = await chatNamed('round trip');
  await browser('PATCH', '/api/chats/' + chat.id, { body: { folderId: folder.id, projectId: project.id, tags: ['keep'], starred: true } });

  const res = await browser('GET', '/api/chats/export-all');
  assert.equal(res.headers['content-type'], 'application/zip');
  const entries = new Map(unzipBuffer(res.buffer).map(e => [e.name, e.data]));
  const bundle = JSON.parse(entries.get('chats.json'));
  const saved = bundle.chats.find(c => c.title === 'round trip');
  assert.deepEqual([saved.folder, saved.project, saved.tags, saved.starred, saved.messages.length], ['Export folder', 'Export project', ['keep'], true, 3]);
  const { file } = saved.messages[0].attachments[0];
  assert.equal(entries.get('files/' + file).toString(), 'kept body');
  assert.ok(bundle.chats.length > 500, 'nothing is cut off');

  assert.equal((await importFile({ chats: [saved] })).json.skipped, 1, 'a chat that is still here is not doubled');
  await browser('DELETE', '/api/chats/' + chat.id);
  await browser('DELETE', '/api/folders/' + folder.id);
  await browser('DELETE', '/api/projects/' + project.id);
  const restored = await importFile({ folders: bundle.folders, projects: bundle.projects, chats: [saved], profile: bundle.profile });
  assert.equal(restored.json.imported, 1);
  const back = await chatNamed('round trip');
  const newFolder = (await browser('GET', '/api/folders')).json.find(f => f.name === 'Export folder');
  const newProject = (await browser('GET', '/api/projects')).json.find(p => p.name === 'Export project');
  assert.deepEqual([back.folderId, back.projectId, back.starred, back.updated_at], [newFolder.id, newProject.id, true, chat.updated_at]);
  assert.deepEqual([newProject.instructions, newProject.notes], ['Be brief', 'Decided']);
  const { messages } = (await browser('GET', '/api/chats/' + back.id)).json;
  assert.deepEqual(messages.map(m => [m.content, m.reasoning, m.created_at]), [['see file', '', at], ['second', 'thought', at + 2000]]);
});

test('search and exports show the text of a reply, never its stored tool data', async () => {
  const record = Buffer.from(JSON.stringify({ call: { tool: 'bash', cmd: 'zzsecretcommand' }, result: { ok: true } })).toString('base64');
  await importFile({ chats: [{ title: 'tool chat', messages: [
    { role: 'user', content: 'run it' },
    { role: 'assistant', content: `Before\n\n[[OQR:${record}]]\n\nafter zzvisible [[OQT:0]]` }
  ] }] });
  const find = async (q) => (await browser('GET', '/api/search?q=' + encodeURIComponent(q))).json.results;
  assert.deepEqual((await find(record.slice(10, 24))).map(r => r.title), []);
  assert.deepEqual(await find('[[OQR'), []);
  const [hit] = await find('zzvisible');
  assert.equal(hit.title, 'tool chat');
  assert.doesNotMatch(hit.snippet, /OQR|OQT/);
  const md = await browser('GET', `/api/chats/${hit.id}/export?format=md`);
  assert.match(md.text, /Before\n\nafter zzvisible/);
  assert.doesNotMatch(md.text, /\[\[OQ/);
  const json = await browser('GET', `/api/chats/${hit.id}/export?format=json`);
  assert.match(json.text, /\[\[OQR/, 'the JSON export keeps the steps so it can be imported again');
  assert.equal((await browser('GET', `/api/chats/${hit.id}/export?format=pdf`)).status, 200);
});

test('a write with no body is a clean no-op, not a 500', async () => {
  const chat = await browser('POST', '/api/chats', { body: {} });
  assert.equal(chat.status, 200);

  const bodyless = [
    ['PATCH', '/api/me'],
    ['PUT', '/api/me/styles'],
    ['PATCH', `/api/chats/${chat.json.id}`],
    ['POST', `/api/chats/${chat.json.id}/branch`],
    ['DELETE', `/api/chats/${chat.json.id}/pins`],
    ['PATCH', '/api/admin/settings'],
    ['PATCH', '/api/admin/app-config']
  ];
  for (const [method, url] of bodyless) {
    const res = await request(method, url, { origin: ORIGIN, secFetchSite: 'same-origin', cookie });
    assert.ok(res.status < 500, `${method} ${url} answered ${res.status}: ${res.text.slice(0, 200)}`);
  }

  assert.ok((await browser('PATCH', '/api/me', { body: {} })).status < 500);
  assert.equal((await browser('GET', '/api/me')).json.user.displayName, 'Integration');
});

test('admin settings and branding survive hostile input rather than 500', async () => {
  const hostile = await browser('PATCH', '/api/admin/settings', {
    body: {
      apiBaseUrl: { nested: 'object' },
      apiKey: 'k'.repeat(5000),
      webSearchCount: 9999,
      sessionTtlDays: 'not a number',
      voiceSttEngine: 'nonsense',
      modelQueue: 'truthy',
      notARealSetting: 'ignored'
    }
  });
  assert.equal(hostile.status, 200);

  const back = await browser('GET', '/api/admin/settings');
  assert.equal(back.status, 200);
  assert.equal(typeof back.json.apiBaseUrl, 'string', 'never stored as the object it arrived as');
  assert.equal(back.json.apiKey, '', 'a secret never leaves the server');
  assert.equal(back.json.apiKeySaved, true);
  assert.equal(back.json.apiKeyHint, '…kkkk');
  assert.equal(back.json.webSearchCount, 20, 'clamped, not stored raw');
  assert.equal(back.json.sessionTtlDays, 30, 'unparseable falls back to the default');
  assert.equal(back.json.voiceSttEngine, 'browser', 'an unknown enum value is refused');
  assert.equal(back.json.modelQueue, true);

  const branding = await browser('PATCH', '/api/admin/app-config', { body: { appName: 12345, disclaimer: { x: 1 } } });
  assert.equal(branding.status, 200, 'a non-string name must not throw on .trim()');
  const cfg = await browser('GET', '/api/app-config');
  assert.equal(typeof cfg.json.appName, 'string');

  await browser('PATCH', '/api/admin/settings', { body: { apiKey: '', apiBaseUrl: 'http://localhost:8080' } });
  await browser('PATCH', '/api/admin/app-config', { body: { appName: 'open-quill' } });

  assert.equal(cfg.json.seasonalEffects, true, 'seasonal effects are on until an admin turns them off');
  assert.deepEqual(cfg.json.seasonalHidden, []);
  await browser('PATCH', '/api/admin/app-config', { body: { seasonalEffects: false, seasonalHidden: ['halloween', 'halloween', '<b>', 7, null] } });
  const seasons = await browser('GET', '/api/app-config');
  assert.equal(seasons.json.seasonalEffects, false);
  assert.deepEqual(seasons.json.seasonalHidden, ['halloween']);
  await browser('PATCH', '/api/admin/app-config', { body: { seasonalEffects: true, seasonalHidden: 'nonsense' } });
  assert.deepEqual((await browser('GET', '/api/app-config')).json.seasonalHidden, []);
});

const uploadFile = async (call, name, type, body, route = '/api/upload') => {
  const boundary = 'oqfile' + Date.now() + Math.random().toString(36).slice(2);
  const field = route === '/api/upload' ? 'files' : 'file';
  const raw = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`, 'utf8'),
    Buffer.from(body), Buffer.from(`\r\n--${boundary}--\r\n`)
  ]);
  const res = await call('POST', route, { raw, headers: { 'Content-Type': 'multipart/form-data; boundary=' + boundary } });
  assert.equal(res.status, 200, res.text);
  return route === '/api/upload' ? res.json.files[0].url : res.json.url;
};

test('uploads are served defensively and misses are honest', async () => {
  const missing = await request('GET', '/uploads/does-not-exist.html', { cookie });
  assert.equal(missing.status, 404, 'a missing upload is not the app HTML with a 200');
  assert.match(missing.headers['content-type'] || '', /json/);

  const page = await request('GET', await uploadFile(browser, 'probe.html', 'text/html', '<script>alert(1)</script>'), { cookie });
  assert.equal(page.status, 200);
  assert.equal(page.headers['content-disposition'], 'attachment', 'html downloads, it does not become a live document');
  assert.match(page.headers['content-security-policy'] || '', /default-src 'none'/);
  assert.match(page.headers['content-security-policy'] || '', /sandbox/);
  assert.equal(page.headers['x-content-type-options'], 'nosniff');

  const img = await request('GET', await uploadFile(browser, 'probe.png', 'image/png', 'not really a png'), { cookie });
  assert.equal(img.status, 200);
  assert.equal(img.headers['content-disposition'], undefined, 'images still render in place');

  fs.writeFileSync(path.join(SERVER_ROOT, 'data', 'databases', DB_NAME, 'uploads', 'dropped.png'), 'put there by hand');
  assert.equal((await request('GET', '/uploads/dropped.png', { cookie })).status, 404, 'a file the app never took in is not served');
});

test('uploads need a session, except the icon the sign-in screen shows', async () => {
  const attachment = await uploadFile(browser, 'attachment.png', 'image/png', 'someone else’s file');
  const brand = await uploadFile(browser, 'brand.png', 'image/png', 'the app icon', '/api/admin/upload');

  const anon = await request('GET', attachment);
  assert.equal(anon.status, 404);
  assert.equal((await request('GET', attachment, { cookie })).status, 200, 'its owner still sees it');

  assert.equal((await request('GET', brand)).status, 404, 'not public until it is the icon');
  const set = await browser('PATCH', '/api/admin/app-config', { body: { appIcon: brand } });
  assert.equal(set.status, 200);
  assert.equal((await request('GET', brand)).status, 404, 'a staged icon is still private');
  assert.equal((await browser('POST', '/api/admin/changes/publish', { body: {} })).status, 200);
  assert.equal((await request('GET', brand)).status, 200, 'now the login screen can load it');
  assert.equal((await request('GET', attachment)).status, 404, 'and only that one file');

  await browser('PATCH', '/api/admin/app-config', { body: { appIcon: '' } });
  await browser('POST', '/api/admin/changes/publish', { body: {} });
  assert.equal((await request('GET', brand)).status, 404, 'unset the icon and it is private again');
});

test('a chat upload keeps its UTF-8 name and any format previews as the text the model reads', async () => {
  const boundary = 'oqattach' + Date.now();
  const part = (name, type, body) => Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`, 'utf8'),
    body, Buffer.from('\r\n')
  ]);
  const raw = Buffer.concat([
    part('résumé 履歴.rtf', 'application/rtf', Buffer.from('{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}Hello\\par World}')),
    part('Main.hx', 'application/octet-stream', Buffer.from('class Main { static function main() {} }\n')),
    part('notes.txt', 'text/plain', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('wide text', 'utf16le')])),
    Buffer.from(`--${boundary}--\r\n`)
  ]);
  const up = await browser('POST', '/api/upload', { raw, headers: { 'Content-Type': 'multipart/form-data; boundary=' + boundary } });
  assert.equal(up.status, 200);
  const [rtf, hx, wide] = up.json.files;
  assert.equal(rtf.name, 'résumé 履歴.rtf', 'a non-ASCII file name is not mangled into latin1');
  const text = async (f) => (await browser('GET', '/api/uploads/' + f.url.split('/').pop() + '/text')).json.text;
  assert.equal(await text(rtf), 'Hello\nWorld');
  assert.equal(await text(hx), 'class Main { static function main() {} }\n');
  assert.equal(await text(wide), 'wide text');
  assert.equal((await browser('GET', '/api/uploads/missing.pdf/text')).status, 404);
});

test('reference files read any text extension, convert documents and accept dotfile names', async () => {
  const boundary = 'oqref' + Date.now();
  const part = (name, body) => Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`), Buffer.from(body), Buffer.from('\r\n')]);
  const raw = Buffer.concat([
    part('Main.hx', 'class Main {}\nfunction a() {}\n'),
    part('brief.rtf', '{\\rtf1\\ansi First\\par Second}'),
    part('.editorconfig', 'root = true\n'),
    Buffer.from(`--${boundary}--\r\n`)
  ]);
  const up = await browser('POST', '/api/admin/membank', { raw, headers: { 'Content-Type': 'multipart/form-data; boundary=' + boundary } });
  assert.equal(up.status, 200);
  assert.equal(up.json.saved, 3);
  const byName = Object.fromEntries(up.json.files.map(f => [f.name, f]));
  assert.equal(byName['Main.hx'].readable, true, 'an extension no list knows is still text');
  assert.equal(byName['Main.hx'].lines, 3);
  assert.equal(byName['brief.rtf'].readable, true);
  assert.equal(byName['brief.rtf'].lines, 2, 'RTF is counted as its converted text, not its markup');
  assert.equal(byName['.editorconfig'].readable, true);
  for (const name of Object.keys(byName)) await browser('DELETE', '/api/admin/membank/' + encodeURIComponent(name));
});

test('admin edits stage until they are published', async () => {
  await browser('PATCH', '/api/admin/settings', { body: { voiceMicEnabled: true } });
  const staged = await browser('GET', '/api/admin/settings');
  assert.equal(staged.json.voiceMicEnabled, true, 'the panel sees its own draft');

  const state = await browser('GET', '/api/admin/changes');
  const mic = state.json.changes.find(c => c.key === 'setting:voice_mic_enabled');
  assert.ok(mic, 'the staged setting is listed as a pending change');
  assert.equal(mic.after, '1');
  assert.deepEqual(mic.authors.map(a => a.id), [(await browser('GET', '/api/me')).json.user.id], 'and attributed to the admin who made it');

  await browser('PATCH', '/api/admin/app-config', { body: { appName: 'Staged Name' } });
  assert.equal((await browser('GET', '/api/app-config')).json.appName, 'Staged Name', 'an admin previews the draft');

  assert.equal((await browser('POST', '/api/admin/changes/publish', { body: {} })).status, 200);
  assert.equal((await browser('GET', '/api/admin/changes')).json.changes.length, 0, 'publishing clears the staging area');
  assert.equal((await browser('GET', '/api/app-config')).json.appName, 'Staged Name', 'and the value survives as the live one');
});

test('discarding drops every staged edit back to the published state', async () => {
  const kept = (await browser('POST', '/api/admin/models', { body: { display_name: 'Kept', internal_name: 'kept' } })).json.id;
  await browser('POST', '/api/admin/changes/publish', { body: {} });
  const before = (await browser('GET', '/api/admin/models')).json.find(m => m.id === kept);

  await browser('PATCH', '/api/admin/models', { body: { rows: [{ id: kept, description: 'edited' }] } });
  const added = (await browser('POST', '/api/admin/models', { body: { display_name: 'Added', internal_name: 'added' } })).json.id;
  await browser('PATCH', '/api/admin/app-config', { body: { appName: 'Reverted Name' } });
  assert.ok((await browser('GET', '/api/admin/changes')).json.changes.length > 0);

  assert.equal((await browser('POST', '/api/admin/changes/discard', { body: {} })).status, 200);
  const rows = (await browser('GET', '/api/admin/models')).json;
  assert.deepEqual(rows.find(m => m.id === kept), before, 'an edited row is restored exactly');
  assert.ok(!rows.some(m => m.id === added), 'a model created since publishing is gone');
  assert.notEqual((await browser('GET', '/api/app-config')).json.appName, 'Reverted Name', 'staged config is dropped');
  assert.equal((await browser('GET', '/api/admin/changes')).json.changes.length, 0, 'and nothing is left to publish');
});

test('the catalog edits, copies and removes models in batches', async () => {
  const a = (await browser('POST', '/api/admin/models', { body: { display_name: 'Batch A', internal_name: 'batch-a' } })).json.id;
  const b = (await browser('POST', '/api/admin/models', { body: { display_name: 'Batch B', internal_name: 'batch-b' } })).json.id;
  await browser('POST', '/api/admin/changes/publish', { body: {} });

  const edit = await browser('PATCH', '/api/admin/models', { body: { rows: [
    { id: a, system_prompt: 'Shared prompt', temperature: '0.4' },
    { id: b, system_prompt: 'Shared prompt', temperature: '' }
  ] } });
  assert.equal(edit.status, 200);
  const rows = (await browser('GET', '/api/admin/models')).json;
  const ra = rows.find(m => m.id === a), rb = rows.find(m => m.id === b);
  assert.equal(ra.system_prompt, 'Shared prompt');
  assert.equal(rb.system_prompt, 'Shared prompt');
  assert.equal(ra.temperature, 0.4, 'values are sanitized exactly as a single edit is');
  assert.equal(rb.temperature, null);

  const state = (await browser('GET', '/api/admin/changes')).json.models;
  assert.deepEqual([...state.changed].sort(), [a, b].sort(), 'only the edited rows are reported as unpublished');
  assert.match(state.live[a].system_prompt, /^<context>\n[\s\S]*<tools>\n<tool name="project">/, 'the published copy of each changed row comes along for diffing, with the blocks a new model starts with');
  assert.doesNotMatch(state.live[a].system_prompt, /<tool name="artifacts">/, 'artifacts start switched off');
  assert.ok(state.order.indexOf(a) < state.order.indexOf(b), 'and so does the published order');

  const missing = await browser('PATCH', '/api/admin/models', { body: { rows: [{ id: a, description: 'x' }, { id: 'nope' }] } });
  assert.equal(missing.status, 404, 'an unknown id rejects the whole batch');
  assert.notEqual((await browser('GET', '/api/admin/models')).json.find(m => m.id === a).description, 'x', 'and nothing in it was applied');
  assert.equal((await browser('PATCH', '/api/admin/models', { body: { rows: [{ id: a, is_default: true }, { id: b, is_default: true }] } })).status, 400);

  await browser('PATCH', '/api/admin/models', { body: { rows: [{ id: a, badges_off: ['text', 'nope'] }] } });
  let row = (await browser('GET', '/api/admin/models')).json.find(m => m.id === a);
  assert.deepEqual(row.badges_off, ['text'], 'unknown badge ids are dropped');
  assert.deepEqual((await browser('GET', '/api/models')).json.find(m => m.id === a).badges, ['code'], 'a switched-off badge leaves the picker');
  await browser('PATCH', '/api/admin/models', { body: { rows: [{ id: a, badges_off: null }] } });
  row = (await browser('GET', '/api/admin/models')).json.find(m => m.id === a);
  assert.equal('badges_off' in row, false, 'switching every badge back on leaves no field behind, so a revert matches the published row');
  assert.deepEqual((await browser('GET', '/api/models')).json.find(m => m.id === a).badges, ['text', 'code']);

  await browser('PATCH', '/api/admin/models', { body: { rows: [{ id: a, docs_notice: 'Heads up', docs_notice_url: 'javascript:alert(1)' }] } });
  assert.equal((await browser('GET', '/api/admin/models')).json.find(m => m.id === a).docs_notice_url, '', 'a script address never reaches the docs page');
  await browser('PATCH', '/api/admin/models', { body: { rows: [{ id: a, docs_notice_url: 'https://example.com/x' }] } });
  assert.equal((await browser('GET', '/api/admin/models')).json.find(m => m.id === a).docs_notice_url, 'https://example.com/x');

  await browser('PATCH', '/api/admin/settings', { body: { webSearchEnabled: true } });
  await browser('POST', '/api/admin/changes/publish', { body: {} });
  assert.deepEqual((await browser('GET', '/api/models')).json.find(m => m.id === a).badges, ['text', 'web', 'code'], 'switching web search on for the workspace refreshes the cached badges');
  await browser('PATCH', '/api/admin/settings', { body: { webSearchEnabled: false } });
  await browser('POST', '/api/admin/changes/publish', { body: {} });
  assert.deepEqual((await browser('GET', '/api/models')).json.find(m => m.id === a).badges, ['text', 'code']);

  const promptOf = async (id) => (await browser('GET', '/api/admin/models')).json.find(m => m.id === id).system_prompt;
  await browser('PATCH', '/api/admin/models', { body: { rows: [{ id: b, calculator_allowed: true }] } });
  assert.match(await promptOf(b), /^Shared prompt\n\n<tools>\n<tool name="calculator">\n/, 'turning a tool on writes its block into the system prompt');
  await browser('PATCH', '/api/admin/settings', { body: { chatSearchEnabled: true } });
  await browser('PATCH', '/api/admin/models', { body: { rows: [{ id: b, chat_search_allowed: true }] } });
  assert.match(await promptOf(b), /<tool name="chat_search">[\s\S]*<tool name="calculator">/, 'blocks keep a stable order');
  await browser('PATCH', '/api/admin/settings', { body: { chatSearchEnabled: false } });
  assert.doesNotMatch(await promptOf(b), /chat_search/, 'turning a workspace feature off removes its block from every model');
  await browser('PATCH', '/api/admin/models', { body: { rows: [{ id: b, calculator_allowed: false }] } });
  assert.equal(await promptOf(b), 'Shared prompt', 'and turning the last tool off leaves the prompt as it was');

  const copies = (await browser('POST', '/api/admin/models/duplicate', { body: { ids: [a] } })).json.ids;
  assert.equal(copies.length, 1);
  const order = (await browser('GET', '/api/admin/models')).json.map(m => m.id);
  assert.equal(order.indexOf(copies[0]), order.indexOf(a) + 1, 'a copy lands right after its source');
  const copy = (await browser('GET', '/api/admin/models')).json.find(m => m.id === copies[0]);
  assert.equal(copy.system_prompt, 'Shared prompt', 'and carries every field');
  assert.equal(copy.temperature, 0.4);

  assert.equal((await browser('POST', '/api/admin/models/remove', { body: { ids: [a, b, copies[0]] } })).json.count, 3);
  const left = (await browser('GET', '/api/admin/models')).json.map(m => m.id);
  assert.ok(![a, b, copies[0]].some(id => left.includes(id)));
  await browser('POST', '/api/admin/changes/publish', { body: {} });
});

test('parameter counts are stored in billions and the prompt preview reads the unsaved draft', async () => {
  const id = (await browser('POST', '/api/admin/models', { body: { display_name: 'Sized', internal_name: 'sized' } })).json.id;
  await browser('PATCH', '/api/admin/models', { body: { rows: [{ id, docs_total_params: '2.4T', docs_moe: true, docs_active_params: 'A35B' }] } });
  const row = (await browser('GET', '/api/admin/models')).json.find(m => m.id === id);
  assert.equal(row.docs_total_params, 2400);
  assert.equal(row.docs_active_params, 35);
  assert.equal(row.docs_moe, 1);
  const saved = (await browser('POST', '/api/admin/models/prompt-values', { body: { id } })).json.values;
  assert.equal(saved.modelParameters, '2.4T parameters (mixture-of-experts, 35B active per token)');
  const draft = (await browser('POST', '/api/admin/models/prompt-values', { body: { id, model: { ...row, docs_moe: 0, docs_total_params: 'nope' } } })).json.values;
  assert.equal(draft.modelTotalParameters, '');
  assert.equal(draft.modelActiveParameters, '');
  assert.equal((await browser('GET', '/api/admin/models')).json.find(m => m.id === id).docs_total_params, 2400);
  assert.equal((await browser('POST', '/api/admin/models/prompt-values', { body: { id: 'nope' } })).status, 404);
  await browser('POST', '/api/admin/models/remove', { body: { ids: [id] } });
  await browser('POST', '/api/admin/changes/publish', { body: {} });
});

test('model folders persist on their own, empty or not', async () => {
  await browser('POST', '/api/admin/changes/publish', { body: {} });
  assert.deepEqual((await browser('GET', '/api/admin/models/folders')).json.folders, []);
  const put = await browser('PUT', '/api/admin/models/folders', { body: { folders: ['  Fast ', 'Archive', 'Fast', '', 7, 'x'.repeat(90)] } });
  assert.equal(put.status, 200);
  assert.deepEqual(put.json.folders, ['Archive', 'Fast', 'x'.repeat(60)], 'names are trimmed, capped, deduplicated and sorted');
  assert.deepEqual((await browser('GET', '/api/admin/models/folders')).json.folders, put.json.folders, 'and read back unchanged');
  assert.equal((await browser('GET', '/api/admin/changes')).json.changes.length, 0, 'an empty folder is not a catalog change');
  const added = await browser('POST', '/api/admin/models/folders/add', { body: { folders: ['Fast', 'Zeta'] } });
  assert.deepEqual(added.json.folders, ['Archive', 'Fast', 'x'.repeat(60), 'Zeta'], 'adding only ever unions, so it cannot bring back a folder another admin removed');
  await browser('PUT', '/api/admin/models/folders', { body: { folders: [] } });
});

test('chat folders are private, ordered, and never take a chat with them', async () => {
  const me = await joinAs('folder-owner@example.com');
  const them = await joinAs('folder-other@example.com');
  const mine = as(me);
  const theirs = as(them);

  const a = (await mine('POST', '/api/folders', { body: { name: '  Work  ' } })).json;
  const b = (await mine('POST', '/api/folders', { body: {} })).json;
  const c = (await mine('POST', '/api/folders', { body: { name: 'x'.repeat(200) } })).json;
  assert.equal(a.name, 'Work', 'names are trimmed');
  assert.equal(b.name, 'New folder', 'and default when empty');
  assert.equal(c.name.length, 80, 'and capped');
  assert.deepEqual((await mine('GET', '/api/folders')).json.map(f => f.id), [a.id, b.id, c.id]);

  assert.equal((await mine('PUT', '/api/folders/order', { body: { ids: [c.id, a.id, 'nope'] } })).status, 200);
  assert.deepEqual((await mine('GET', '/api/folders')).json.map(f => f.id), [c.id, a.id, b.id], 'listed ids first, the rest keep their place');

  assert.deepEqual((await theirs('GET', '/api/folders')).json, [], 'another member sees none');
  assert.equal((await theirs('PATCH', `/api/folders/${a.id}`, { body: { name: 'Mine now' } })).status, 404);
  await theirs('PUT', '/api/folders/order', { body: { ids: [a.id] } });
  await theirs('DELETE', `/api/folders/${a.id}`);
  assert.equal((await mine('GET', '/api/folders')).json.length, 3, 'nothing they did touched mine');

  assert.equal((await mine('PATCH', `/api/folders/${b.id}`, { body: { name: 'Play' } })).status, 200);

  const chat = (await mine('POST', '/api/chats', { body: { folderId: a.id } })).json;
  assert.equal(chat.folderId, a.id, 'a chat can start inside a folder');
  const stray = (await theirs('POST', '/api/chats', { body: { folderId: a.id } })).json;
  assert.equal(stray.folderId, null, 'but not inside a folder that is not theirs');
  const code = (await mine('POST', '/api/chats', { body: { mode: 'code', folderId: a.id } })).json;
  assert.equal(code.folderId, null, 'and a code session never joins one');

  const listed = async (who) => (await who('GET', '/api/chats')).json;
  assert.equal((await listed(mine)).find(x => x.id === chat.id).folderId, a.id);
  assert.equal((await mine('GET', '/api/folders')).json.find(f => f.id === a.id).chatCount, 1);

  await mine('PATCH', `/api/chats/${chat.id}`, { body: { folderId: b.id } });
  assert.equal((await listed(mine)).find(x => x.id === chat.id).folderId, b.id, 'a chat moves between folders');
  await theirs('PATCH', `/api/chats/${stray.id}`, { body: { folderId: b.id } });
  assert.equal((await listed(theirs)).find(x => x.id === stray.id).folderId, null, 'and cannot be moved into someone else\'s');
  await mine('PATCH', `/api/chats/${chat.id}`, { body: { folderId: '' } });
  assert.equal((await listed(mine)).find(x => x.id === chat.id).folderId, null, 'an empty id takes it out');

  await mine('PATCH', `/api/chats/${chat.id}`, { body: { folderId: b.id } });
  await mine('DELETE', `/api/folders/${b.id}`);
  const after = await listed(mine);
  assert.ok(after.some(x => x.id === chat.id), 'deleting a folder keeps its chats');
  assert.equal(after.find(x => x.id === chat.id).folderId, null);

  for (let i = 0; i < 60; i++) if ((await mine('POST', '/api/folders', { body: { name: 'n' + i } })).status !== 200) break;
  assert.equal((await mine('POST', '/api/folders', { body: {} })).status, 400, 'a member can have at most 50 folders');
  assert.equal((await mine('GET', '/api/folders')).json.length, 50);
});

test('a staged app-config edit can be taken back before it is published', async () => {
  const cfg = (await browser('GET', '/api/app-config')).json;
  const live = { appFont: cfg.appFont, appName: cfg.appName };

  await browser('PATCH', '/api/admin/app-config', { body: { appName: 'Typo Name', appFont: 'newsreader' } });
  const staged = (await browser('GET', '/api/app-config')).json;
  assert.equal(staged.appName, 'Typo Name', 'the admin previews the staged name');
  assert.equal(staged.appFont, 'newsreader', 'and the staged font');
  assert.ok((await browser('GET', '/api/admin/changes')).json.changes.some(c => c.key === 'setting:app_name'));

  await browser('PATCH', '/api/admin/app-config', { body: live });
  const back = (await browser('GET', '/api/app-config')).json;
  assert.equal(back.appName, live.appName, 'the name draft is gone, not still holding the edit');
  assert.equal(back.appFont, live.appFont, 'and so is the font draft');
});

test('the base layout follows the active theme and cannot be set on its own', async () => {
  const cfg = (await browser('GET', '/api/app-config')).json;
  const store = (await browser('GET', '/api/admin/themes')).json;
  const start = store.themes.find(t => t.id === store.activeId);
  const other = store.themes.find(t => t.basePreset !== start.basePreset);
  const layout = async () => (await browser('GET', '/api/app-config')).json;

  assert.equal(cfg.uiPreset, start.basePreset, 'the layout starts out as the active theme base');
  await browser('PATCH', '/api/admin/app-config', { body: { uiPreset: other.basePreset } });
  assert.equal((await layout()).uiPreset, start.basePreset, 'app-config no longer moves the layout');

  await browser('PATCH', '/api/admin/app-config', { body: { appFont: presetById(start.basePreset).font } });
  await browser('POST', `/api/admin/themes/${other.id}/activate`, { body: {} });
  let now = await layout();
  assert.equal(now.uiPreset, other.basePreset, 'activating a theme moves the layout to its base');
  assert.equal(now.appFont, presetById(other.basePreset).font, 'and an untouched font follows the layout');

  await browser('POST', `/api/admin/themes/${start.id}/activate`, { body: {} });
  await browser('PATCH', '/api/admin/app-config', { body: { appFont: 'newsreader' } });
  await browser('POST', `/api/admin/themes/${other.id}/activate`, { body: {} });
  now = await layout();
  assert.equal(now.uiPreset, other.basePreset);
  assert.equal(now.appFont, 'newsreader', 'a font the admin picked is kept');

  const copy = (await browser('POST', '/api/admin/themes', { body: { from: other.id } })).json.id;
  await browser('POST', `/api/admin/themes/${copy}/activate`, { body: {} });
  await browser('DELETE', `/api/admin/themes/${copy}`);
  const left = (await browser('GET', '/api/admin/themes')).json;
  const fallback = left.themes.find(t => t.id === left.activeId);
  assert.equal((await layout()).uiPreset, fallback.basePreset, 'deleting the active theme moves the layout to the theme that takes over');

  await browser('POST', `/api/admin/themes/${start.id}/activate`, { body: {} });
  await browser('PATCH', '/api/admin/app-config', { body: { appFont: cfg.appFont } });
  now = await layout();
  assert.equal(now.uiPreset, cfg.uiPreset);
  assert.equal(now.appFont, cfg.appFont);
});

test('a release can ship part of the draft, refuses a stale review and rolls back', async () => {
  await browser('POST', '/api/admin/changes/publish', { body: {} });
  const base = (await browser('GET', '/api/admin/changes')).json.version;

  await browser('PATCH', '/api/admin/app-config', { body: { appName: 'Ship Me', disclaimer: 'Hold me back' } });
  const listed = (await browser('GET', '/api/admin/changes')).json.changes.map(c => c.key).sort();
  assert.deepEqual(listed, ['setting:app_name', 'setting:disclaimer']);

  const stale = await browser('POST', '/api/admin/changes/publish', { body: { keys: ['setting:app_name'], base: base - 1 } });
  assert.equal(stale.status, 409, 'a publish reviewed against an older release is refused');

  const shipped = await browser('POST', '/api/admin/changes/publish', { body: { keys: ['setting:app_name'], note: 'Rename', base } });
  assert.equal(shipped.status, 200);
  assert.equal(shipped.json.version, base + 1);
  assert.deepEqual((await browser('GET', '/api/admin/changes')).json.changes.map(c => c.key), ['setting:disclaimer'], 'the unpicked change stays staged');

  const list = (await browser('GET', '/api/admin/releases')).json;
  assert.equal(list.version, base + 1);
  assert.equal(list.releases[0].note, 'Rename');
  assert.deepEqual(list.releases[0].changes.map(c => c.key), ['setting:app_name']);
  assert.equal('snapshot' in list.releases[0], false, 'the list never carries a snapshot');
  const detail = (await browser('GET', `/api/admin/releases/${base + 1}`)).json;
  assert.equal(detail.changes[0].after, 'Ship Me');

  const back = await browser('POST', `/api/admin/releases/${base}/restore`, { body: {} });
  assert.equal(back.status, 200);
  assert.equal(back.json.version, base + 2, 'a rollback is itself a new release');
  assert.equal((await browser('GET', '/api/admin/releases')).json.releases[0].kind, 'restore');
  const after = (await browser('GET', '/api/admin/changes')).json.changes.map(c => c.key);
  assert.deepEqual(after, ['setting:disclaimer'], 'work still in the draft survives a rollback, the rolled-back value does not reappear');

  assert.equal((await browser('POST', '/api/admin/changes/discard', { body: { keys: ['setting:disclaimer'] } })).status, 200);
  assert.equal((await browser('POST', '/api/admin/changes/publish', { body: {} })).status, 400, 'nothing left to publish');
  assert.equal((await browser('POST', '/api/admin/releases/999999/restore', { body: {} })).status, 404);
});

const joinAs = async (email) => {
  const res = await request('POST', '/api/auth/register', { origin: ORIGIN, secFetchSite: 'same-origin', body: { email, password: PASSWORD } });
  assert.equal(res.status, 200, res.text);
  const c = String(res.headers['set-cookie']?.[0] || '').split(';')[0];
  return { cookie: c, id: res.json.user.id, user: res.json.user };
};
const as = (who) => (method, url, opts = {}) => browser(method, url, { ...opts, cookie: who.cookie });

test('admins publish and manage the accounts below them, and only owners make admins', async () => {
  const adm = await joinAs('admin-role@example.com');
  const peer = await joinAs('admin-peer@example.com');
  const other = await joinAs('user-role@example.com');
  const owner = (await browser('GET', '/api/me')).json.user;

  assert.equal(other.user.role, 'user', 'an open sign-up starts as a user');
  assert.equal((await as(other)('GET', '/api/admin/users')).status, 403, 'a user cannot list accounts');
  assert.equal((await as(other)('PATCH', '/api/admin/app-config', { body: { disclaimer: 'x' } })).status, 403, 'nor stage admin edits');

  assert.equal((await browser('PATCH', `/api/admin/users/${adm.id}`, { body: { role: 'admin' } })).status, 200);
  assert.equal((await browser('PATCH', `/api/admin/users/${peer.id}`, { body: { role: 'admin' } })).status, 200);
  const me = (await as(adm)('GET', '/api/me')).json.user;
  assert.equal(me.role, 'admin');
  assert.ok(me.permissions.includes('admin.publish') && me.permissions.includes('admin.users'));
  assert.ok(!('isAdmin' in me) && !('canPublish' in me), 'the old flags are gone');

  assert.equal((await as(adm)('PATCH', `/api/admin/users/${other.id}`, { body: { role: 'admin' } })).status, 403, 'an admin cannot make admins');
  assert.equal((await as(adm)('PATCH', `/api/admin/users/${peer.id}`, { body: { role: 'user' } })).status, 403, 'nor demote another admin');
  assert.equal((await as(adm)('PATCH', `/api/admin/users/${adm.id}`, { body: { role: 'user' } })).status, 403, 'nor change their own role');
  assert.equal((await as(adm)('PATCH', `/api/admin/users/${owner.id}`, { body: { status: 'disabled' } })).status, 403, 'nor touch an owner');
  assert.equal((await as(adm)('DELETE', `/api/admin/users/${peer.id}`)).status, 403, 'nor remove a peer');
  assert.equal((await as(adm)('PATCH', `/api/admin/users/${other.id}`, { body: { role: 'nonsense' } })).status, 403, 'an unknown role is refused');

  const listed = (await as(adm)('GET', '/api/admin/users')).json.users;
  assert.equal(listed.find(u => u.id === other.id).manage, true);
  assert.deepEqual(listed.find(u => u.id === peer.id).assignable, [], 'a peer offers nothing to assign');

  await browser('POST', '/api/admin/changes/publish', { body: {} });
  await as(adm)('PATCH', '/api/admin/app-config', { body: { supportContact: 'help@example.com' } });
  assert.equal((await as(adm)('POST', '/api/admin/changes/publish', { body: {} })).status, 200, 'an admin publishes');

  assert.equal((await browser('PATCH', `/api/admin/users/${owner.id}`, { body: { role: 'admin' } })).status, 403, 'nobody changes their own role');
  assert.equal((await browser('PATCH', `/api/admin/users/${adm.id}`, { body: { role: 'owner' } })).status, 200, 'an owner can make another owner');
  assert.equal((await as(adm)('GET', '/api/me')).json.user.owner, true);
  assert.equal((await browser('PATCH', `/api/admin/users/${adm.id}`, { body: { role: 'admin' } })).status, 200, 'and owners can demote each other');
  const lastOwner = await browser('DELETE', '/api/me', { body: { password: PASSWORD } });
  assert.equal(lastOwner.status, 403, 'the last owner cannot delete their own account');

  assert.equal((await as(adm)('PATCH', `/api/admin/users/${other.id}/budget`, { body: { budget: 5 } })).status, 200);
  assert.equal((await as(adm)('PATCH', `/api/admin/users/${adm.id}/budget`, { body: { budget: 5 } })).status, 200, 'everyone with user management can set their own cap');

  for (const u of [adm, peer, other]) assert.equal((await browser('DELETE', `/api/admin/users/${u.id}`)).status, 200, 'the owner can remove anyone');
});

test('admins hear about a request at once, compare its code and approve or decline it', async () => {
  await browser('PUT', '/api/admin/auth/signup', { body: { policy: 'approval' } });
  const member = await joinAs('approver-member@example.com');
  await browser('PATCH', `/api/admin/users/${member.id}`, { body: { role: 'user' } });
  const listen = (session) => new Promise((resolve, reject) => {
    const got = [];
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { Cookie: session, Origin: ORIGIN } });
    ws.on('message', (raw) => { const m = JSON.parse(raw); got.push(m); if (m.type === 'hello') resolve({ got, close: () => ws.terminate() }); });
    ws.on('error', reject);
  });
  const seen = async (list, test) => { for (let i = 0; i < 50 && !list.some(test); i++) await new Promise(r => { setTimeout(r, 20); }); return list.find(test); };
  const owner = await listen(cookie);
  const other = await listen(member.cookie);
  try {
    assert.equal(owner.got.find(m => m.type === 'hello').waiting, 0);
    assert.equal('waiting' in other.got.find(m => m.type === 'hello'), false, 'only people who can approve are told');
    const asked = await joinAs('boss@example.com');
    assert.equal(asked.user.role, 'pending');
    assert.match(asked.user.requestCode, /^[A-Z2-9]{3}-[A-Z2-9]{3}$/);
    assert.deepEqual(await seen(owner.got, m => m.type === 'waiting'), { type: 'waiting', count: 1, email: 'boss@example.com' });
    const row = (await browser('GET', '/api/admin/users?role=pending')).json;
    assert.equal(row.counts.pending, 1);
    assert.equal(row.users[0].requestCode, asked.user.requestCode, 'both see the same code');

    const again = await joinAs('boss2@example.com');
    assert.notEqual(again.user.requestCode, asked.user.requestCode);
    assert.equal((await browser('DELETE', `/api/admin/users/${again.id}`)).status, 200);
    assert.equal((await as(again)('GET', '/api/me')).status, 401, 'declining removes the request');
    await browser('PATCH', `/api/admin/users/${asked.id}`, { body: { role: 'user' } });
    assert.ok(await seen(owner.got, m => m.type === 'waiting' && m.count === 0));
    assert.equal('requestCode' in (await as(asked)('GET', '/api/me')).json.user, false);
    assert.equal(other.got.some(m => m.type === 'waiting'), false);
    assert.ok((await browser('GET', '/api/admin/audit?limit=20')).text.includes('user.decline'));
    await browser('DELETE', `/api/admin/users/${asked.id}`);
  } finally {
    owner.close();
    other.close();
    await browser('DELETE', `/api/admin/users/${member.id}`);
    await browser('PUT', '/api/admin/auth/signup', { body: { policy: 'open' } });
  }
});

test('a pending account waits behind the gate, and a disabled one is signed out at once', async () => {
  assert.equal((await browser('PUT', '/api/admin/auth/signup', { body: { policy: 'approval' } })).status, 200);
  const pend = await joinAs('pending-gate@example.com');
  assert.equal(pend.user.role, 'pending');
  assert.equal(pend.user.gate, 'pending');
  assert.deepEqual(pend.user.permissions, []);

  const me = await as(pend)('GET', '/api/me');
  assert.equal(me.status, 200, 'a pending account can see itself');
  assert.equal((await as(pend)('GET', '/api/me/sessions')).status, 200, 'and its sessions');
  for (const [method, url] of [['GET', '/api/chats'], ['POST', '/api/chats'], ['GET', '/api/models'], ['GET', '/api/app-config'], ['GET', '/api/projects'], ['POST', '/api/upload']]) {
    const r = await as(pend)(method, url, { body: {} });
    assert.equal(r.status, 403, `${method} ${url} is gated`);
    assert.equal(r.json.gate, 'pending');
  }
  const ws = await handshake({ Origin: ORIGIN, 'Sec-Fetch-Site': 'same-origin', Cookie: pend.cookie });
  assert.equal(ws.open, false, 'no socket while pending');

  assert.equal((await browser('PATCH', `/api/admin/users/${pend.id}`, { body: { role: 'user' } })).status, 200, 'approval');
  assert.equal((await as(pend)('GET', '/api/chats')).status, 200, 'approval takes effect on the next request');
  assert.equal((await handshake({ Origin: ORIGIN, 'Sec-Fetch-Site': 'same-origin', Cookie: pend.cookie })).open, true);

  assert.equal((await browser('PATCH', `/api/admin/users/${pend.id}`, { body: { status: 'disabled' } })).status, 200);
  assert.equal((await as(pend)('GET', '/api/me')).status, 401, 'disabling ends every session at once');
  const login = await request('POST', '/api/auth/login', { origin: ORIGIN, secFetchSite: 'same-origin', body: { email: 'pending-gate@example.com', password: PASSWORD } });
  assert.equal(login.status, 403);
  assert.match(login.json.error, /disabled/);
  assert.equal((await browser('PATCH', `/api/admin/users/${pend.id}`, { body: { status: 'active' } })).status, 200);
  const back = await request('POST', '/api/auth/login', { origin: ORIGIN, secFetchSite: 'same-origin', body: { email: 'pending-gate@example.com', password: PASSWORD } });
  assert.equal(back.status, 200, 'enabling restores sign-in');

  assert.equal((await browser('PUT', '/api/admin/auth/signup', { body: { policy: 'closed' } })).status, 200);
  const closed = await request('POST', '/api/auth/register', { origin: ORIGIN, secFetchSite: 'same-origin', body: { email: 'closed@example.com', password: PASSWORD } });
  assert.equal(closed.status, 403);
  assert.equal((await browser('PUT', '/api/admin/auth/signup', { body: { policy: 'open', domains: ['allowed.test', 'not a domain'] } })).json.domains.length, 1);
  const outside = await request('POST', '/api/auth/register', { origin: ORIGIN, secFetchSite: 'same-origin', body: { email: 'x@elsewhere.test', password: PASSWORD } });
  assert.equal(outside.status, 403, 'a domain outside the list is refused');
  const inside = await joinAs('y@allowed.test');
  assert.equal((await as(inside)('PUT', '/api/admin/auth/signup', { body: { policy: 'open' } })).status, 403, 'only an owner sets the policy');
  assert.equal((await browser('PUT', '/api/admin/auth/signup', { body: { policy: 'nope' } })).status, 400);
  assert.equal((await browser('PUT', '/api/admin/auth/signup', { body: { policy: 'open', domains: [] } })).status, 200);

  for (const u of [pend, inside]) assert.equal((await browser('DELETE', `/api/admin/users/${u.id}`)).status, 200);
});

test('narrowing the User role takes a feature away on the next request and gives it back', async () => {
  const u = await joinAs('baseline@example.com');
  assert.equal((await as(u)('POST', '/api/chats', { body: { mode: 'code' } })).status, 200);
  const roles = (await browser('GET', '/api/admin/roles')).json.roles;
  const base = roles.find(r => r.id === 'user').permissions;
  assert.ok(!base.includes('chats.advanced') && !base.includes('admin.panel'), 'the default baseline is today’s member set');

  const narrowed = await browser('PUT', '/api/admin/roles/user-baseline', { body: { permissions: [...base.filter(p => p !== 'code.use' && p !== 'tasks.schedule'), 'admin.users'] } });
  assert.equal(narrowed.status, 200);
  assert.ok(!narrowed.json.roles.find(r => r.id === 'user').permissions.includes('admin.users'), 'admin permissions never enter the User role');
  assert.equal((await as(u)('POST', '/api/chats', { body: { mode: 'code' } })).status, 403);
  assert.equal((await as(u)('GET', '/api/tasks')).status, 403);
  assert.equal((await as(u)('POST', '/api/chats', { body: {} })).status, 200, 'everything else still works');
  assert.ok(!(await as(u)('GET', '/api/me')).json.user.permissions.includes('code.use'));
  assert.equal((await browser('POST', '/api/chats', { body: { mode: 'code' } })).status, 200, 'the owner keeps it');
  assert.equal((await as(u)('PUT', '/api/admin/roles/user-baseline', { body: { permissions: base } })).status, 403);

  assert.equal((await browser('PUT', '/api/admin/roles/user-baseline', { body: { permissions: base } })).status, 200);
  assert.equal((await as(u)('GET', '/api/tasks')).status, 200, 'restoring gives it back');
  assert.equal((await browser('DELETE', `/api/admin/users/${u.id}`)).status, 200);
});

const groupNamed = async (name, permissions) => {
  const made = await browser('POST', '/api/admin/groups', { body: { name } });
  assert.equal(made.status, 200, made.text);
  if (permissions) assert.equal((await browser('PATCH', `/api/admin/groups/${made.json.group.id}`, { body: { permissions } })).status, 200);
  return made.json.group.id;
};

test('groups grant everyday permissions to members and nested members, and nothing administrative', async () => {
  const u = await joinAs('grouped@example.com');
  const base = (await browser('GET', '/api/admin/roles')).json.roles.find(r => r.id === 'user').permissions;
  await browser('PUT', '/api/admin/roles/user-baseline', { body: { permissions: base.filter(p => p !== 'code.use') } });
  assert.equal((await as(u)('POST', '/api/chats', { body: { mode: 'code' } })).status, 403);

  assert.equal((await as(u)('POST', '/api/admin/groups', { body: { name: 'Mine' } })).status, 403, 'a user cannot make groups');
  assert.equal((await as(u)('GET', '/api/admin/groups')).status, 403, 'or list them');
  const coders = await groupNamed('Coders', ['code.use']);
  const team = await groupNamed('Team');
  assert.equal((await browser('POST', '/api/admin/groups', { body: { name: 'coders' } })).status, 409, 'names are unique regardless of case');
  assert.equal((await browser('PATCH', `/api/admin/groups/${coders}`, { body: { permissions: ['code.use', 'admin.users'] } })).status, 400, 'groups never carry admin permissions');
  assert.equal((await browser('PUT', `/api/admin/groups/${coders}/groups/${team}`)).status, 200, 'Team goes inside Coders');
  assert.equal((await browser('PUT', `/api/admin/groups/${team}/groups/${coders}`)).status, 409, 'and never the other way round as well');
  assert.equal((await browser('PUT', `/api/admin/groups/${team}/members`, { body: { add: [u.id] } })).status, 200);

  assert.equal((await as(u)('POST', '/api/chats', { body: { mode: 'code' } })).status, 200, 'inherited from Coders through Team');
  const access = (await browser('GET', `/api/admin/users/${u.id}/access`)).json;
  assert.deepEqual(access.permissions.find(p => p.id === 'code.use').sources[0].path.map(x => x.name), ['Team', 'Coders']);
  assert.deepEqual(access.direct, [team]);
  assert.ok(!(await as(u)('GET', '/api/me')).json.user.permissions.includes('admin.users'));

  assert.equal((await browser('PUT', `/api/admin/groups/${team}/members`, { body: { remove: [u.id] } })).status, 200);
  assert.equal((await as(u)('POST', '/api/chats', { body: { mode: 'code' } })).status, 403, 'leaving takes it away on the next request');

  for (const g of [team, coders]) assert.equal((await browser('DELETE', `/api/admin/groups/${g}`)).status, 200);
  await browser('PUT', '/api/admin/roles/user-baseline', { body: { permissions: base } });
  assert.equal((await browser('DELETE', `/api/admin/users/${u.id}`)).status, 200);
});

test('a model limited to a group is invisible and unusable to everyone else', async () => {
  const u = await joinAs('model-gated@example.com');
  const team = await groupNamed('Model team');
  const id = (await browser('POST', '/api/admin/models', { body: { display_name: 'Restricted', internal_name: 'restricted' } })).json.id;
  assert.equal((await browser('PATCH', `/api/admin/models/${id}`, { body: { enabled: true, access_groups: [team, 7, 'x'.repeat(200)] } })).status, 200);
  assert.deepEqual((await browser('GET', '/api/admin/models')).json.find(m => m.id === id).access_groups, [team], 'only plausible group ids are kept');
  assert.equal((await browser('POST', '/api/admin/changes/publish', { body: {} })).status, 200);

  assert.ok(!(await as(u)('GET', '/api/models')).json.some(m => m.id === id), 'hidden from the list');
  const chat = (await as(u)('POST', '/api/chats', { body: {} })).json.id;
  const frames = await exchange({ Origin: ORIGIN, 'Sec-Fetch-Site': 'same-origin', Cookie: u.cookie }, { type: 'chat', chatId: chat, modelId: id, content: 'hello' });
  assert.equal(frames[0].type, 'error', 'and refused on the socket');

  await browser('PUT', `/api/admin/groups/${team}/members`, { body: { add: [u.id] } });
  await browser('PATCH', `/api/admin/groups/${team}`, { body: { defaultModelId: id } });
  const listed = (await as(u)('GET', '/api/models')).json;
  assert.ok(listed.some(m => m.id === id), 'joining the group opens it');
  assert.equal(listed.find(m => m.isDefault)?.id, id, 'and the group default becomes the default for new chats');

  await browser('POST', '/api/admin/models/remove', { body: { ids: [id] } });
  await browser('POST', '/api/admin/changes/publish', { body: {} });
  await browser('DELETE', `/api/admin/groups/${team}`);
  await browser('DELETE', `/api/admin/users/${u.id}`);
});

test('a workspace connector limited to a group is only listed for that group', async () => {
  const u = await joinAs('mcp-gated@example.com');
  const team = await groupNamed('Connector team');
  const created = await browser('POST', '/api/admin/mcp', { body: { name: 'Gated', transport: 'http', url: 'http://127.0.0.1:9/mcp', enabled: true, access_groups: [team] } });
  const id = created.json.server.id;
  assert.ok(!(await as(u)('GET', '/api/mcp')).json.servers.some(s => s.id === id));
  await browser('PUT', `/api/admin/groups/${team}/members`, { body: { add: [u.id] } });
  assert.ok((await as(u)('GET', '/api/mcp')).json.servers.some(s => s.id === id));
  await browser('DELETE', `/api/admin/mcp/${id}`);
  await browser('DELETE', `/api/admin/groups/${team}`);
  await browser('DELETE', `/api/admin/users/${u.id}`);
});

test('owners define custom roles, and a custom role manages only below its rank', async () => {
  const adm = await joinAs('role-admin@example.com');
  const lead = await joinAs('role-lead@example.com');
  const plain = await joinAs('role-plain@example.com');
  await browser('PATCH', `/api/admin/users/${adm.id}`, { body: { role: 'admin' } });

  assert.equal((await as(adm)('POST', '/api/admin/roles', { body: { name: 'Support', rank: 50, permissions: ['admin.panel'] } })).status, 403, 'admins do not define roles');
  assert.equal((await browser('POST', '/api/admin/roles', { body: { name: 'Admin', rank: 50 } })).status, 400, 'built-in names are taken');
  assert.equal((await browser('POST', '/api/admin/roles', { body: { name: 'Support', rank: 100 } })).status, 400, 'custom ranks stay below admin');
  const made = await browser('POST', '/api/admin/roles', { body: { name: 'Support', rank: 50, permissions: ['admin.panel', 'admin.users', 'nonsense'] } });
  assert.equal(made.status, 200, made.text);
  const support = made.json.role.id;
  assert.deepEqual(made.json.role.extras, ['admin.panel', 'admin.users']);

  assert.equal((await browser('PATCH', `/api/admin/users/${lead.id}`, { body: { role: support } })).status, 200);
  assert.equal((await as(lead)('GET', '/api/admin/users')).status, 200, 'the role opens user management');
  assert.equal((await as(lead)('PATCH', `/api/admin/users/${plain.id}`, { body: { role: 'pending' } })).status, 200, 'below its rank');
  assert.equal((await as(lead)('PATCH', `/api/admin/users/${adm.id}`, { body: { status: 'disabled' } })).status, 403, 'not above it');
  assert.equal((await as(lead)('PATCH', `/api/admin/users/${plain.id}`, { body: { role: support } })).status, 403, 'and never its own rank');
  assert.equal((await as(lead)('POST', '/api/admin/changes/publish', { body: {} })).status, 403, 'nothing it was not given');

  const removed = await browser('DELETE', `/api/admin/roles/${support}`);
  assert.equal(removed.json.moved, 1);
  assert.equal((await as(lead)('GET', '/api/me')).json.user.role, 'user', 'its holders fall back to user');
  assert.equal((await as(lead)('GET', '/api/admin/users')).status, 403);
  for (const x of [adm, lead, plain]) await browser('DELETE', `/api/admin/users/${x.id}`);
});

test('only admins see the version, its details and the changelog', async () => {
  const plain = await joinAs('installer@example.com');
  assert.match((await browser('GET', '/api/app-config')).json.version, /^\d+\.\d+/);
  assert.equal('version' in (await as(plain)('GET', '/api/app-config')).json, false);
  assert.equal((await browser('GET', '/api/docs/changelog')).status, 200);
  assert.equal((await as(plain)('GET', '/api/docs/changelog')).status, 404);
  assert.equal((await as(plain)('GET', '/api/docs/license')).status, 200);
  assert.equal((await browser('GET', '/api/release')).json.install, `npm, ${process.platform} ${process.arch}`);
  assert.equal((await as(plain)('GET', '/api/release')).status, 403);
  await browser('DELETE', `/api/admin/users/${plain.id}`);
});

test('unknown routes answer in the right language', async () => {
  const api = await request('GET', '/api/not-a-real-endpoint');
  assert.equal(api.status, 404);
  assert.match(api.headers['content-type'] || '', /json/, 'an API miss is JSON, not an HTML error page');

  const spa = await request('GET', '/some/client/route');
  assert.equal(spa.status, 200);
  assert.match(spa.headers['content-type'] || '', /html/, 'client routes still reach the app');
});

test('release metadata is served to members only', async () => {
  assert.equal((await request('GET', '/api/release')).status, 401, 'no session, no release info');

  const rel = await browser('GET', '/api/release');
  assert.equal(rel.status, 200);
  assert.equal(typeof rel.json.version, 'string');
  assert.equal(typeof rel.json.codename, 'string');
  assert.ok(rel.json.line, 'the badge is told which release folder answered');
  assert.ok(rel.json.version.startsWith(rel.json.line), 'and that folder is one this version resolves to');
  assert.equal(typeof rel.json.notes, 'string');

  const cfg = await browser('GET', '/api/app-config');
  assert.equal(cfg.status, 200);
  assert.ok(!('uiVersionDesc' in cfg.json), 'release notes no longer ride along on every config fetch');
  assert.ok(!('uiVersionIcon' in cfg.json), 'nor does the icon path');
});

test('scheduled tasks round-trip and normalise a hostile schedule', async () => {
  assert.equal((await request('GET', '/api/tasks')).status, 401, 'tasks need a session');

  const empty = await browser('GET', '/api/tasks');
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.json.tasks, []);

  const made = await browser('POST', '/api/tasks', {
    body: { title: '  Daily briefing  ', prompt: 'What needs my attention?', schedule: { kind: 'weekdays', hour: 99, minute: -1 } }
  });
  assert.equal(made.status, 200, made.text);
  assert.equal(made.json.title, 'Daily briefing', 'the title is trimmed at the boundary');
  assert.deepEqual(made.json.schedule, { kind: 'weekdays', hour: 23, minute: 0 }, 'out-of-range fields are clamped, not stored');
  assert.ok(made.json.nextRun > Date.now(), 'an enabled task is scheduled forward');
  const id = made.json.id;

  const off = await browser('PATCH', `/api/tasks/${id}`, { body: { enabled: false } });
  assert.equal(off.status, 200);
  assert.equal(off.json.enabled, false);
  assert.equal(off.json.nextRun, 0, 'a disabled task stops being due');

  const junk = await browser('PATCH', `/api/tasks/${id}`, { body: { schedule: 'not-an-object', title: '' } });
  assert.equal(junk.status, 200, 'a nonsense schedule is normalised rather than rejected with a 500');
  assert.equal(junk.json.schedule.kind, 'daily');
  assert.equal(junk.json.title, 'New task');
  assert.equal(junk.json.webSearch, false, 'web search is off unless asked for');
  assert.equal(junk.json.reuseChat, false);

  const opts = await browser('PATCH', `/api/tasks/${id}`, {
    body: { webSearch: true, reuseChat: 'yes', enabled: true, schedule: { kind: 'weekly', days: [3, 1], hour: 7, minute: 15 } }
  });
  assert.equal(opts.json.webSearch, true);
  assert.equal(opts.json.reuseChat, false, 'only a real true turns an option on');
  assert.deepEqual(opts.json.schedule, { kind: 'weekly', hour: 7, minute: 15, days: [1, 3] });
  assert.ok([1, 3].includes(new Date(opts.json.nextRun).getDay()), 'the next run lands on a chosen day');
  assert.equal(opts.json.lastError, '');

  const interval = await browser('PATCH', `/api/tasks/${id}`, { body: { schedule: { kind: 'interval', everyMinutes: 120 } } });
  const renamed = await browser('PATCH', `/api/tasks/${id}`, { body: { title: 'Renamed', schedule: { kind: 'interval', everyMinutes: 120 }, enabled: true } });
  assert.equal(renamed.json.nextRun, interval.json.nextRun, 'saving without changing the schedule keeps the countdown');
  const retimed = await browser('PATCH', `/api/tasks/${id}`, { body: { schedule: { kind: 'interval', everyMinutes: 60 } } });
  assert.ok(retimed.json.nextRun < interval.json.nextRun, 'a new schedule moves the next run');

  const first = await browser('POST', `/api/tasks/${id}/run`);
  assert.equal(first.status, 200, first.text);

  await browser('PATCH', `/api/tasks/${id}`, { body: { reuseChat: true } });
  let again;
  for (let i = 0; i < 50; i++) {
    again = await browser('POST', `/api/tasks/${id}/run`);
    if (again.status === 200) break;
    await new Promise(r => { setTimeout(r, 100); });
  }
  assert.equal(again.status, 200, again.text);
  assert.equal(again.json.chatId, first.json.chatId, 'a task that keeps one chat runs in its last chat again');
  assert.equal((await browser('DELETE', `/api/tasks/${id}`)).status, 200);
  assert.equal((await browser('GET', '/api/tasks')).json.tasks.length, 0);
  assert.equal((await browser('PATCH', '/api/tasks/nope', { body: {} })).status, 404, 'an unknown id is a miss, not a crash');
});

test('a project file opens, saves as a new version, refuses a stale save and restores', async () => {
  const project = (await browser('POST', '/api/projects', { body: { name: 'Files probe' } })).json;
  const base = '/api/projects/' + project.id;
  const boundary = 'oqprobe' + Date.now();
  const raw = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="notes.md"\r\nContent-Type: text/markdown\r\n\r\n# One\r\n--${boundary}--\r\n`);
  const up = await browser('POST', base + '/files', { raw, headers: { 'Content-Type': 'multipart/form-data; boundary=' + boundary } });
  assert.equal(up.status, 200);

  const opened = await browser('GET', base + '/file?path=notes.md');
  assert.equal(opened.status, 200);
  assert.equal(opened.json.text, '# One');
  const saved = await browser('PUT', base + '/file', { body: { path: 'notes.md', text: '# Two', v: opened.json.v } });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.v, opened.json.v + 1);
  assert.ok(saved.json.files.some(f => f.name === 'notes.md'), 'the project file list comes back in its own shape');

  const stale = await browser('PUT', base + '/file', { body: { path: 'notes.md', text: '# Lost', v: opened.json.v } });
  assert.equal(stale.status, 409, 'a save based on an older version is refused, not silently overwritten');
  assert.equal((await browser('PUT', base + '/file', { body: { path: 'missing.md', text: 'x' } })).status, 404, 'saving never creates a file');
  assert.equal((await browser('PUT', base + '/file', { body: { path: 'notes.md', text: 42 } })).status, 400);

  const restored = await browser('POST', base + '/restore', { body: { path: 'notes.md', v: opened.json.v } });
  assert.equal(restored.status, 200);
  assert.equal((await browser('GET', base + '/file?path=notes.md')).json.text, '# One');
  const dl = await browser('GET', base + '/download?path=notes.md');
  assert.equal(dl.text, '# One');
  assert.match(dl.headers['content-disposition'] || '', /attachment; filename="notes.md"/);

  assert.equal((await request('GET', base + '/file?path=notes.md')).status, 401);
  await browser('DELETE', base);
});

test('project files keep their folders, and can be created, renamed and zipped', async () => {
  const project = (await browser('POST', '/api/projects', { body: { name: 'Folder probe' } })).json;
  const base = '/api/projects/' + project.id;
  const boundary = 'oqfolder' + Date.now();
  const part = (name, value) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`;
  const raw = Buffer.from(part('path', 'src/lib/app.py') + `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="app.py"\r\nContent-Type: text/plain\r\n\r\nprint(1)\r\n--${boundary}--\r\n`);
  const up = await browser('POST', base + '/files', { raw, headers: { 'Content-Type': 'multipart/form-data; boundary=' + boundary } });
  assert.equal(up.status, 200);
  assert.ok(up.json.files.some(f => f.name === 'src/lib/app.py'), 'the folder path survives the upload');
  const hostile = Buffer.from(part('path', '../../escape.txt') + `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="x.txt"\r\n\r\nx\r\n--${boundary}--\r\n`);
  assert.equal((await browser('POST', base + '/files', { raw: hostile, headers: { 'Content-Type': 'multipart/form-data; boundary=' + boundary } })).status, 400);

  const made = await browser('POST', base + '/files/new', { body: { path: 'docs/notes.md' } });
  assert.equal(made.status, 200);
  assert.equal(made.json.path, 'docs/notes.md');
  assert.equal((await browser('POST', base + '/files/new', { body: { path: 'docs/notes.md' } })).status, 409);
  assert.equal((await browser('POST', base + '/files/new', { body: { path: '.env' } })).status, 400);

  const moved = await browser('POST', base + '/files/rename', { body: { path: 'docs/notes.md', to: 'README.md' } });
  assert.equal(moved.status, 200);
  assert.ok(moved.json.files.some(f => f.name === 'README.md') && !moved.json.files.some(f => f.name === 'docs/notes.md'));
  assert.equal((await browser('POST', base + '/files/rename', { body: { path: 'README.md', to: 'src/lib/app.py' } })).status, 409);

  const zip = await browser('GET', base + '/zip');
  assert.equal(zip.status, 200);
  assert.match(zip.headers['content-type'] || '', /zip/);
  await browser('DELETE', base);
});

test('a dismissed plan is stored on the chat, and saving a missing chat file is refused', async () => {
  const { id } = (await browser('POST', '/api/chats', { body: {} })).json;
  assert.ok(id);
  assert.equal((await browser('POST', `/api/chats/${id}/plan/dismiss`, { body: { messageId: 'm1', n: 0 } })).status, 400);
  assert.equal((await browser('POST', `/api/chats/${id}/plan/dismiss`, { body: { messageId: 'm1', n: 2 } })).status, 200);
  assert.deepEqual((await browser('GET', `/api/chats/${id}`)).json.chat.planDismissed, { msg: 'm1', n: 2 });
  assert.equal((await browser('PUT', `/api/chats/${id}/file`, { body: { path: 'none.txt', text: 'x' } })).status, 404);
  await browser('DELETE', `/api/chats/${id}`);
});

test('the artifacts library answers for a member and refuses a stranger', async () => {
  assert.equal((await request('GET', '/api/artifacts')).status, 401);
  const res = await browser('GET', '/api/artifacts');
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.json.artifacts), 'always an array, even with no chats');
  const capped = await browser('GET', '/api/artifacts?limit=9999&q=' + encodeURIComponent('x'.repeat(500)));
  assert.equal(capped.status, 200, 'an oversized limit and query are clamped at the boundary');
});

test('skills round-trip, reject a bad name and stay scoped to their owner', async () => {
  assert.equal((await request('GET', '/api/skills')).status, 401, 'skills need a session');

  const empty = await browser('GET', '/api/skills');
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.json.skills.filter(s => s.scope === 'user'), []);

  const made = await browser('POST', '/api/skills', {
    body: { name: '  Brand Voice!  ', description: 'Keeps drafts in my voice', body: '# Brand voice\n\nUse this when writing.' }
  });
  assert.equal(made.status, 200, made.text);
  assert.equal(made.json.name, 'brand-voice', 'the name is normalised at the boundary');
  assert.equal(made.json.enabled, true);
  assert.equal(made.json.editable, true);
  assert.match(made.json.file, /^---\nname: brand-voice\n/, 'the SKILL.md is rebuilt from the stored fields');
  const id = made.json.id;

  assert.equal((await browser('POST', '/api/skills', { body: { name: 'brand voice', body: 'x' } })).status, 400,
    'a duplicate name is refused rather than shadowing the first');
  assert.equal((await browser('POST', '/api/skills', { body: { name: 'a', body: 'x' } })).status, 400,
    'a one-character name is refused');
  assert.equal((await browser('POST', '/api/skills', { body: { name: 'ok-name', body: '  ' } })).status, 400,
    'empty instructions are refused');

  const uploaded = await browser('POST', '/api/skills', {
    body: { file: '---\nname: from-file\ndescription: Parsed out of the upload\n---\n\n# From file\n' }
  });
  assert.equal(uploaded.status, 200, uploaded.text);
  assert.equal(uploaded.json.name, 'from-file');
  assert.equal(uploaded.json.description, 'Parsed out of the upload', 'frontmatter wins over anything the client sends');

  const off = await browser('PATCH', `/api/skills/${id}`, { body: { enabled: false } });
  assert.equal(off.status, 200);
  assert.equal(off.json.enabled, false);
  assert.equal(off.json.name, 'brand-voice', 'an enable-only patch does not revalidate the name');

  assert.equal((await browser('PATCH', '/api/skills/nope', { body: { enabled: false } })).status, 404,
    'an unknown id is a miss, not a crash');
  assert.equal((await browser('DELETE', '/api/skills/nope')).status, 404);

  assert.equal((await browser('DELETE', `/api/skills/${id}`)).status, 200);
  assert.equal((await browser('DELETE', `/api/skills/${uploaded.json.id}`)).status, 200);
  const after = await browser('GET', '/api/skills');
  assert.equal(after.json.skills.filter(s => s.scope === 'user').length, 0);
});

test('memories round-trip and reject bad input', async () => {
  assert.equal((await request('GET', '/api/me/memories')).status, 401, 'memories need a session');

  const empty = await browser('GET', '/api/me/memories');
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.json.memories, []);

  const made = await browser('POST', '/api/me/memories', { body: { text: '  Works   in Python ' } });
  assert.equal(made.status, 200, made.text);
  assert.equal(made.json.memory.text, 'Works in Python', 'whitespace is collapsed at the boundary');
  assert.equal(made.json.memory.source, 'user');
  const id = made.json.memory.id;

  const again = await browser('POST', '/api/me/memories', { body: { text: 'works in python' } });
  assert.equal(again.json.memories.length, 1, 'a duplicate is not stored twice');
  assert.equal((await browser('POST', '/api/me/memories', { body: { text: '   ' } })).status, 400);
  assert.equal((await browser('POST', '/api/me/memories', { body: { text: { $gt: '' } } })).status, 400);

  const edited = await browser('PUT', `/api/me/memories/${id}`, { body: { text: 'Works in Rust' } });
  assert.equal(edited.status, 200, edited.text);
  assert.equal(edited.json.memories[0].text, 'Works in Rust');
  assert.equal((await browser('PUT', '/api/me/memories/nope12', { body: { text: 'x' } })).status, 404);
  assert.equal((await browser('DELETE', '/api/me/memories/nope12')).status, 404);

  assert.equal((await browser('DELETE', `/api/me/memories/${id}`)).status, 200);
  await browser('POST', '/api/me/memories', { body: { text: 'Lives in Oslo' } });
  assert.equal((await browser('DELETE', '/api/me/memories')).status, 200);
  assert.deepEqual((await browser('GET', '/api/me/memories')).json.memories, []);
});

test('the prompt a chat sends is the model prompt with its blocks filled in', async () => {
  const id = (await browser('POST', '/api/admin/models', { body: { display_name: 'Blocks', internal_name: 'blocks', system_prompt: 'Base for {{currentUser}}.' } })).json.id;
  await browser('PATCH', '/api/admin/models', { body: { rows: [{ id, artifacts_allowed: false, visuals_allowed: false, memory_allowed: true, calculator_allowed: true }] } });
  await browser('PATCH', '/api/me', { body: { instructions: 'Answer tersely.', prefs: { memoryEnabled: true } } });
  await browser('POST', '/api/me/memories', { body: { text: 'Uses Rust' } });
  const chat = (await browser('POST', '/api/chats', { body: {} })).json;

  const sent = (await browser('GET', `/api/chats/${chat.id}/prompt?modelId=${id}`)).json;
  const system = sent.raw.find(m => m.role === 'system').content;
  assert.match(system, /^Base for [^{}\n]+\.\n\n<context>\n<section name="user_instructions">\n[^\n]+\nAnswer tersely\.\n<\/section>/);
  assert.match(system, /<section name="user_memory">\n[^\n]+\n- \[[a-z0-9]+\] Uses Rust\n<\/section>/);
  assert.match(system, /<tools>\n<tool name="memory">\nUser Memory: True\n/);
  assert.match(system, /<tool name="calculator">/);
  assert.doesNotMatch(system, /\{\{|<section name="chat_instructions">|<tool name="sandbox">/, 'empty sections, off tools and raw variables are left out');
  assert.deepEqual(sent.sections.map(s => s.name), ['Model system prompt', 'Context: user_instructions', 'Context: user_memory', 'Tool: memory', 'Tool: calculator']);

  await browser('PATCH', '/api/me', { body: { prefs: { memoryEnabled: false } } });
  const off = (await browser('GET', `/api/chats/${chat.id}/prompt?modelId=${id}`)).json.raw.find(m => m.role === 'system').content;
  assert.match(off, /User Memory: False/);
  assert.doesNotMatch(off, /Uses Rust/, 'memories are not shown while memory is off');

  await browser('PATCH', '/api/admin/models', { body: { rows: [{ id, visuals_allowed: true }] } });
  const drawn = (await browser('GET', `/api/chats/${chat.id}/prompt?modelId=${id}`)).json;
  assert.ok(drawn.sections.some(s => s.name === 'Tool: visuals'), 'turning visuals on adds its block to the prompt');
  assert.match(drawn.raw.find(m => m.role === 'system').content, /<tool name="visuals">\nYou can draw visuals/);

  await browser('DELETE', '/api/me/memories');
  await browser('PATCH', '/api/me', { body: { instructions: '', prefs: {} } });
  await browser('POST', '/api/admin/models/remove', { body: { ids: [id] } });
});

test('consult settings are admin-only, sanitised and add their block', async () => {
  const asker = (await browser('POST', '/api/admin/models', { body: { display_name: 'Asker', internal_name: 'asker' } })).json.id;
  const helper = (await browser('POST', '/api/admin/models', { body: { display_name: 'Helper', internal_name: 'helper', description: 'Sees images' } })).json.id;
  await browser('PATCH', '/api/admin/models', { body: { rows: [{ id: asker, consult_allowed: true, consult_models: [helper, helper, 7, ''], consult_images: true }] } });
  const row = (await browser('GET', '/api/admin/models')).json.find(m => m.id === asker);
  assert.deepEqual(row.consult_models, [helper], 'ids are deduplicated and non-strings dropped');
  assert.match(row.system_prompt, /<tool name="consult_model">[\s\S]*\{\{consultModels\}\}/);
  assert.equal((await request('PATCH', '/api/admin/models', { origin: ORIGIN, secFetchSite: 'same-origin', body: { rows: [{ id: asker, consult_models: [] }] } })).status, 401, 'nobody without a session can change them');
  await browser('POST', '/api/admin/changes/publish', { body: {} });
  const pub = (await browser('GET', '/api/models')).json.find(m => m.id === asker);
  assert.equal(JSON.stringify(pub).includes('consult'), false, 'the member-facing catalog never carries the consult settings');

  const chat = (await browser('POST', '/api/chats', { body: {} })).json;
  const system = (await browser('GET', `/api/chats/${chat.id}/prompt?modelId=${asker}`)).json.raw.find(m => m.role === 'system').content;
  assert.match(system, /<tool name="consult_model">[\s\S]*Models you can consult:\n- Helper: Sees images\n<\/tool>/);

  await browser('POST', '/api/admin/models/remove', { body: { ids: [asker, helper] } });
  await browser('POST', '/api/admin/changes/publish', { body: {} });
});

function chatTurn(send, { timeoutMs = 20000, onFrame = null, session = cookie } = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { Cookie: session, Origin: ORIGIN } });
    const got = [];
    const finish = (fn, arg) => { clearTimeout(timer); try { ws.terminate(); } catch {} fn(arg); };
    const timer = setTimeout(() => finish(reject, new Error('no done frame: ' + JSON.stringify(got.slice(-5)))), timeoutMs);
    ws.on('open', () => ws.send(JSON.stringify(send)));
    ws.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      if (SESSION_FRAMES.has(m?.type)) return;
      got.push(m);
      if (onFrame) onFrame(m, ws);
      if (m.type === 'done' && m.chatId === send.chatId) finish(resolve, got);
    });
    ws.on('error', (e) => finish(reject, e));
  });
}

async function connection(type, base_url, api_key) {
  const id = (await browser('POST', '/api/admin/providers', { body: { type } })).json.id;
  const res = await browser('PATCH', `/api/admin/providers/${id}`, { body: { base_url, api_key } });
  assert.equal(res.status, 200);
  return id;
}

const lastAssistant = (saved) => [...(saved.messages || [])].reverse().find(m => m.role === 'assistant');

test('switching a connection type moves an untouched address to the new default', async () => {
  const id = (await browser('POST', '/api/admin/providers', { body: { type: 'llamacpp' } })).json.id;
  await browser('PATCH', `/api/admin/providers/${id}`, { body: { type: 'anthropic' } });
  let p = (await browser('GET', '/api/admin/providers')).json.providers.find(x => x.id === id);
  assert.equal(p.base_url, 'https://api.anthropic.com');
  await browser('PATCH', `/api/admin/providers/${id}`, { body: { base_url: 'https://proxy.example/anthropic' } });
  await browser('PATCH', `/api/admin/providers/${id}`, { body: { type: 'openai' } });
  p = (await browser('GET', '/api/admin/providers')).json.providers.find(x => x.id === id);
  assert.equal(p.base_url, 'https://proxy.example/anthropic', 'an address someone typed is never replaced');
  assert.equal(p.has_key, false);
  await browser('PATCH', `/api/admin/providers/${id}`, { body: { api_key: 'sk-ant-secret-value-1234' } });
  const raw = (await browser('GET', '/api/admin/providers')).text;
  assert.doesNotMatch(raw, /sk-ant-secret/, 'a saved key never travels back to the browser');
  p = JSON.parse(raw).providers.find(x => x.id === id);
  assert.deepEqual([p.has_key, p.key_hint, 'api_key' in p], [true, '…1234', false]);
  await browser('DELETE', `/api/admin/providers/${id}`);
});

test('a Claude model runs a full chat turn with thinking and a tool round trip', async () => {
  const { mockAnthropic } = await import('./mockapis.js');
  const mock = await mockAnthropic({
    key: 'sk-ant-e2e',
    models: [{ id: 'claude-opus-5-5', max_input_tokens: 1000000, max_tokens: 128000 }],
    respond: (body) => {
      if (!body.stream) return { text: 'Multiplying numbers' };
      const results = body.messages.flatMap(m => (Array.isArray(m.content) ? m.content : [])).filter(b => b.type === 'tool_result');
      if (!results.length) return { thinking: 'I should use the calculator.', text: 'Let me check.', tools: [{ id: 'toolu_e2e', name: 'calculator', input: { expression: '17*23' } }] };
      return { thinking: 'The tool said 391.', text: 'The product is 391.' };
    }
  });
  try {
    const provider_id = await connection('anthropic', mock.url, 'sk-ant-e2e');
    const found = (await browser('GET', `/api/admin/discover-models?provider=${provider_id}`)).json;
    assert.deepEqual(found.models.map(m => m.id), ['claude-opus-5-5']);
    const model = (await browser('POST', '/api/admin/models', { body: { display_name: 'Claude', internal_name: 'claude-opus-5-5', provider_id, has_reasoning: true, calculator_allowed: true, artifacts_allowed: false } })).json.id;
    const chat = (await browser('POST', '/api/chats', { body: {} })).json;
    const frames = await chatTurn({ type: 'chat', chatId: chat.id, modelId: model, content: 'What is 17*23?' });
    assert.equal(frames.find(f => f.type === 'error'), undefined, JSON.stringify(frames.find(f => f.type === 'error')));
    for (const r of mock.requests) assert.equal(r.rejected, undefined, r.rejected);
    const turns = mock.requests.filter(r => r.body.stream);
    assert.equal(turns.length, 2);
    assert.match(turns[0].body.system.map(b => b.text).join('\n'), /<tool name="calculator">/);
    assert.deepEqual(turns[0].body.tools.map(t => t.name), ['calculator']);
    const replay = turns[1].body.messages;
    assert.equal(replay.at(-2).content[0].type, 'thinking', 'the signed thinking block goes back with the tool call');
    assert.match(replay.at(-1).content[0].content, /391/);
    assert.ok(frames.some(f => f.type === 'reasoning'), 'thinking reaches the browser');
    assert.match(lastAssistant((await browser('GET', `/api/chats/${chat.id}`)).json).content, /The product is 391\./);

    const pg = await browser('POST', '/api/admin/playground/stream', { body: { modelId: model, source: 'draft', messages: [{ role: 'user', content: 'What is 17*23?' }] } });
    assert.equal(pg.status, 200);
    assert.match(pg.text, /"type":"start"/);
    assert.doesNotMatch(pg.text, /"type":"error"/, pg.text);
    await browser('POST', '/api/admin/models/remove', { body: { ids: [model] } });
    await browser('DELETE', `/api/admin/providers/${provider_id}`);
  } finally {
    await mock.close();
  }
});

test('an incognito turn has tools and attachments like any chat, and saves nothing', async () => {
  const { mockAnthropic } = await import('./mockapis.js');
  const mock = await mockAnthropic({
    key: 'sk-ant-incog',
    models: [{ id: 'claude-opus-5-5', max_input_tokens: 1000000, max_tokens: 128000 }],
    respond: (body) => {
      if (!body.stream) return { text: 'A title' };
      const results = body.messages.flatMap(m => (Array.isArray(m.content) ? m.content : [])).filter(b => b.type === 'tool_result');
      if (!results.length) return { text: 'Let me check.', tools: [{ id: 'toolu_incog', name: 'calculator', input: { expression: '17*23' } }] };
      return { text: 'The product is 391.' };
    }
  });
  try {
    const provider_id = await connection('anthropic', mock.url, 'sk-ant-incog');
    const model = (await browser('POST', '/api/admin/models', { body: { display_name: 'Claude', internal_name: 'claude-opus-5-5', provider_id, calculator_allowed: true, memory_allowed: true } })).json.id;
    const boundary = 'oqheld' + Date.now();
    const raw = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="secret.txt"\r\nContent-Type: text/plain\r\n\r\nthe code word is heron\r\n--${boundary}--\r\n`);
    const up = await browser('POST', '/api/held', { raw, headers: { 'Content-Type': 'multipart/form-data; boundary=' + boundary } });
    assert.equal(up.status, 200);
    const [file] = up.json.files;
    assert.match(file.url, /^\/api\/held\//);
    assert.equal((await request('GET', file.url)).status, 401, 'a held file needs a session');
    assert.equal((await browser('GET', '/api/uploads/' + file.url.split('/').pop() + '/text')).json.text, 'the code word is heron');

    const before = (await browser('GET', '/api/chats')).json.length;
    const frames = await chatTurn({ type: 'incognito', chatId: 'incognito', modelId: model, messages: [{ role: 'user', content: 'What is 17*23?', attachments: [file] }] });
    assert.equal(frames.find(f => f.type === 'error'), undefined, JSON.stringify(frames.find(f => f.type === 'error')));
    assert.ok(frames.filter(f => f.type !== 'usage').every(f => f.chatId === 'incognito'), 'every frame is addressed to the incognito chat');
    assert.ok(frames.some(f => f.type === 'tool_exec'), 'tools run');
    const done = frames.at(-1);
    assert.match(done.messageId, /^inc-/);
    assert.ok(done.context.used > 0, 'the context ring has a number to show');
    const first = mock.requests.filter(r => r.body.stream)[0];
    assert.deepEqual(first.body.tools.map(t => t.name), ['calculator'], 'tools that would save something are not offered');
    assert.match(JSON.stringify(first.body.messages), /the code word is heron/);
    assert.equal((await browser('GET', '/api/chats')).json.length, before, 'no chat is created');

    assert.equal((await browser('DELETE', '/api/held', { body: { urls: [file.url] } })).status, 200);
    assert.equal((await browser('GET', file.url)).status, 404, 'leaving incognito forgets the file');
    await browser('POST', '/api/admin/models/remove', { body: { ids: [model] } });
    await browser('DELETE', `/api/admin/providers/${provider_id}`);
  } finally {
    await mock.close();
  }
});

test('a project chat reads its knowledge, keeps notes and writes an artifact that can be saved back', async () => {
  const { mockAnthropic } = await import('./mockapis.js');
  const steps = [
    { name: 'project_search', input: { query: 'budget' } },
    { name: 'project_notes', input: { action: 'append', text: 'The trip budget is 400 euros.' } },
    { name: 'artifact', input: { name: 'trip plan', content: '# Trip\n\nBudget: 400 euros.' } }
  ];
  const mock = await mockAnthropic({
    key: 'sk-ant-proj',
    models: [{ id: 'claude-opus-5-5', max_input_tokens: 1000000, max_tokens: 128000 }],
    respond: (body) => {
      if (!body.stream) return { text: 'Trip planning' };
      const done = body.messages.flatMap(m => (Array.isArray(m.content) ? m.content : [])).filter(b => b.type === 'tool_result').length;
      const step = steps[done];
      return step ? { text: 'Working.', tools: [{ id: 'toolu_p' + done, ...step }] } : { text: 'The plan is in the panel.' };
    }
  });
  try {
    const provider_id = await connection('anthropic', mock.url, 'sk-ant-proj');
    const model = (await browser('POST', '/api/admin/models', { body: { display_name: 'Planner', internal_name: 'claude-opus-5-5', provider_id, artifacts_allowed: true } })).json.id;
    const project = (await browser('POST', '/api/projects', { body: { name: 'Lisbon trip' } })).json;
    const boundary = 'oqknow' + Date.now();
    const raw = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="brief.md"\r\nContent-Type: text/markdown\r\n\r\nThe budget is 400 euros.\r\n--${boundary}--\r\n`);
    assert.equal((await browser('POST', `/api/projects/${project.id}/files`, { raw, headers: { 'Content-Type': 'multipart/form-data; boundary=' + boundary } })).status, 200);
    const chat = (await browser('POST', '/api/chats', { body: { projectId: project.id } })).json;

    const frames = await chatTurn({ type: 'chat', chatId: chat.id, modelId: model, content: 'Plan the trip from the brief.' });
    assert.equal(frames.find(f => f.type === 'error'), undefined, JSON.stringify(frames.find(f => f.type === 'error')));
    const turns = mock.requests.filter(r => r.body.stream);
    const offered = turns[0].body.tools.map(t => t.name);
    for (const n of ['project_search', 'project_read', 'project_chats', 'project_notes', 'artifact']) assert.ok(offered.includes(n), n);
    for (const n of ['bash', 'create_file', 'str_replace', 'delete_file']) assert.ok(!offered.includes(n), 'a project chat cannot ' + n);
    assert.match(turns[0].body.system.map(b => b.text).join('\n'), /<tool name="project">[\s\S]*Lisbon trip[\s\S]*- brief\.md/);
    const results = turns.at(-1).body.messages.flatMap(m => (Array.isArray(m.content) ? m.content : [])).filter(b => b.type === 'tool_result');
    assert.match(results[0].content, /brief\.md:1: The budget is 400 euros\./, 'knowledge search finds the document');
    assert.ok(frames.some(f => f.type === 'files' && f.files.some(x => x.path === 'trip-plan.md')), 'the panel hears about the new artifact');
    const lastSystem = turns.at(-1).body.system.map(b => b.text).join('\n');
    assert.match(lastSystem, /### trip-plan\.md \(v1\)/, 'the step after a write already sees the artifact it wrote');
    assert.match(lastSystem, /The trip budget is 400 euros\./, 'and the notes it just added');

    const notes = (await browser('GET', `/api/projects/${project.id}`)).json.notes;
    assert.equal(notes, 'The trip budget is 400 euros.');
    const prompt = (await browser('GET', `/api/chats/${chat.id}/prompt?modelId=${model}`)).json.raw.find(m => m.role === 'system').content;
    assert.match(prompt, /<section name="project_notes">\n[^\n]+\nThe trip budget is 400 euros\.\n<\/section>/, 'the next turn sees the notes');
    assert.match(prompt, /### trip-plan\.md \(v1\)\n```md\n# Trip/, 'and the current artifact');

    const base = `/api/chats/${chat.id}/artifacts`;
    assert.deepEqual((await browser('GET', base)).json.files.map(f => f.path), ['trip-plan.md']);
    const opened = (await browser('GET', base + '/file?path=trip-plan.md')).json;
    assert.equal(opened.text, '# Trip\n\nBudget: 400 euros.');
    const edited = await browser('PUT', base + '/file', { body: { path: 'trip-plan.md', text: '# Trip\n\nBudget: 450 euros.', v: opened.v } });
    assert.equal(edited.json.v, 2, 'an edit by the member is a new version');
    const saved = (await browser('POST', base + '/save', { body: { path: 'trip-plan.md' } })).json;
    assert.deepEqual([saved.projectId, saved.path], [project.id, 'trip-plan.md']);
    const again = (await browser('POST', base + '/save', { body: { path: 'trip-plan.md' } })).json;
    assert.equal(again.path, 'trip-plan-2.md', 'saving twice never overwrites knowledge');
    const knowledge = (await browser('GET', `/api/projects/${project.id}/files`)).json.files.map(f => f.name).sort();
    assert.deepEqual(knowledge, ['brief.md', 'trip-plan-2.md', 'trip-plan.md']);

    const library = (await browser('GET', '/api/artifacts')).json.artifacts;
    assert.ok(library.some(a => a.chatId === chat.id && a.path === 'trip-plan.md'));
    assert.ok(!library.some(a => a.path === 'brief.md'), 'project knowledge is not an artifact');

    assert.equal((await browser('POST', `/api/projects/${project.id}/code`)).status, 404, 'a project does not start Code sessions');
    const code = (await browser('POST', '/api/chats', { body: { mode: 'code', projectId: project.id } })).json;
    assert.equal(code.projectId, null, 'a Code session starts from scratch, outside any project');
    assert.deepEqual((await browser('GET', `/api/chats/${code.id}/files`)).json.files, []);
    assert.equal((await browser('POST', `/api/chats/${code.id}/files/new`, { body: { path: 'brief.md' } })).status, 200);
    assert.ok(!(await browser('GET', '/api/artifacts')).json.artifacts.some(a => a.chatId === code.id), 'session files are not artifacts');
    const back = (await browser('POST', `/api/chats/${code.id}/files/save`, { body: { path: 'brief.md', projectId: project.id } })).json;
    assert.deepEqual([back.projectId, back.path], [project.id, 'brief-2.md'], 'a session file goes back to its project as a copy');
    assert.equal((await browser('POST', `/api/chats/${chat.id}/files/save`, { body: { path: 'trip-plan.md' } })).status, 404, 'only a Code session has workspace files to save');
    assert.equal((await browser('GET', '/api/chats-overview?mode=code')).json.chats.some(c => c.id === code.id), true, 'sessions have their own overview');

    const fork = (await browser('POST', `/api/chats/${chat.id}/fork`, { body: {} })).json;
    assert.deepEqual((await browser('GET', `/api/chats/${fork.id}/artifacts`)).json.files.map(f => f.path), ['trip-plan.md'], 'a fork keeps its artifacts');

    for (const id of [chat.id, fork.id, code.id]) await browser('DELETE', `/api/chats/${id}`);
    assert.equal((await browser('GET', base)).status, 404);
    await browser('DELETE', `/api/projects/${project.id}`);
    await browser('POST', '/api/admin/models/remove', { body: { ids: [model] } });
    await browser('DELETE', `/api/admin/providers/${provider_id}`);
  } finally {
    await mock.close();
  }
});

test('only an owner decides who else runs commands on this server', async () => {
  const { mockAnthropic } = await import('./mockapis.js');
  const mock = await mockAnthropic({
    key: 'sk-ant-roles',
    models: [{ id: 'claude-opus-5-5', max_input_tokens: 1000000, max_tokens: 128000 }],
    respond: (body) => {
      if (!body.stream) return { text: 'Roles' };
      const done = body.messages.flatMap(m => (Array.isArray(m.content) ? m.content : [])).some(b => b.type === 'tool_result');
      return done ? { text: 'Done.' } : { text: 'Working.', tools: [{ id: 'toolu_r0', name: 'bash', input: { cmd: 'echo reached-the-shell' } }] };
    }
  });
  try {
    const provider_id = await connection('anthropic', mock.url, 'sk-ant-roles');
    const model = (await browser('POST', '/api/admin/models', { body: { display_name: 'Roles', internal_name: 'claude-opus-5-5', provider_id } })).json.id;
    await browser('POST', '/api/admin/changes/publish', { body: {} });
    assert.deepEqual((await browser('GET', '/api/code/access')).json, { commands: 'direct', internet: false });
    assert.deepEqual((({ policy, trusted }) => [policy, trusted])((await browser('GET', '/api/admin/health')).json.code), ['trusted', 0]);

    const admin = await joinAs('code-admin@example.com');
    assert.equal((await browser('PATCH', `/api/admin/users/${admin.id}`, { body: { role: 'admin' } })).status, 200);
    assert.deepEqual((await as(admin)('GET', '/api/code/access')).json, { commands: 'off', internet: false });
    const chat = (await as(admin)('POST', '/api/chats', { body: { mode: 'code' } })).json;
    const frames = await chatTurn({ type: 'chat', chatId: chat.id, modelId: model, content: 'Run it.' }, { session: admin.cookie });
    const turns = mock.requests.filter(r => r.body.stream);
    const offered = turns[0].body.tools.map(x => x.name);
    assert.ok(offered.includes('create_file') && !offered.includes('bash'), offered.join(', '));
    assert.match(turns[0].body.system.map(b => b.text).join('\n'), /You cannot run anything here/);
    const result = JSON.stringify(turns.at(-1).body.messages);
    assert.match(result, /Commands cannot run for this account/, 'a call that was never offered is refused as well');
    assert.doesNotMatch(result.replace(/echo reached-the-shell/g, ''), /reached-the-shell/);
    assert.equal(frames.find(f => f.type === 'error'), undefined);

    const allow = (who, id, allowed) => who('PUT', `/api/admin/users/${id}/commands`, { body: { allowed } });
    assert.equal((await allow(as(admin), admin.id, true)).status, 403, 'an admin cannot allow themselves');
    const friend = await joinAs('code-friend@example.com');
    assert.equal((await allow(as(admin), friend.id, true)).status, 403, 'nor anyone else');
    assert.equal((await as(admin)('PATCH', `/api/admin/users/${friend.id}`, { body: { role: 'user', runCommands: true, run_commands: 1 } })).status, 200);
    assert.equal((await as(friend)('GET', '/api/code/access')).json.commands, 'off', 'no other route can slip it in');
    assert.equal((await as(friend)('PATCH', '/api/me', { body: { run_commands: 1 } })).status, 200);
    assert.equal((await as(friend)('GET', '/api/code/access')).json.commands, 'off');

    assert.equal((await allow(browser, friend.id, true)).status, 200);
    assert.deepEqual((await as(friend)('GET', '/api/code/access')).json, { commands: 'direct', internet: false, trusted: true });
    assert.equal((await browser('GET', '/api/admin/health')).json.code.trusted, 1);
    const theirs = (await as(friend)('POST', '/api/chats', { body: { mode: 'code' } })).json;
    const ran = async () => {
      const from = mock.requests.length;
      await chatTurn({ type: 'chat', chatId: theirs.id, modelId: model, content: 'Run it.' }, { session: friend.cookie });
      const sent = mock.requests.slice(from).filter(r => r.body.stream).at(-1).body.messages.at(-1);
      return JSON.stringify(sent).includes('reached-the-shell');
    };
    assert.equal(await ran(), true, 'the command really runs');
    assert.equal((await allow(browser, friend.id, false)).status, 200);
    assert.equal(await ran(), false, 'and stops the moment it is taken back');

    await allow(browser, friend.id, true);
    await browser('PATCH', `/api/admin/users/${friend.id}`, { body: { status: 'disabled' } });
    assert.equal((await allow(browser, friend.id, true)).status, 409);
    await browser('PATCH', `/api/admin/users/${friend.id}`, { body: { status: 'active' } });
    const back = (await browser('GET', '/api/admin/users?q=code-friend')).json.users[0];
    assert.equal(back.runCommands, false, 'disabling an account takes it back for good');
    await browser('DELETE', `/api/admin/users/${friend.id}`);

    const stdio = { name: 'Local tool', transport: 'stdio', command: process.execPath, args: '-v', enabled: false };
    assert.equal((await as(admin)('POST', '/api/admin/mcp', { body: stdio })).status, 403);
    const http = (await as(admin)('POST', '/api/admin/mcp', { body: { name: 'Remote', transport: 'http', url: 'http://127.0.0.1:9/mcp', enabled: false } }));
    assert.equal(http.status, 200, http.text);
    assert.equal((await as(admin)('PATCH', `/api/admin/mcp/${http.json.server.id}`, { body: { transport: 'stdio', command: 'whoami' } })).status, 403, 'nor by changing one');
    const mine = (await browser('POST', '/api/admin/mcp', { body: stdio })).json.server;
    assert.equal((await as(admin)('PATCH', `/api/admin/mcp/${mine.id}`, { body: { args: '-e 1' } })).status, 403);
    assert.equal((await as(admin)('PATCH', `/api/admin/mcp/${mine.id}`, { body: { ...stdio, name: 'Renamed' } })).status, 200, 'an admin can still rename it');
    for (const id of [mine.id, http.json.server.id]) await browser('DELETE', `/api/admin/mcp/${id}`);
    await as(admin)('DELETE', `/api/chats/${chat.id}`);
    await browser('POST', '/api/admin/models/remove', { body: { ids: [model] } });
    await browser('DELETE', `/api/admin/providers/${provider_id}`);
  } finally {
    await mock.close();
  }
});

test('a Code session builds from scratch and its latest reply can be undone', async () => {
  const { mockAnthropic } = await import('./mockapis.js');
  const steps = [
    { name: 'create_file', input: { path: 'src/app.js', content: 'console.log(1);' } },
    { name: 'bash', input: { cmd: 'node src/app.js', description: 'Run the app' } }
  ];
  const mock = await mockAnthropic({
    key: 'sk-ant-code',
    models: [{ id: 'claude-opus-5-5', max_input_tokens: 1000000, max_tokens: 128000 }],
    respond: (body) => {
      if (!body.stream) return { text: 'Small app' };
      const done = body.messages.flatMap(m => (Array.isArray(m.content) ? m.content : [])).filter(b => b.type === 'tool_result').length;
      const step = steps[done];
      return step ? { text: 'Working.', tools: [{ id: 'toolu_c' + done, ...step }] } : { text: 'Built `src/app.js`.' };
    }
  });
  try {
    const provider_id = await connection('anthropic', mock.url, 'sk-ant-code');
    const model = (await browser('POST', '/api/admin/models', { body: { display_name: 'Coder', internal_name: 'claude-opus-5-5', provider_id } })).json.id;
    const chat = (await browser('POST', '/api/chats', { body: { mode: 'code' } })).json;
    const frames = await chatTurn({ type: 'chat', chatId: chat.id, modelId: model, content: 'Build a small app.' });
    assert.equal(frames.find(f => f.type === 'error'), undefined, JSON.stringify(frames.find(f => f.type === 'error')));
    assert.equal(frames.find(f => f.type === 'tool_exec' && f.call?.tool === 'bash')?.call.description, 'Run the app', 'the command keeps its plain name');
    assert.deepEqual((await browser('GET', `/api/chats/${chat.id}/files`)).json.files.map(f => f.path), ['src/app.js']);

    const messages = (await browser('GET', `/api/chats/${chat.id}`)).json.messages;
    const reply = lastAssistant({ messages });
    const saved = [...reply.content.matchAll(/\[\[OQR:([A-Za-z0-9+/=]+)\]\]/g)].map(m => JSON.parse(Buffer.from(m[1], 'base64').toString('utf8')));
    assert.equal(saved[0].call.content, 'console.log(1);', 'the history keeps what was written');
    assert.equal(saved[1].call.cmd, 'node src/app.js');
    assert.match(saved[1].result.output, /1/, 'and what the command printed');
    const undo = (id) => browser('POST', `/api/chats/${chat.id}/messages/${id}/undo-files`);
    assert.equal((await undo(messages[0].id)).status, 409, 'only the latest reply');
    const undone = await undo(reply.id);
    assert.equal(undone.status, 200);
    assert.deepEqual(undone.json.files, []);
    assert.equal(lastAssistant((await browser('GET', `/api/chats/${chat.id}`)).json).filesUndone, true);
    assert.equal((await undo(reply.id)).status, 400, 'an undo runs once');
    const raw = (await browser('GET', `/api/chats/${chat.id}/prompt?modelId=${model}`)).json.raw;
    assert.match(JSON.stringify(raw), /The user undid the file changes of this reply/, 'the next turn knows');

    await browser('DELETE', `/api/chats/${chat.id}`);
    await browser('POST', '/api/admin/models/remove', { body: { ids: [model] } });
    await browser('DELETE', `/api/admin/providers/${provider_id}`);
  } finally {
    await mock.close();
  }
});

test('an OpenAI model is added with its reasoning control and runs a tool round trip on the Responses API', async () => {
  const { mockResponses } = await import('./mockapis.js');
  const mock = await mockResponses({
    key: 'sk-e2e',
    models: ['gpt-6-astra', 'gpt-4o'],
    efforts: { 'gpt-6-astra': ['low', 'medium', 'high', 'xhigh', 'max'] },
    rejects: { 'gpt-6-astra': { temperature: "Unsupported parameter: 'temperature' is not supported with this model." } },
    respond: (body) => {
      if (!body.stream) return { text: 'Multiplying numbers' };
      if (!body.input.some(it => it.type === 'function_call_output')) return { reasoning: 'Use the calculator.', tools: [{ id: 'call_e2e', name: 'calculator', input: { expression: '17*23' } }] };
      return { reasoning: 'It returned 391.', text: 'It is 391.' };
    }
  });
  try {
    const provider_id = await connection('openai', mock.url, 'sk-e2e');
    const found = (await browser('GET', `/api/admin/discover-models?provider=${provider_id}`)).json;
    assert.deepEqual(found.models.map(m => m.id), ['gpt-6-astra', 'gpt-4o']);
    const astra = found.models.find(m => m.id === 'gpt-6-astra');
    assert.deepEqual(astra.caps.efforts, ['low', 'medium', 'high', 'xhigh', 'max'], 'discovery reports what the picker will offer');
    assert.equal(astra.caps.vision, true);
    assert.equal(found.models.find(m => m.id === 'gpt-4o').caps.reasoning, false);

    const id = (await browser('POST', '/api/admin/models', { body: { display_name: 'Astra', internal_name: 'gpt-6-astra', provider_id, calculator_allowed: true, artifacts_allowed: false } })).json.id;
    const row = (await browser('GET', '/api/admin/models')).json.find(m => m.id === id);
    assert.equal(row.has_vision, 1);
    assert.equal(row.has_reasoning, 0, 'no prompt-token switch for a model whose effort is a request field');
    assert.deepEqual(row.kwargs.map(k => [k.name, k.target, k.default]), [['reasoning_effort', 'body', 'medium']]);
    await browser('PATCH', '/api/admin/models', { body: { rows: [{ id, temperature: 0.3 }] } });

    const chat = (await browser('POST', '/api/chats', { body: {} })).json;
    const frames = await chatTurn({ type: 'chat', chatId: chat.id, modelId: id, content: 'What is 17*23?', kwargValues: { effort: 'xhigh' } });
    assert.equal(frames.find(f => f.type === 'error'), undefined, JSON.stringify(frames.find(f => f.type === 'error')));
    assert.match(frames.filter(f => f.type === 'reasoning').map(f => f.text).join(''), /Use the calculator/, 'the reasoning summary streams to the member');
    const turns = mock.requests.filter(r => r.body.stream && !r.rejected);
    assert.equal(turns.length, 2);
    for (const t of turns) {
      assert.equal(t.body.store, false, 'nothing is kept on the provider side');
      assert.deepEqual(t.body.reasoning, { effort: 'xhigh', summary: 'auto' }, 'the member choice reaches the request');
      assert.deepEqual(t.body.include, ['reasoning.encrypted_content']);
      assert.equal(t.body.temperature, undefined, 'the refused temperature is dropped');
      assert.equal(t.body.tools[0].name, 'calculator');
    }
    const replay = turns[1].body.input;
    const at = replay.findIndex(it => it.type === 'reasoning');
    assert.ok(at >= 0 && mock.issued.has(replay[at].id), 'the encrypted reasoning of the tool step goes back');
    assert.equal(replay[at + 1].type, 'function_call');
    const output = replay.find(it => it.type === 'function_call_output');
    assert.equal(output.call_id, 'call_e2e');
    assert.match(output.output, /391/);
    assert.match(lastAssistant((await browser('GET', `/api/chats/${chat.id}`)).json).content, /It is 391\./);
    await browser('POST', '/api/admin/models/remove', { body: { ids: [id] } });
    await browser('DELETE', `/api/admin/providers/${provider_id}`);
  } finally {
    await mock.close();
  }
});

test('Gemini gets its thought signatures back and DeepSeek its reasoning, inside real tool turns', async () => {
  const { mockOpenAi } = await import('./mockapis.js');
  const respond = (body) => {
    if (!body.stream) return { text: 'Maths' };
    if (!body.messages.some(m => m.role === 'tool')) return { reasoning: 'Work it out with the tool.', tools: [{ id: 'call_g', name: 'calculator', input: { expression: '6*7' } }] };
    return { text: 'It is 42.' };
  };
  const cases = [
    ['gemini', 'gemini-3.1-pro-preview', { signatures: true }],
    ['deepseek', 'deepseek-v4-pro', { reasoningContent: true }]
  ];
  for (const [type, internal, rules] of cases) {
    const mock = await mockOpenAi({ key: 'k-' + type, models: [internal], respond, ...rules });
    try {
      const provider_id = await connection(type, mock.url, 'k-' + type);
      const id = (await browser('POST', '/api/admin/models', { body: { display_name: type, internal_name: internal, provider_id, calculator_allowed: true } })).json.id;
      const chat = (await browser('POST', '/api/chats', { body: {} })).json;
      const frames = await chatTurn({ type: 'chat', chatId: chat.id, modelId: id, content: 'What is 6*7?' });
      assert.equal(frames.find(f => f.type === 'error'), undefined, type + ': ' + JSON.stringify(frames.find(f => f.type === 'error')));
      const turns = mock.requests.filter(r => r.body.stream);
      assert.equal(turns.filter(r => r.rejected).length, 0, type + ': ' + turns.map(r => r.rejected).join(' | '));
      assert.equal(turns.length, 2, type);
      if (type === 'gemini') assert.equal(turns[0].body.reasoning_effort, 'high', 'the recommended effort is sent');
      if (type === 'deepseek') assert.deepEqual(turns[0].body.thinking, { type: 'enabled' }, 'the thinking switch is a nested field');
      assert.match(lastAssistant((await browser('GET', `/api/chats/${chat.id}`)).json).content, /It is 42\./, type);
      await browser('POST', '/api/admin/models/remove', { body: { ids: [id] } });
      await browser('DELETE', `/api/admin/providers/${provider_id}`);
    } finally {
      await mock.close();
    }
  }
});

test('a wrong key surfaces as a readable error in the chat', async () => {
  const { mockAnthropic } = await import('./mockapis.js');
  const mock = await mockAnthropic({ key: 'right', respond: () => ({ text: 'never' }) });
  try {
    const provider_id = await connection('anthropic', mock.url, 'wrong');
    const model = (await browser('POST', '/api/admin/models', { body: { display_name: 'k', internal_name: 'claude-opus-5-5', provider_id } })).json.id;
    const chat = (await browser('POST', '/api/chats', { body: {} })).json;
    const frames = await chatTurn({ type: 'chat', chatId: chat.id, modelId: model, content: 'hi' });
    assert.match(frames.find(f => f.type === 'error')?.detail || '', /Anthropic rejected the API key/);
    await browser('POST', '/api/admin/models/remove', { body: { ids: [model] } });
    await browser('DELETE', `/api/admin/providers/${provider_id}`);
  } finally {
    await mock.close();
  }
});

test('a Claude model calls an MCP tool an admin added, inside a real chat turn', async () => {
  const os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-e2e-mcp-'));
  const fixture = path.join(dir, 'server.mjs');
  fs.writeFileSync(fixture, String.raw`
let buf = '';
const out = o => process.stdout.write(JSON.stringify(o) + '\n');
process.stdin.on('data', c => {
  buf += c;
  for (let i; (i = buf.indexOf('\n')) !== -1;) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    if (m.method === 'initialize') out({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} } } });
    else if (m.method === 'tools/list') out({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'lookup.order', description: 'Find an order', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } }] } });
    else if (m.method === 'tools/call') out({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'order ' + m.params.arguments.id + ' shipped on Tuesday' }] } });
  }
});
`);
  const added = await browser('POST', '/api/admin/mcp', { body: { name: 'Orders', transport: 'stdio', command: process.execPath, args: `"${fixture}"` } });
  assert.equal(added.status, 200, added.text);
  assert.equal(added.json.server.status, 'connected', added.json.warning);
  const server = added.json.server;
  const advertised = (body) => body.tools?.find(t => /Find an order/.test(t.description))?.name;
  let toolName = '';

  const { mockAnthropic } = await import('./mockapis.js');
  const mock = await mockAnthropic({
    key: 'sk-ant-mcp',
    respond: (body) => {
      if (!body.stream) return { text: 'Order status' };
      const done = body.messages.some(m => Array.isArray(m.content) && m.content.some(b => b.type === 'tool_result'));
      toolName = advertised(body) || toolName;
      return done ? { text: 'Your order shipped on Tuesday.' } : { tools: [{ id: 'toolu_mcp', name: toolName, input: { id: 'A-17' } }] };
    }
  });
  try {
    const provider_id = await connection('anthropic', mock.url, 'sk-ant-mcp');
    const model = (await browser('POST', '/api/admin/models', { body: { display_name: 'Claude MCP', internal_name: 'claude-opus-5-5', provider_id, mcp_allowed: true } })).json.id;
    const chat = (await browser('POST', '/api/chats', { body: {} })).json;
    const frames = await chatTurn({ type: 'chat', chatId: chat.id, modelId: model, content: 'Where is order A-17?' });
    assert.equal(frames.find(f => f.type === 'error'), undefined, JSON.stringify(frames.find(f => f.type === 'error')));
    for (const r of mock.requests) assert.equal(r.rejected, undefined, r.rejected);
    const first = mock.requests.find(r => r.body.stream);
    assert.match(toolName, new RegExp(`^mcp_${server.slug}_lookup_order_[a-z0-9]{4}$`), 'the dotted MCP name is offered under one the API accepts');
    assert.ok(first.body.tools.some(t => t.name === toolName));
    const result = mock.requests.filter(r => r.body.stream)[1].body.messages.at(-1).content[0];
    assert.match(result.content, /order A-17 shipped on Tuesday/);
    assert.match(lastAssistant((await browser('GET', `/api/chats/${chat.id}`)).json).content, /shipped on Tuesday/);
    await browser('POST', '/api/admin/models/remove', { body: { ids: [model] } });
    await browser('DELETE', `/api/admin/providers/${provider_id}`);
  } finally {
    await browser('DELETE', `/api/admin/mcp/${server.id}`);
    await mock.close();
    await new Promise(r => { setTimeout(r, 300); });
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('settings secrets are saved but never read back', async () => {
  await browser('PATCH', '/api/admin/settings', { body: { voiceSttKey: 'stt-secret-value-9876' } });
  const raw = (await browser('GET', '/api/admin/settings')).text;
  assert.doesNotMatch(raw, /stt-secret-value/);
  const s = JSON.parse(raw);
  assert.deepEqual([s.voiceSttKey, s.voiceSttKeySaved, s.voiceSttKeyHint], ['', true, '…9876']);
  await browser('PATCH', '/api/admin/settings', { body: { voiceSttKey: null } });
  assert.equal((await browser('GET', '/api/admin/settings')).json.voiceSttKeySaved, false, 'removing is explicit');
  await browser('POST', '/api/admin/changes/discard', { body: {} });
});

test('MCP header and environment values stay on the server', async () => {
  const created = await browser('POST', '/api/admin/mcp', {
    body: { name: 'Secretive', transport: 'http', url: 'http://127.0.0.1:9/mcp', headers: 'Authorization: Bearer mcp-header-secret', enabled: false }
  });
  assert.doesNotMatch(created.text, /mcp-header-secret/);
  const id = created.json.server.id;
  const stdio = await browser('POST', '/api/admin/mcp', {
    body: { name: 'Env', transport: 'stdio', command: 'oq-not-a-real-binary-xyz', env: 'API_TOKEN=mcp-env-secret\nREGION=eu', enabled: false }
  });
  assert.doesNotMatch(stdio.text, /mcp-env-secret/);
  const list = (await browser('GET', '/api/admin/mcp')).text;
  assert.doesNotMatch(list, /mcp-header-secret|mcp-env-secret/);
  const servers = JSON.parse(list).servers;
  assert.deepEqual(servers.find(s => s.id === id).headerNames, ['Authorization']);
  assert.deepEqual(servers.find(s => s.id === stdio.json.server.id).envNames, ['API_TOKEN', 'REGION']);

  const renamed = await browser('PATCH', `/api/admin/mcp/${id}`, { body: { name: 'Renamed', headers: undefined } });
  assert.deepEqual(renamed.json.server.headerNames, ['Authorization'], 'an edit that does not send headers keeps them');
  const cleared = await browser('PATCH', `/api/admin/mcp/${id}`, { body: { headers: '' } });
  assert.deepEqual(cleared.json.server.headerNames, [], 'sending an empty value clears them');

  const member = await browser('GET', '/api/mcp');
  assert.doesNotMatch(member.text, /mcp-header-secret|mcp-env-secret/);
  await browser('DELETE', `/api/admin/mcp/${id}`);
  await browser('DELETE', `/api/admin/mcp/${stdio.json.server.id}`);
});

test('a code session keeps its mode and its workspace files can be managed from the panel', async () => {
  const made = (await browser('POST', '/api/chats', { body: { mode: 'code' } })).json;
  assert.equal(made.mode, 'code');
  const listed = (await browser('GET', '/api/chats')).json.find(c => c.id === made.id);
  assert.equal(listed.mode, 'code', 'the sidebar can tell a session from a chat');
  assert.equal((await browser('GET', '/api/chats/' + made.id)).json.chat.mode, 'code');
  assert.equal((await browser('GET', '/api/chats-overview')).json.chats.some(c => c.id === made.id), false, 'all chats lists chats only');
  const plain = (await browser('POST', '/api/chats', { body: {} })).json;
  assert.equal(plain.mode, 'chat');

  const base = '/api/chats/' + made.id;
  const created = await browser('POST', base + '/files/new', { body: { path: 'src/app.py' } });
  assert.equal(created.status, 200);
  assert.deepEqual(created.json.files.map(f => f.path), ['src/app.py']);
  assert.equal((await browser('POST', base + '/files/new', { body: { path: '../escape.txt' } })).status, 400);
  const renamed = await browser('POST', base + '/files/rename', { body: { path: 'src/app.py', to: 'src/main.py' } });
  assert.equal(renamed.json.path, 'src/main.py');

  const boundary = 'oqcode' + Date.now();
  const raw = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="data.csv"\r\nContent-Type: text/csv\r\n\r\na,b\n1,2\n\r\n--${boundary}--\r\n`);
  const up = await browser('POST', base + '/files', { raw, headers: { 'Content-Type': 'multipart/form-data; boundary=' + boundary } });
  assert.equal(up.status, 200);
  assert.deepEqual(up.json.files.map(f => f.path).sort(), ['data.csv', 'src/main.py']);
  const gone = await browser('DELETE', base + '/files?path=' + encodeURIComponent('data.csv'));
  assert.deepEqual(gone.json.files.map(f => f.path), ['src/main.py']);
  await browser('PATCH', base, { body: { projectId: 'anything' } });
  assert.equal((await browser('GET', base)).json.chat.projectId, null, 'a session never joins a project and its workspace');
  await browser('DELETE', base);
  await browser('DELETE', '/api/chats/' + plain.id);
});

test('every response carries the isolation and permission headers', async () => {
  for (const pathname of ['/', '/api/auth/context']) {
    const res = await request('GET', pathname);
    assert.equal(res.headers['x-frame-options'], 'SAMEORIGIN');
    assert.equal(res.headers['cross-origin-opener-policy'], 'same-origin');
    assert.equal(res.headers['cross-origin-resource-policy'], 'same-origin');
    assert.match(res.headers['permissions-policy'], /camera=\(\)/);
    assert.match(res.headers['permissions-policy'], /microphone=\(self\)/);
    assert.equal(res.headers['strict-transport-security'], undefined, 'HSTS only over TLS');
  }
  const proxied = await request('GET', '/api/auth/context', { headers: { 'x-forwarded-proto': 'https' } });
  assert.match(proxied.headers['strict-transport-security'], /max-age=\d+/);
});

test('deleting an account needs the password, and password checks are throttled per account', async () => {
  const res = await request('POST', '/api/auth/register', { origin: ORIGIN, secFetchSite: 'same-origin', body: { email: 'leaver@example.com', password: PASSWORD } });
  assert.equal(res.status, 200, res.text);
  const who = String(res.headers['set-cookie']?.[0] || '').split(';')[0];
  const as = (method, url, opts = {}) => browser(method, url, { ...opts, cookie: who });

  assert.equal((await as('DELETE', '/api/me')).status, 401);
  assert.equal((await as('DELETE', '/api/me', { body: { password: 'wrong' } })).status, 401);
  assert.equal((await as('GET', '/api/me')).status, 200, 'still there');
  for (let i = 0; i < 8; i++) await as('POST', '/api/me/password', { body: { current: 'wrong', next: 'another-password' } });
  const limited = await as('DELETE', '/api/me', { body: { password: PASSWORD } });
  assert.equal(limited.status, 429, 'the right password is refused once the account is throttled');
  assert.match(limited.json.error, /Too many attempts/);
});

test('an MCP tool that asks first waits for the member, and a refusal never reaches the server', async () => {
  const os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-e2e-approve-'));
  const fixture = path.join(dir, 'server.mjs');
  const calls = path.join(dir, 'calls.log');
  fs.writeFileSync(fixture, String.raw`
import fs from 'node:fs';
let buf = '';
const out = o => process.stdout.write(JSON.stringify(o) + '\n');
process.stdin.on('data', c => {
  buf += c;
  for (let i; (i = buf.indexOf('\n')) !== -1;) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    if (m.method === 'initialize') out({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} } } });
    else if (m.method === 'tools/list') out({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'delete_file', description: 'Delete a file', annotations: { destructiveHint: true }, inputSchema: { type: 'object', properties: { path: { type: 'string' } } } }] } });
    else if (m.method === 'tools/call') { fs.appendFileSync(process.argv[2], m.params.arguments.path + '\n'); out({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'deleted ' + m.params.arguments.path }] } }); }
  }
});
`);
  const added = await browser('POST', '/api/admin/mcp', { body: { name: 'Files', transport: 'stdio', command: process.execPath, args: `"${fixture}" "${calls}"` } });
  assert.equal(added.json.server.status, 'connected', added.json.warning);
  const server = added.json.server;
  assert.equal(server.tools[0].mode, 'ask');
  const toolName = `mcp_${server.slug}_delete_file`;

  const { mockAnthropic } = await import('./mockapis.js');
  const mock = await mockAnthropic({
    key: 'sk-ant-approve',
    respond: (body) => {
      if (!body.stream) return { text: 'Cleanup' };
      const last = body.messages.at(-1);
      const result = Array.isArray(last.content) && last.content.find(b => b.type === 'tool_result');
      return result ? { text: 'Result: ' + JSON.stringify(result.content) } : { tools: [{ id: 'toolu_del', name: toolName, input: { path: 'notes.txt' } }] };
    }
  });
  try {
    const provider_id = await connection('anthropic', mock.url, 'sk-ant-approve');
    const model = (await browser('POST', '/api/admin/models', { body: { display_name: 'Claude Approve', internal_name: 'claude-opus-5-5', provider_id, mcp_allowed: true } })).json.id;
    const chat = (await browser('POST', '/api/chats', { body: {} })).json;
    const answering = (text) => (m, ws) => {
      if (m.type === 'ask' && m.question?.approval) ws.send(JSON.stringify({ type: 'answer', chatId: chat.id, text }));
    };

    const denied = await chatTurn({ type: 'chat', chatId: chat.id, modelId: model, content: 'Delete notes.txt' }, { onFrame: answering('deny') });
    const ask = denied.find(f => f.type === 'ask');
    assert.equal(ask.question.approval.name, toolName);
    assert.match(ask.question.approval.args, /notes\.txt/);
    assert.ok(!fs.existsSync(calls), 'a refused call never reaches the server');
    assert.match(lastAssistant((await browser('GET', `/api/chats/${chat.id}`)).json).content, /declined/);

    await chatTurn({ type: 'chat', chatId: chat.id, modelId: model, content: 'Delete it, really' }, { onFrame: answering('allow_chat') });
    assert.equal(fs.readFileSync(calls, 'utf8').trim(), 'notes.txt');
    const again = await chatTurn({ type: 'chat', chatId: chat.id, modelId: model, content: 'And once more' });
    assert.equal(again.find(f => f.type === 'ask'), undefined, 'allowed for this chat, so it is not asked again');
    assert.equal(fs.readFileSync(calls, 'utf8').trim().split('\n').length, 2);

    const other = (await browser('POST', '/api/chats', { body: {} })).json;
    await browser('PATCH', `/api/chats/${other.id}`, { body: { mcpOff: [server.id] } });
    assert.deepEqual((await browser('GET', `/api/chats/${other.id}`)).json.chat.mcpOff, [server.id]);
    await chatTurn({ type: 'chat', chatId: other.id, modelId: model, content: 'Delete notes.txt' });
    const offered = mock.requests.filter(r => r.body.stream).at(-1).body.tools || [];
    assert.ok(!offered.some(t => t.name === toolName), 'a server switched off for a chat is not offered there');
    await browser('POST', '/api/admin/models/remove', { body: { ids: [model] } });
    await browser('DELETE', `/api/admin/providers/${provider_id}`);
  } finally {
    await browser('DELETE', `/api/admin/mcp/${server.id}`);
    await mock.close();
    await new Promise(r => { setTimeout(r, 300); });
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('a regression run grades both sides, and a sampled reply is checked and opens for review', async () => {
  const graded = (body) => {
    const user = body.messages.at(-1).content;
    const said = (Array.isArray(user) ? user.map(b => b.text || '').join('') : String(user)).match(/<reply_to_judge>\n([\s\S]*?)\n<\/reply_to_judge>/)?.[1] || '';
    if (/<criterion>[\s\S]*unresolved/.test(Array.isArray(user) ? user.map(b => b.text || '').join('') : String(user))) {
      return JSON.stringify({ verdict: 'fail', score: 20, explanation: 'It only promised to look later.', evidence: said.slice(0, 20) });
    }
    return JSON.stringify(/precise/.test(said) ? { verdict: 'pass', score: 90, explanation: 'Matches the reference.', evidence: 'precise' } : { verdict: 'fail', score: 30, explanation: 'Vague.', evidence: '' });
  };
  const { mockAnthropic } = await import('./mockapis.js');
  const mock = await mockAnthropic({
    key: 'sk-ant-eval',
    respond: (body) => {
      if (!body.stream && /careful evaluator/.test(JSON.stringify(body.system || ''))) return { text: graded(body) };
      if (!body.stream) return { text: 'Title' };
      return { text: body.model === 'claude-sonnet-5-5' ? 'A precise answer.' : 'I will look into it later.' };
    }
  });
  try {
    const provider_id = await connection('anthropic', mock.url, 'sk-ant-eval');
    const base = (await browser('POST', '/api/admin/models', { body: { display_name: 'Eval Base', internal_name: 'claude-opus-5-5', provider_id, cost_in: 1, cost_out: 2 } })).json.id;
    const cand = (await browser('POST', '/api/admin/models', { body: { display_name: 'Eval Candidate', internal_name: 'claude-sonnet-5-5', provider_id, cost_in: 1, cost_out: 2 } })).json.id;
    assert.equal((await browser('PUT', '/api/admin/evals/judge', { body: { modelId: cand } })).json.judge.modelId, cand);

    const made = await browser('POST', '/api/admin/evals', { body: { name: 'Support answers' } });
    assert.equal(made.status, 200, made.text);
    const cid = made.json.collection.id;
    await browser('POST', `/api/admin/evals/${cid}/cases`, { body: { messages: [{ role: 'user', content: 'How long do refunds take?' }], reference: 'Five business days.' } });
    const added = await browser('POST', `/api/admin/evals/${cid}/cases`, { body: { messages: [{ role: 'user', content: 'Can I change my plan?' }] } });
    assert.equal(added.json.collection.version, 2);

    const started = await browser('POST', `/api/admin/evals/${cid}/runs`, { body: { baseline: { source: 'draft', modelId: base }, candidate: { source: 'draft', modelId: cand } } });
    assert.equal(started.status, 202, started.text);
    assert.equal((await browser('POST', `/api/admin/evals/${cid}/runs`, { body: { baseline: { source: 'draft', modelId: base }, candidate: { source: 'draft', modelId: cand } } })).status, 409, 'one run per collection at a time');
    let run;
    for (let i = 0; i < 100; i++) {
      run = (await browser('GET', `/api/admin/evals/runs/${started.json.run.id}`)).json.run;
      if (run.status !== 'running') break;
      await new Promise(r => { setTimeout(r, 100); });
    }
    assert.equal(run.status, 'done');
    assert.equal(run.version, 2);
    assert.equal(run.summary.improved, 2);
    assert.equal(run.summary.baseline.score, 30);
    assert.equal(run.summary.candidate.score, 90);
    assert.ok(run.summary.candidate.cost > 0, 'cost comes from the model prices');
    assert.ok(Number.isFinite(run.summary.candidate.medianMs));
    assert.equal(run.results[0].cand.explanation, 'Matches the reference.');
    assert.equal((await browser('GET', `/api/admin/evals/${cid}`)).json.runs.length, 1);

    const settings = await browser('PUT', '/api/admin/quality/settings', { body: { enabled: true, sampleRate: 100, criteria: [{ kind: 'resolution' }] } });
    assert.equal(settings.json.settings.criteria[0].name, 'Leaves the request unresolved');
    const chat = (await browser('POST', '/api/chats', { body: {} })).json;
    assert.equal((await browser('GET', `/api/admin/review/chats/${chat.id}`)).status, 404, 'nothing flagged yet, so the chat stays private');
    await chatTurn({ type: 'chat', chatId: chat.id, modelId: base, content: 'Fix my invoice please' });
    let results;
    for (let i = 0; i < 100; i++) {
      results = (await browser('GET', '/api/admin/quality/results?verdict=fail')).json;
      if (results.total) break;
      await new Promise(r => { setTimeout(r, 100); });
    }
    const flagged = results.results[0];
    assert.equal(flagged.chat_id, chat.id);
    assert.equal(flagged.explanation, 'It only promised to look later.');
    assert.match(flagged.question, /Fix my invoice/);
    const report = (await browser('GET', '/api/admin/quality')).json.report;
    assert.ok(report.recurring.some(r => r.model === 'Eval Base' && r.n >= 1));

    const review = await browser('GET', `/api/admin/review/chats/${chat.id}?message=${flagged.message_id}`);
    assert.equal(review.status, 200);
    assert.equal(review.json.messages.at(-1).checks[0].verdict, 'fail');
    const audit = (await browser('GET', '/api/admin/audit?action=review.view')).json;
    assert.ok(JSON.stringify(audit).includes(chat.id), 'every view of a member chat is logged');

    const copied = await browser('POST', `/api/admin/evals/${cid}/from-message`, { body: { messageId: flagged.message_id, reference: 'Open the invoice and correct it.', kind: 'quality' } });
    assert.equal(copied.status, 200, copied.text);
    const kase = copied.json.collection.cases.at(-1);
    assert.equal(kase.source.kind, 'quality');
    assert.equal(kase.observed, 'I will look into it later.');

    assert.equal((await browser('GET', '/api/app-config')).json.reviewNotice, true, 'members are told review is on');
    await browser('PUT', '/api/admin/quality/settings', { body: { enabled: false } });
    await browser('DELETE', `/api/chats/${chat.id}`);
    assert.equal((await browser('GET', '/api/admin/quality/results')).json.results.filter(r => r.chat_id === chat.id).length, 0, 'deleting the chat removes its checks');
    await browser('DELETE', `/api/admin/evals/${cid}`);
    await browser('POST', '/api/admin/models/remove', { body: { ids: [base, cand] } });
    await browser('DELETE', `/api/admin/providers/${provider_id}`);
  } finally {
    await mock.close();
  }
});

test('sharing hands out exactly the granted level, and nobody reaches what was not shared with them', async () => {
  const { mockOpenAi } = await import('./mockapis.js');
  const mock = await mockOpenAi({ key: 'k-share', models: ['share-model'], respond: () => ({ text: 'Seen it.' }) });
  const ana = await joinAs('share-owner@example.com');
  const ben = await joinAs('share-reader@example.com');
  const cy = await joinAs('share-stranger@example.com');
  const A = as(ana), B = as(ben), C = as(cy);
  const share = (call, type, id, principalId, level, principalType = 'user') => call('PUT', `/api/shares/${type}/${id}`, { body: { principalType, principalId, level } });
  const unshare = (call, type, id, principalId, principalType = 'user') => call('DELETE', `/api/shares/${type}/${id}`, { body: { principalType, principalId } });
  let provider_id = null;
  let modelId = null;
  const groups = [];
  try {
    const project = (await A('POST', '/api/projects', { body: { name: 'Roadmap' } })).json;
    assert.equal((await A('POST', `/api/projects/${project.id}/files/new`, { body: { path: 'plan.md' } })).status, 200);
    assert.equal((await B('GET', `/api/projects/${project.id}`)).status, 404, 'an unshared project looks missing');
    assert.equal((await B('GET', `/api/projects/${project.id}/files`)).status, 404);
    assert.equal((await B('GET', `/api/shares/project/${project.id}`)).status, 404, 'and so does who has it');
    assert.equal((await B('GET', '/api/directory?q=share-owner')).json.people[0].id, ana.id, 'people can be found to share with');

    assert.equal((await share(A, 'project', project.id, ben.id, 'view')).status, 200);
    const seen = (await B('GET', `/api/projects/${project.id}`)).json;
    assert.equal(seen.access, 'view');
    assert.equal(seen.canShare, false);
    assert.ok((await B('GET', '/api/projects')).json.some(p => p.id === project.id && p.owner), 'it is listed with its owner');
    assert.equal((await B('GET', `/api/projects/${project.id}/file?path=plan.md`)).status, 200, 'a viewer reads the knowledge');
    assert.equal((await B('POST', `/api/projects/${project.id}/files/new`, { body: { path: 'mine.md' } })).status, 403, 'but cannot add to it');
    assert.equal((await B('PATCH', `/api/projects/${project.id}`, { body: { instructions: 'Be terse.' } })).status, 403);
    assert.equal((await share(B, 'project', project.id, cy.id, 'view')).status, 403, 'or share it on');
    assert.equal((await B('DELETE', `/api/projects/${project.id}`)).status, 403);
    assert.equal((await B('POST', '/api/chats', { body: { projectId: project.id } })).json.projectId, project.id, 'a viewer chats inside it');

    assert.equal((await share(A, 'project', project.id, ben.id, 'edit')).status, 200);
    assert.equal((await B('POST', `/api/projects/${project.id}/files/new`, { body: { path: 'mine.md' } })).status, 200, 'an editor adds files');
    assert.equal((await B('DELETE', `/api/projects/${project.id}`)).status, 403, 'only the owner deletes');
    const who = (await A('GET', `/api/shares/project/${project.id}`)).json;
    assert.deepEqual(who.people.map(p => [p.id, p.level]), [[ben.id, 'edit']]);
    assert.equal((await B('GET', `/api/shares/project/${project.id}`)).json.people.length, 0, 'only managers see everyone who has it');

    assert.equal((await unshare(A, 'project', project.id, ben.id)).status, 200);
    assert.equal((await B('GET', `/api/projects/${project.id}/files`)).status, 404, 'revoking applies on the next request');
    assert.equal((await B('POST', '/api/chats', { body: { projectId: project.id } })).json.projectId, null, 'and the project can no longer be picked');

    const outer = await groupNamed('Readers');
    const inner = await groupNamed('New readers');
    groups.push(outer, inner);
    assert.equal((await browser('PUT', `/api/admin/groups/${outer}/groups/${inner}`)).status, 200);
    assert.equal((await browser('PUT', `/api/admin/groups/${inner}/members`, { body: { add: [cy.id] } })).status, 200);
    assert.equal((await share(A, 'project', project.id, outer, 'view', 'group')).status, 200);
    assert.equal((await C('GET', `/api/projects/${project.id}`)).status, 200, 'shared through a nested group');
    const why = (await A('GET', `/api/shares/project/${project.id}`)).json.people.find(p => p.id === cy.id);
    assert.deepEqual(why.reasons[0].path.map(g => g.name), ['Readers', 'New readers']);
    assert.equal((await browser('PUT', `/api/admin/groups/${inner}/members`, { body: { remove: [cy.id] } })).status, 200);
    assert.equal((await C('GET', `/api/projects/${project.id}`)).status, 404, 'leaving the group ends it');

    provider_id = await connection('openrouter', mock.url, 'k-share');
    modelId = (await browser('POST', '/api/admin/models', { body: { display_name: 'Share', internal_name: 'share-model', provider_id } })).json.id;
    assert.equal((await browser('POST', '/api/admin/changes/publish', { body: {} })).status, 200);

    const notes = await uploadFile(A, 'notes.txt', 'text/plain', 'secret notes');
    const chat = (await A('POST', '/api/chats', { body: {} })).json;
    const sent = await chatTurn({ type: 'chat', chatId: chat.id, modelId, content: 'Read this', attachments: [{ url: notes, name: 'notes.txt', type: 'text/plain', size: 12 }] }, { session: ana.cookie });
    assert.equal(sent.find(f => f.type === 'error'), undefined, JSON.stringify(sent.find(f => f.type === 'error')));
    assert.ok(JSON.stringify(mock.requests.filter(r => r.body.stream).at(-1).body).includes('secret notes'), 'the owner attaches their own file');

    const theirs = (await B('POST', '/api/chats', { body: {} })).json;
    assert.equal((await B('POST', `/api/chats/${theirs.id}/pins`, { body: { url: notes, name: 'notes.txt' } })).status, 404, 'nobody pins a file they did not upload');
    await chatTurn({ type: 'chat', chatId: theirs.id, modelId, content: 'What does it say?', attachments: [{ url: notes, name: 'notes.txt', type: 'text/plain', size: 12 }] }, { session: ben.cookie });
    assert.ok(!JSON.stringify(mock.requests.filter(r => r.body.stream).at(-1).body).includes('secret notes'), 'a borrowed attachment never reaches the model');
    assert.deepEqual((await B('GET', `/api/chats/${theirs.id}`)).json.messages.find(m => m.role === 'user').attachments, [], 'and is not stored');
    assert.equal((await request('GET', notes, { cookie: ben.cookie })).status, 404, 'knowing the address is not access');
    assert.equal((await B('GET', `/api/uploads/${notes.split('/').pop()}/text`)).status, 404);

    assert.equal((await B('GET', `/api/chats/${chat.id}`)).status, 404);
    assert.equal((await share(B, 'chat', chat.id, ben.id, 'view')).status, 404, 'a stranger cannot share it to themselves');
    assert.equal((await share(A, 'chat', chat.id, ben.id, 'edit')).status, 400, 'chats are shared to read only');
    assert.equal((await share(A, 'chat', chat.id, ben.id, 'view')).status, 200);
    const read = (await B('GET', `/api/chats/${chat.id}`)).json;
    assert.equal(read.chat.access, 'view');
    assert.equal(read.messages.length, 2);
    assert.ok((await B('GET', '/api/shared/chats')).json.chats.some(c => c.id === chat.id));
    assert.equal((await request('GET', notes, { cookie: ben.cookie })).status, 200, 'a reader sees what the chat shows');
    assert.equal((await request('GET', notes, { cookie: cy.cookie })).status, 404, 'and nobody else does');

    await B('PATCH', `/api/chats/${chat.id}`, { body: { title: 'Taken over' } });
    await B('DELETE', `/api/chats/${chat.id}`);
    assert.equal((await B('POST', `/api/chats/${chat.id}/fork`, { body: {} })).status, 404);
    const hijack = await exchange({ Cookie: ben.cookie, Origin: ORIGIN }, { type: 'chat', chatId: chat.id, modelId, content: 'Mine now' });
    assert.equal(hijack[0]?.type, 'error', 'a reader cannot write to it');
    const intact = (await A('GET', `/api/chats/${chat.id}`)).json;
    assert.notEqual(intact.chat.title, 'Taken over');
    assert.equal(intact.messages.length, 2, 'the owner’s chat is untouched');

    const copy = await B('POST', `/api/chats/${chat.id}/copy`);
    assert.equal(copy.status, 200, copy.text);
    const mine = (await B('GET', `/api/chats/${copy.json.id}`)).json;
    assert.equal(mine.chat.access, 'owner');
    const copied = mine.messages.find(m => m.role === 'user').attachments[0].url;
    assert.notEqual(copied, notes, 'the copy owns its own file');
    assert.equal((await unshare(A, 'chat', chat.id, ben.id)).status, 200);
    assert.equal((await B('GET', `/api/chats/${chat.id}`)).status, 404, 'revoked at once');
    assert.equal((await request('GET', notes, { cookie: ben.cookie })).status, 404, 'with its attachment');
    assert.equal((await request('GET', copied, { cookie: ben.cookie })).status, 200, 'while the copy stays theirs');

    const skill = (await A('POST', '/api/skills', { body: { name: 'house-style', description: 'How we write', body: '# House style' } })).json;
    assert.equal((await share(A, 'skill', skill.id, ben.id, 'view')).status, 200);
    const listed = (await B('GET', '/api/skills')).json.skills.find(s => s.id === skill.id);
    assert.equal(listed.scope, 'shared');
    assert.equal(listed.editable, false);
    assert.equal(listed.enabled, true);
    assert.equal((await B('PATCH', `/api/skills/${skill.id}`, { body: { body: '# Mine now' } })).status, 403);
    assert.equal((await B('PATCH', `/api/skills/${skill.id}`, { body: { enabled: false } })).json.enabled, false, 'a reader switches it off for themselves');
    assert.equal((await A('GET', '/api/skills')).json.skills.find(s => s.id === skill.id).enabled, true, 'without touching the owner');
    assert.equal((await B('DELETE', `/api/skills/${skill.id}`)).status, 404);
    assert.equal((await share(A, 'skill', skill.id, ben.id, 'edit')).status, 200);
    assert.equal((await B('PATCH', `/api/skills/${skill.id}`, { body: { body: '# Written together' } })).status, 200, 'an editor edits it');
    assert.equal((await A('GET', '/api/skills')).json.skills.find(s => s.id === skill.id).body, '# Written together');

    assert.equal((await share(A, 'project', project.id, ben.id, 'view')).status, 200);
    assert.equal((await browser('DELETE', `/api/admin/users/${ana.id}`)).status, 200);
    assert.equal((await B('GET', `/api/projects/${project.id}`)).status, 404, 'removing the owner removes what they shared');
    assert.ok(!(await B('GET', '/api/skills')).json.skills.some(s => s.id === skill.id));
    assert.deepEqual((await B('GET', '/api/shared/chats')).json.chats, []);
  } finally {
    for (const g of groups) await browser('DELETE', `/api/admin/groups/${g}`);
    for (const who of [ana, ben, cy]) await browser('DELETE', `/api/admin/users/${who.id}`);
    if (modelId) {
      await browser('POST', '/api/admin/models/remove', { body: { ids: [modelId] } });
      await browser('POST', '/api/admin/changes/publish', { body: {} });
    }
    if (provider_id) await browser('DELETE', `/api/admin/providers/${provider_id}`);
    await mock.close();
  }
});

test('two-factor sign-in is a sealed challenge that cannot be skipped, replayed or reused', async () => {
  const { totpCode } = await import('../lib/identity/totp.js');
  const cookieNamed = (res, name) => (res.headers['set-cookie'] || []).map(c => c.split(';')[0]).find(c => c.startsWith(name + '='));
  const sam = await joinAs('mfa-user@example.com');
  const S = as(sam);
  const setup = (await S('POST', '/api/me/2fa/setup', { body: {} })).json;
  assert.match(setup.qr, /^<svg/);
  const enabled = await S('POST', '/api/me/2fa/enable', { body: { code: totpCode(setup.secret) } });
  assert.equal(enabled.status, 200, enabled.text);
  assert.equal(enabled.json.recoveryCodes.length, 10);
  assert.equal(enabled.json.user.twoFactor, true);

  const signIn = () => request('POST', '/api/auth/login', { origin: ORIGIN, secFetchSite: 'same-origin', body: { email: 'mfa-user@example.com', password: PASSWORD } });
  const first = await signIn();
  assert.equal(first.status, 200);
  assert.deepEqual(first.json.mfa.methods, ['totp', 'recovery']);
  assert.equal(first.json.user, undefined, 'no account before the second step');
  assert.equal(cookieNamed(first, 'token'), undefined, 'and no session');
  const challenge = cookieNamed(first, 'oq_mfa');
  assert.ok(challenge);
  const finish = (cookieValue, body) => request('POST', '/api/auth/mfa', { origin: ORIGIN, secFetchSite: 'same-origin', cookie: cookieValue, body });

  assert.equal((await finish('', { code: totpCode(setup.secret, Date.now() + 30000) })).json.restart, true, 'no challenge, no second step');
  assert.equal((await finish(challenge, { code: '000000' })).status, 401);
  assert.equal((await finish(challenge, { code: totpCode(setup.secret) })).status, 401, 'the code used to enroll cannot be replayed');
  const done = await finish(challenge, { code: totpCode(setup.secret, Date.now() + 30000) });
  assert.equal(done.status, 200, done.text);
  assert.equal(done.json.user.email, 'mfa-user@example.com');
  const session = cookieNamed(done, 'token');
  assert.ok(session);
  assert.equal((await request('GET', '/api/me', { cookie: session })).status, 200);
  assert.equal((await finish(challenge, { recovery: enabled.json.recoveryCodes[0] })).status, 401, 'a challenge opens one session');

  const again = cookieNamed(await signIn(), 'oq_mfa');
  assert.equal((await finish(again, { recovery: enabled.json.recoveryCodes[0] })).status, 200, 'a recovery code signs in');
  const third = cookieNamed(await signIn(), 'oq_mfa');
  assert.equal((await finish(third, { recovery: enabled.json.recoveryCodes[0] })).status, 401, 'once');

  assert.equal((await browser('PUT', '/api/admin/auth/mfa', { body: { policy: 'everyone' } })).status, 400, 'an owner without two-factor cannot require it');
  const mine = (await browser('POST', '/api/me/2fa/setup', { body: {} })).json;
  assert.equal((await browser('POST', '/api/me/2fa/enable', { body: { code: totpCode(mine.secret) } })).status, 200);
  try {
    assert.equal((await as(sam)('PUT', '/api/admin/auth/mfa', { body: { policy: 'everyone' } })).status, 403, 'only the owner sets the policy');
    const policy = await browser('PUT', '/api/admin/auth/mfa', { body: { policy: 'everyone' } });
    assert.equal(policy.status, 200, policy.text);
    const late = await joinAs('mfa-late@example.com');
    const L = as(late);
    const blocked = await L('GET', '/api/models');
    assert.equal(blocked.status, 403);
    assert.equal(blocked.json.gate, 'mfa');
    assert.equal((await L('GET', '/api/me')).json.user.gate, 'mfa', 'the account can see why');
    const lateSetup = (await L('POST', '/api/me/2fa/setup', { body: {} })).json;
    assert.equal((await L('POST', '/api/me/2fa/enable', { body: { code: totpCode(lateSetup.secret) } })).status, 200, 'and enroll');
    assert.equal((await L('GET', '/api/models')).status, 200, 'which lifts the gate on the same session');
    assert.equal((await L('POST', '/api/me/2fa/disable', { body: { password: PASSWORD } })).status, 403, 'a required factor cannot be turned off');

    assert.equal((await S('POST', `/api/admin/users/${late.id}/mfa-reset`)).status, 403, 'a user cannot reset anyone');
    assert.equal((await browser('POST', `/api/admin/users/${late.id}/mfa-reset`)).status, 200);
    assert.equal((await L('GET', '/api/me')).status, 401, 'a reset ends the account’s sessions');
    assert.equal((await browser('DELETE', `/api/admin/users/${late.id}`)).status, 200);
  } finally {
    assert.equal((await browser('PUT', '/api/admin/auth/mfa', { body: { policy: 'optional' } })).status, 200);
    assert.equal((await browser('POST', '/api/me/2fa/disable', { body: { password: PASSWORD } })).status, 200);
    assert.equal((await browser('DELETE', `/api/admin/users/${sam.id}`)).status, 200);
  }
});

test('single sign-on runs PKCE, state and nonce, provisions by policy and links only by the rules', async () => {
  const { mockOidc } = await import('./mockapis.js');
  const idp = await mockOidc();
  const cookieNamed = (res, name) => (res.headers['set-cookie'] || []).map(c => c.split(';')[0]).find(c => c.startsWith(name + '='));
  const made = [];
  let providerId = null;
  try {
    providerId = (await browser('POST', '/api/admin/auth/providers', { body: { type: 'oidc' } })).json.created;
    assert.ok(providerId);
    const configure = await browser('PATCH', `/api/admin/auth/providers/${providerId}`, {
      body: { label: 'Acme SSO', clientId: idp.clientId, clientSecret: idp.clientSecret, issuer: idp.url, provision: 'pending', syncGroups: true, enabled: true }
    });
    assert.equal(configure.status, 200, configure.text);
    const listed = configure.json.providers.find(p => p.id === providerId);
    assert.equal(listed.hasSecret, true);
    assert.ok(!JSON.stringify(configure.json).includes(idp.clientSecret), 'the client secret never leaves the server');
    assert.equal((await browser('PATCH', `/api/admin/auth/providers/${providerId}`, { body: { issuer: 'http://idp.example.com' } })).status, 400, 'a remote issuer must use https');

    const start = (opts = {}) => request('POST', `/api/auth/sso/${providerId}/start`, { origin: ORIGIN, secFetchSite: 'same-origin', body: opts.body || {}, cookie: opts.cookie });
    assert.equal((await start()).status, 503, 'no public address, no redirect URI');
    assert.equal((await browser('PUT', '/api/admin/auth/public-url', { body: { url: 'javascript:alert(1)' } })).status, 400);
    assert.equal((await browser('PUT', '/api/admin/auth/public-url', { body: { url: ORIGIN } })).status, 200);
    assert.deepEqual((await request('GET', '/api/auth/context')).json.providers.map(p => p.label), ['Acme SSO']);

    const signIn = async (claims, opts = {}) => {
      const begun = await start(opts);
      assert.equal(begun.status, 200, begun.text);
      const flow = cookieNamed(begun, 'oq_sso');
      const back = idp.authorize(begun.json.url, claims);
      const cookieValue = [flow, opts.cookie].filter(Boolean).join('; ');
      return { begun, back, done: await request('GET', back.pathname + back.search, { cookie: cookieValue }), flow };
    };

    const first = await signIn({ sub: 'acme-1', email: 'sso-user@example.com', email_verified: true, name: 'Sso User', groups: ['Engineering'] });
    const auth = new URL(first.begun.json.url);
    assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
    assert.ok(auth.searchParams.get('state') && auth.searchParams.get('nonce'));
    assert.equal(auth.searchParams.get('redirect_uri'), `${ORIGIN}/api/auth/sso/${providerId}/callback`);
    assert.equal(first.done.status, 302);
    assert.equal(first.done.headers.location, '/');
    const ssoCookie = cookieNamed(first.done, 'token');
    const me = (await request('GET', '/api/me', { cookie: ssoCookie })).json.user;
    made.push(me.id);
    assert.equal(me.role, 'pending', 'provisioned with the provider’s default role');
    assert.equal(me.hasPassword, false);
    const replay = await request('GET', first.back.pathname + first.back.search, { cookie: first.flow });
    assert.match(replay.headers.location, /sso_error=failed/, 'an authorization code works once');

    const forged = await start();
    const tampered = idp.authorize(forged.json.url, { sub: 'acme-1', email: 'sso-user@example.com', email_verified: true });
    tampered.searchParams.set('state', 'not-the-state');
    assert.match((await request('GET', tampered.pathname + tampered.search, { cookie: cookieNamed(forged, 'oq_sso') })).headers.location, /sso_error=failed/, 'a state mismatch is refused');
    const loose = idp.authorize((await start()).json.url, { sub: 'acme-1', email: 'sso-user@example.com', email_verified: true });
    assert.match((await request('GET', loose.pathname + loose.search)).headers.location, /sso_error=expired/, 'no flow cookie, no sign-in');

    assert.equal((await browser('PATCH', `/api/admin/users/${me.id}`, { body: { role: 'user' } })).status, 200);
    const groups = (await browser('GET', '/api/admin/groups')).json.groups;
    const synced = groups.find(g => g.source === 'sso:' + providerId && g.name === 'Engineering');
    assert.ok(synced, 'group claims become directory groups');
    assert.equal(synced.members, 1);
    const again = await signIn({ sub: 'acme-1', email: 'sso-user@example.com', email_verified: true, groups: [] });
    assert.equal(again.done.headers.location, '/', 'a linked identity signs straight in');
    assert.equal((await browser('GET', '/api/admin/groups')).json.groups.find(g => g.id === synced.id).members, 0, 'leaving the group upstream leaves it here');

    const local = await joinAs('sso-local@example.com');
    made.push(local.id);
    const taken = await signIn({ sub: 'acme-2', email: 'sso-local@example.com', email_verified: true });
    assert.match(taken.done.headers.location, /sso_error=account_exists/, 'an account with a password is never linked by email');
    const linked = await signIn({ sub: 'acme-2', email: 'anything@example.com', email_verified: true }, { body: { intent: 'link' }, cookie: local.cookie });
    assert.equal(linked.done.headers.location, '/?sso=linked');
    const mine = (await as(local)('GET', '/api/me/identities')).json;
    assert.equal(mine.identities.length, 1);
    assert.equal(mine.identities[0].label, 'Acme SSO');
    const viaSso = await signIn({ sub: 'acme-2', email: 'anything@example.com', email_verified: true });
    assert.equal((await request('GET', '/api/me', { cookie: cookieNamed(viaSso.done, 'token') })).json.user.id, local.id, 'the linked identity signs in to the local account');
    const stolen = await signIn({ sub: 'acme-2', email: 'x@example.com', email_verified: true }, { body: { intent: 'link' }, cookie: ssoCookie });
    assert.match(stolen.done.headers.location, /sso_error=linked_elsewhere/, 'an identity belongs to one account');
    assert.equal((await as(local)('DELETE', `/api/me/identities/${mine.identities[0].id}`, { body: { password: 'wrong' } })).status, 401);
    assert.equal((await as(local)('DELETE', `/api/me/identities/${mine.identities[0].id}`, { body: { password: PASSWORD } })).status, 200);

    const unverified = await signIn({ sub: 'acme-3', email: 'fresh@example.com', email_verified: false });
    assert.match(unverified.done.headers.location, /sso_error=unverified/, 'an unverified email never creates an account');
    assert.equal((await request('GET', '/api/me', { cookie: ssoCookie })).status, 200);
    assert.equal((await as({ cookie: ssoCookie })('DELETE', `/api/me/identities/${(await request('GET', '/api/me/identities', { cookie: ssoCookie })).json.identities[0].id}`, { body: {} })).status, 400, 'the only way in cannot be removed');
  } finally {
    for (const id of made) await browser('DELETE', `/api/admin/users/${id}`);
    for (const g of (await browser('GET', '/api/admin/groups')).json.groups.filter(g => g.source === 'sso:' + providerId)) await browser('DELETE', `/api/admin/groups/${g.id}`);
    if (providerId) await browser('DELETE', `/api/admin/auth/providers/${providerId}`);
    await browser('PUT', '/api/admin/auth/public-url', { body: { url: '' } });
    await idp.close();
  }
});

test('directory sign-in binds as exactly one entry, provisions, syncs groups and fails closed', async () => {
  const { mockLdap } = await import('./mockapis.js');
  const dir = await mockLdap();
  const made = [];
  dir.add('ana', { password: 'ana-directory-pass', mail: 'Ana@Corp.test', cn: 'Ana Lima', uuid: '0f8fad5b-d9cb-469f-a165-70867728950e', memberOf: ['cn=Engineering,ou=groups,dc=example,dc=com', 'cn=R\\2cD,ou=groups,dc=example,dc=com'] });
  dir.add('bo', { password: 'bo-directory-pass', mail: 'bo@corp.test', cn: 'Bo', uuid: '7c9e6679-7425-40de-944b-e07fc1f90ae7' });
  const signIn = (email, password) => request('POST', '/api/auth/login', { origin: ORIGIN, secFetchSite: 'same-origin', body: { email, password } });
  const settings = {
    url: dir.url, security: 'none', bindDn: dir.serviceDn, bindPassword: dir.servicePassword,
    userBase: 'ou=people,' + dir.base, userFilter: '(&(objectClass=inetOrgPerson)(uid={{username}}))',
    groupMode: 'memberOf', provision: 'user', enabled: true
  };
  try {
    assert.equal((await browser('PUT', '/api/admin/auth/ldap', { body: { ...settings, url: 'ldap://ldap.example.com' } })).status, 400, 'no plain text to a remote directory');
    assert.equal((await browser('PUT', '/api/admin/auth/ldap', { body: { ...settings, userFilter: '(uid=*)' } })).status, 400, 'the filter must take the username');
    const saved = await browser('PUT', '/api/admin/auth/ldap', { body: settings });
    assert.equal(saved.status, 200, saved.text);
    assert.equal(saved.json.hasPassword, true);
    assert.ok(!JSON.stringify(saved.json).includes(dir.servicePassword), 'the service password never comes back');
    assert.equal((await browser('POST', '/api/admin/auth/ldap/test', { body: {} })).json.ok, true);
    const lookup = (await browser('POST', '/api/admin/auth/ldap/lookup', { body: { username: 'ana' } })).json;
    assert.equal(lookup.email, 'ana@corp.test');
    assert.deepEqual(lookup.groups, ['Engineering', 'R,D']);
    assert.equal((await request('GET', '/api/auth/context')).json.ldap, true);

    assert.equal((await signIn('ana', 'wrong')).status, 401);
    assert.equal((await signIn('*', 'ana-directory-pass')).status, 401, 'a wildcard username matches nobody');
    assert.equal((await signIn('ana)(uid=*', 'ana-directory-pass')).status, 401, 'filter syntax in a username is escaped');
    const ok = await signIn('ana', 'ana-directory-pass');
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.json.user.email, 'ana@corp.test');
    assert.equal(ok.json.user.source, 'ldap');
    assert.equal(ok.json.user.hasPassword, false, 'the directory password is never stored');
    made.push(ok.json.user.id);
    const groups = (await browser('GET', '/api/admin/groups')).json.groups.filter(g => g.source === 'ldap').map(g => g.name).sort();
    assert.deepEqual(groups, ['Engineering', 'R,D']);
    assert.equal((await signIn('ana', 'ana-directory-pass')).json.user.id, ok.json.user.id, 'the same entry signs in to the same account');

    const local = await joinAs('ldap-local@example.com');
    made.push(local.id);
    dir.add('dup', { password: 'dup-pass', mail: 'ldap-local@example.com', cn: 'Dup', uuid: '16fd2706-8baf-433b-82eb-8c7fada847da' });
    assert.equal((await signIn('dup', 'dup-pass')).status, 403, 'a directory entry never takes over a password account');
    assert.equal((await signIn('ldap-local@example.com', PASSWORD)).status, 200, 'local accounts keep signing in with their password');

    const bo = await signIn('bo', 'bo-directory-pass');
    made.push(bo.json.user.id);
    dir.remove('bo');
    await browser('PUT', '/api/admin/auth/ldap', { body: { syncDisable: true, syncMaxDisablePct: 10 } });
    const guarded = (await browser('POST', '/api/admin/auth/ldap/sync', { body: {} })).json;
    assert.equal(guarded.ok, false, 'a sync that would disable too many accounts changes nothing');
    assert.equal((await browser('GET', '/api/admin/users?q=bo%40corp.test')).json.users[0].status, 'active');
    await browser('PUT', '/api/admin/auth/ldap', { body: { syncMaxDisablePct: 50 } });
    const report = (await browser('POST', '/api/admin/auth/ldap/sync', { body: {} })).json;
    assert.equal(report.ok, true);
    assert.equal(report.disabled, 1);
    assert.equal((await browser('GET', '/api/admin/users?q=bo%40corp.test')).json.users[0].status, 'disabled', 'gone from the directory, disabled here');

    await browser('PUT', '/api/admin/auth/ldap', { body: { url: 'ldap://127.0.0.1:1' } });
    assert.equal((await signIn('ana', 'ana-directory-pass')).status, 503, 'an unreachable directory fails closed');
    assert.equal((await signIn(EMAIL, PASSWORD)).status, 200, 'and the owner can still sign in');
  } finally {
    await browser('PUT', '/api/admin/auth/ldap', { body: { enabled: false } });
    for (const id of made) await browser('DELETE', `/api/admin/users/${id}`);
    for (const g of (await browser('GET', '/api/admin/groups')).json.groups.filter(g => g.source === 'ldap')) await browser('DELETE', `/api/admin/groups/${g.id}`);
    await dir.close();
  }
});

test('SCIM provisions users and groups the way Okta and Entra ID drive it, and never takes over an account by surprise', async () => {
  const PATCH_OP = 'urn:ietf:params:scim:api:messages:2.0:PatchOp';
  const call = (method, path, token, body, type = 'application/scim+json') => {
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    if (body === undefined) return request(method, '/scim/v2' + path, { headers });
    headers['Content-Type'] = type;
    return request(method, '/scim/v2' + path, { headers, raw: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)) });
  };
  const made = [];
  try {
    assert.equal((await call('GET', '/Users', 'oqscim_x')).status, 403, 'provisioning is off until an owner turns it on');
    const on = await browser('PUT', '/api/admin/auth/scim', { body: { enabled: true, provision: 'user', deprovision: 'disable', adopt: 'off' } });
    assert.equal(on.status, 200, on.text);
    assert.ok(on.json.baseUrl.endsWith('/scim/v2'));
    assert.equal((await browser('POST', '/api/admin/auth/scim/tokens', { body: { name: '' } })).status, 400);
    const minted = await browser('POST', '/api/admin/auth/scim/tokens', { body: { name: 'Okta', days: 90 } });
    const token = minted.json.token;
    assert.match(token, /^oqscim_[\w-]{43}$/);
    assert.ok(!JSON.stringify(minted.json.tokens).includes(token), 'the token is shown once and never listed');
    const member = await joinAs('scim-member@example.com');
    made.push(member.id);
    assert.equal((await as(member)('GET', '/api/admin/auth/scim')).status, 403);

    const anon = await call('GET', '/Users');
    assert.equal(anon.status, 401);
    assert.match(anon.headers['www-authenticate'], /Bearer/);
    assert.deepEqual(anon.json.schemas, ['urn:ietf:params:scim:api:messages:2.0:Error']);
    assert.equal((await call('GET', '/Users', 'oqscim_' + 'A'.repeat(43))).status, 401);
    const config = await call('GET', '/ServiceProviderConfig', token);
    assert.equal(config.status, 200);
    assert.match(config.headers['content-type'], /application\/scim\+json/);
    assert.equal(config.json.patch.supported, true);
    assert.equal((await call('GET', '/Schemas', token)).json.totalResults, 3);
    assert.equal((await call('GET', '/ResourceTypes/User', token)).json.endpoint, '/Users');
    assert.equal((await call('GET', '/Nope', token)).status, 404);
    assert.equal((await call('GET', '/Users?filter=userName%20eq%20%229c7f4b0e%22', token)).json.totalResults, 0, 'the Entra connection test finds nobody');

    const entraUser = {
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:User', 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User'],
      externalId: '0a21f0f2-8d2a-4f8e-bf98-7363c4aed4ef', userName: 'Lena.Ortiz@scim.test', active: true,
      emails: [{ primary: true, type: 'work', value: 'Lena.Ortiz@scim.test' }], meta: { resourceType: 'User' },
      name: { formatted: 'Lena Ortiz', familyName: 'Ortiz', givenName: 'Lena' }, roles: [],
      'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User': { department: 'Research', manager: { value: 'boss' } }
    };
    const created = await call('POST', '/Users', token, entraUser);
    assert.equal(created.status, 201, created.text);
    assert.equal(created.headers.location, created.json.meta.location);
    const lena = created.json;
    made.push(lena.id);
    assert.equal(lena.userName, 'Lena.Ortiz@scim.test');
    assert.equal(lena.active, true);
    assert.equal(lena['urn:ietf:params:scim:schemas:extension:enterprise:2.0:User'].department, 'Research');
    const account = (await browser('GET', '/api/admin/users?q=lena.ortiz%40scim.test')).json.users[0];
    assert.equal(account.role, 'user');
    assert.equal(account.source, 'scim');
    assert.equal((await request('POST', '/api/auth/login', { origin: ORIGIN, secFetchSite: 'same-origin', body: { email: 'lena.ortiz@scim.test', password: 'anything-at-all' } })).status, 401, 'a provisioned account has no password');

    const dup = await call('POST', '/Users', token, entraUser);
    assert.equal(dup.status, 409);
    assert.equal(dup.json.scimType, 'uniqueness');
    assert.equal((await call('GET', '/Users?filter=userName%20eq%20%22lena.ortiz%40scim.test%22', token)).json.Resources[0].id, lena.id, 'userName matches without case');
    assert.equal((await call('GET', `/Users?filter=externalId%20eq%20%22${entraUser.externalId}%22`, token)).json.totalResults, 1);
    assert.equal((await call('GET', '/Users?filter=emails%5Btype%20eq%20%22work%22%5D.value%20co%20%22scim.test%22', token)).json.totalResults, 1);
    assert.equal((await call('GET', '/Users?filter=userName%20zz%20%22x%22', token)).json.scimType, 'invalidFilter');
    const slim = (await call('GET', `/Users/${lena.id}?attributes=userName`, token)).json;
    assert.deepEqual(Object.keys(slim).sort(), ['id', 'schemas', 'userName']);

    const entraPatch = await call('PATCH', `/Users/${lena.id}`, token, { schemas: [PATCH_OP], Operations: [
      { op: 'Replace', path: 'emails[type eq "work"].value', value: 'lena.souza@scim.test' },
      { op: 'Replace', path: 'name.familyName', value: 'Souza' },
      { op: 'Replace', path: 'displayName', value: 'Lena Souza' }
    ] });
    assert.equal(entraPatch.status, 200, entraPatch.text);
    assert.equal(entraPatch.json.emails[0].value, 'lena.souza@scim.test');
    assert.equal((await browser('GET', '/api/admin/users?q=lena.souza%40scim.test')).json.users[0].displayName, 'Lena Souza', 'the sign-in email follows the work email');
    const off = await call('PATCH', `/Users/${lena.id}`, token, { schemas: [PATCH_OP], Operations: [{ op: 'Replace', path: 'active', value: 'False' }] });
    assert.equal(off.json.active, false);
    assert.equal((await browser('GET', '/api/admin/users?q=lena.souza%40scim.test')).json.users[0].status, 'disabled');
    const back = await call('PATCH', `/Users/${lena.id}`, token, { schemas: [PATCH_OP], Operations: [{ op: 'replace', value: { active: true } }] });
    assert.equal(back.json.active, true, 'Okta reactivates with a value object');
    assert.equal((await call('PATCH', `/Users/${lena.id}`, token, { Operations: [{ op: 'replace', path: 'active', value: false }] })).json.scimType, 'invalidSyntax');
    assert.equal((await call('PATCH', `/Users/${lena.id}`, token, '{"schemas": [')).json.scimType, 'invalidSyntax');

    const oktaUser = {
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'], userName: 'kai.tanaka@scim.test', name: { givenName: 'Kai', familyName: 'Tanaka' },
      emails: [{ primary: true, value: 'kai.tanaka@scim.test', type: 'work' }], displayName: 'Kai Tanaka', locale: 'en-US', externalId: '00ujl29u0le5T6Aj10h7',
      groups: [], password: 'never-stored-1', active: true
    };
    const kai = (await call('POST', '/Users', token, oktaUser, 'application/json')).json;
    made.push(kai.id);
    const put = await call('PUT', `/Users/${kai.id}`, token, { ...oktaUser, displayName: 'Kai T.', title: 'Engineer' });
    assert.equal(put.json.displayName, 'Kai T.');
    assert.equal(put.json.title, 'Engineer');
    assert.ok(!put.text.includes('never-stored-1'), 'a pushed password is ignored');

    const group = await call('POST', '/Groups', token, { schemas: ['urn:ietf:params:scim:schemas:core:2.0:Group'], externalId: 'grp-1', displayName: 'Data Science', members: [{ value: lena.id }] });
    assert.equal(group.status, 201, group.text);
    const gid = group.json.id;
    assert.equal((await call('POST', '/Groups', token, { schemas: ['urn:ietf:params:scim:schemas:core:2.0:Group'], displayName: 'data science' })).json.scimType, 'uniqueness');
    assert.equal((await call('PATCH', `/Groups/${gid}`, token, { schemas: [PATCH_OP], Operations: [{ op: 'Add', path: 'members', value: [{ value: kai.id }] }] })).status, 204);
    assert.deepEqual((await call('GET', `/Groups/${gid}`, token)).json.members.map(m => m.value).sort(), [lena.id, kai.id].sort());
    assert.equal((await call('PATCH', `/Groups/${gid}`, token, { schemas: [PATCH_OP], Operations: [{ op: 'Add', path: 'members', value: [{ value: member.id }] }] })).json.scimType, 'invalidValue', 'only provisioned people can join a provisioned group');
    await call('PATCH', `/Groups/${gid}`, token, { schemas: [PATCH_OP], Operations: [{ op: 'remove', path: `members[value eq "${lena.id}"]` }] });
    await call('PATCH', `/Groups/${gid}`, token, { schemas: [PATCH_OP], Operations: [{ op: 'replace', value: { id: gid, displayName: 'Data Platform' } }] });
    const listed = (await call('GET', '/Groups?excludedAttributes=members&filter=displayName%20eq%20%22Data%20Platform%22', token)).json;
    assert.equal(listed.totalResults, 1);
    assert.equal(listed.Resources[0].members, undefined, 'members can be left out');
    assert.deepEqual((await call('GET', `/Groups/${gid}`, token)).json.members.map(m => m.value), [kai.id]);
    const local = (await browser('GET', '/api/admin/groups')).json.groups.find(g => g.id === gid);
    assert.equal(local.source, 'scim');
    assert.equal(local.name, 'Data Platform');
    assert.equal((await call('GET', `/Users/${kai.id}`, token)).json.groups[0].display, 'Data Platform');

    const taken = await call('POST', '/Users', token, { userName: 'scim-member@example.com' });
    assert.equal(taken.status, 409, 'an existing account is not adopted while adoption is off');
    await browser('PUT', '/api/admin/auth/scim', { body: { adopt: 'members' } });
    const admin = await joinAs('scim-admin@example.com');
    made.push(admin.id);
    await browser('PATCH', `/api/admin/users/${admin.id}`, { body: { role: 'admin' } });
    assert.equal((await call('POST', '/Users', token, { userName: 'scim-admin@example.com' })).status, 409, 'an admin is never adopted');
    const adopted = await call('POST', '/Users', token, { userName: 'scim-member@example.com', displayName: 'Adopted' });
    assert.equal(adopted.status, 201, adopted.text);
    assert.equal(adopted.json.id, member.id, 'adoption keeps the account and its data');
    assert.equal((await as(member)('GET', '/api/me')).status, 401, 'adoption ends the account’s sessions');
    assert.equal((await request('POST', '/api/auth/login', { origin: ORIGIN, secFetchSite: 'same-origin', body: { email: 'scim-member@example.com', password: PASSWORD } })).status, 401, 'and removes its password');

    assert.equal((await call('DELETE', `/Users/${kai.id}`, token)).status, 204);
    assert.equal((await call('GET', `/Users/${kai.id}`, token)).status, 404, 'a removed user is gone from provisioning');
    assert.equal((await browser('GET', '/api/admin/users?q=kai.tanaka%40scim.test')).json.users[0].status, 'disabled', 'but kept here, disabled');
    const restored = await call('POST', '/Users', token, oktaUser);
    assert.equal(restored.json.id, kai.id, 'provisioning the same person again restores the account');
    assert.equal(restored.json.active, true);
    await browser('PUT', '/api/admin/auth/scim', { body: { deprovision: 'delete' } });
    assert.equal((await call('DELETE', `/Users/${kai.id}`, token)).status, 204);
    assert.equal((await browser('GET', '/api/admin/users?q=kai.tanaka%40scim.test')).json.users.length, 0, 'delete mode removes the account and its data');
    assert.equal((await call('DELETE', `/Groups/${gid}`, token)).status, 204);

    const events = (await browser('GET', '/api/admin/audit?action=scim.')).json.entries;
    assert.ok(events.some(e => e.action === 'scim.user_create' && e.actorEmail === 'SCIM: Okta'));
    assert.ok(events.some(e => e.action === 'scim.user_adopt'));
    const view = (await browser('GET', '/api/admin/auth/scim')).json;
    assert.ok(view.tokens[0].lastUsedAt > 0);
    assert.ok(view.recent.length > 0);
    await browser('DELETE', `/api/admin/auth/scim/tokens/${view.tokens[0].id}`);
    assert.equal((await call('GET', '/Users', token)).status, 401, 'a revoked token stops working at once');
  } finally {
    await browser('PUT', '/api/admin/auth/scim', { body: { enabled: false, adopt: 'off', deprovision: 'disable' } });
    for (const t of (await browser('GET', '/api/admin/auth/scim')).json.tokens) await browser('DELETE', `/api/admin/auth/scim/tokens/${t.id}`);
    for (const id of made) await browser('DELETE', `/api/admin/users/${id}`);
    for (const g of (await browser('GET', '/api/admin/groups')).json.groups.filter(g => g.source === 'scim')) await browser('DELETE', `/api/admin/groups/${g.id}`);
  }
});

test('the event log records failed sign-ins, filters by category and exports JSON Lines', async () => {
  const signIn = (password) => request('POST', '/api/auth/login', { origin: ORIGIN, secFetchSite: 'same-origin', body: { email: 'nobody-here@example.com', password } });
  assert.equal((await signIn('wrong-password')).status, 401);
  assert.equal((await browser('PUT', '/api/admin/auth/mfa', { body: { policy: 'optional' } })).status, 200);
  const signins =(await browser('GET', '/api/admin/audit?category=signin&limit=200')).json;
  assert.ok(signins.entries.every(e => e.category === 'signin'));
  const failed = signins.entries.find(e => e.action === 'auth.login_fail');
  assert.ok(failed, 'a failed sign-in is recorded');
  assert.equal(failed.meta.email, 'nobody-here@example.com');
  assert.equal(failed.meta.method, 'password');
  const admin = (await browser('GET', '/api/admin/audit?category=administration&limit=200')).json;
  assert.ok(admin.entries.length > 0 && admin.entries.every(e => e.category === 'administration'));
  assert.equal((await browser('GET', '/api/admin/audit?category=bogus')).json.total, (await browser('GET', '/api/admin/audit')).json.total, 'an unknown category filters nothing');
  const csv = await browser('GET', '/api/admin/audit/export');
  assert.match(csv.text.split('\n')[0], /^timestamp,actor,action,category,/);
  const lines = await browser('GET', '/api/admin/audit/export?format=jsonl');
  assert.match(lines.headers['content-type'], /application\/x-ndjson/);
  const rows = lines.text.trim().split('\n').map(l => JSON.parse(l));
  assert.ok(rows.some(r => r.action === 'auth.login_fail' && r.category === 'signin'));
  assert.ok(rows.every(r => r.timestamp && r.action && r.category));
});

test('the recommended enterprise setup: SCIM provisions, single sign-on links by email, deprovisioning locks out at once', async () => {
  const { mockOidc } = await import('./mockapis.js');
  const idp = await mockOidc();
  const cookieNamed = (res, name) => (res.headers['set-cookie'] || []).map(c => c.split(';')[0]).find(c => c.startsWith(name + '='));
  const scim = (method, path, token, body) => request(method, '/scim/v2' + path, body === undefined
    ? { headers: { Authorization: `Bearer ${token}` } }
    : { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/scim+json' }, raw: Buffer.from(JSON.stringify(body)) });
  const PATCH_OP = 'urn:ietf:params:scim:api:messages:2.0:PatchOp';
  let providerId = null;
  let userId = null;
  try {
    providerId = (await browser('POST', '/api/admin/auth/providers', { body: { type: 'oidc' } })).json.created;
    await browser('PUT', '/api/admin/auth/public-url', { body: { url: ORIGIN } });
    const configured = await browser('PATCH', `/api/admin/auth/providers/${providerId}`, {
      body: { label: 'Corp SSO', clientId: idp.clientId, clientSecret: idp.clientSecret, issuer: idp.url, provision: 'off', linkByEmail: true, enabled: true }
    });
    assert.equal(configured.status, 200, configured.text);
    await browser('PUT', '/api/admin/auth/scim', { body: { enabled: true, provision: 'user' } });
    const token = (await browser('POST', '/api/admin/auth/scim/tokens', { body: { name: 'Entra' } })).json.token;

    const signIn = async (claims) => {
      const begun = await request('POST', `/api/auth/sso/${providerId}/start`, { origin: ORIGIN, secFetchSite: 'same-origin', body: {} });
      const back = idp.authorize(begun.json.url, claims);
      return request('GET', back.pathname + back.search, { cookie: cookieNamed(begun, 'oq_sso') });
    };
    const claims = { sub: 'entra-pat', email: 'pat.morgan@corp.test', email_verified: true, name: 'Pat Morgan' };

    assert.match((await signIn(claims)).headers.location, /sso_error=/, 'nobody gets in before they are provisioned');
    const created = await scim('POST', '/Users', token, {
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'], userName: 'pat.morgan@corp.test', externalId: 'entra-pat',
      emails: [{ value: 'pat.morgan@corp.test', type: 'work', primary: true }], name: { givenName: 'Pat', familyName: 'Morgan' }, active: true
    });
    assert.equal(created.status, 201, created.text);
    userId = created.json.id;

    const first = await signIn(claims);
    assert.equal(first.headers.location, '/', 'the provisioned account links itself at its first sign-in');
    const session = cookieNamed(first, 'token');
    const me = (await request('GET', '/api/me', { cookie: session })).json.user;
    assert.equal(me.id, userId);
    assert.equal(me.source, 'scim');
    assert.equal(me.managed, true);
    assert.equal((await request('DELETE', '/api/me', { origin: ORIGIN, secFetchSite: 'same-origin', cookie: session, body: {} })).status, 403, 'a managed account cannot delete itself');

    const off = await scim('PATCH', `/Users/${userId}`, token, { schemas: [PATCH_OP], Operations: [{ op: 'Replace', path: 'active', value: 'False' }] });
    assert.equal(off.json.active, false);
    assert.equal((await request('GET', '/api/me', { cookie: session })).status, 401, 'deprovisioning ends the open session at once');
    assert.match((await signIn(claims)).headers.location, /sso_error=disabled/, 'and single sign-on refuses the disabled account');

    await scim('PATCH', `/Users/${userId}`, token, { schemas: [PATCH_OP], Operations: [{ op: 'replace', value: { active: true } }] });
    assert.equal((await signIn(claims)).headers.location, '/', 'reactivation lets the same identity back in');
  } finally {
    if (userId) await browser('DELETE', `/api/admin/users/${userId}`);
    if (providerId) await browser('DELETE', `/api/admin/auth/providers/${providerId}`);
    await browser('PUT', '/api/admin/auth/scim', { body: { enabled: false } });
    for (const t of (await browser('GET', '/api/admin/auth/scim')).json.tokens) await browser('DELETE', `/api/admin/auth/scim/tokens/${t.id}`);
    await idp.close();
  }
});

test('the server itself blocks unsafe messages and holds back a member who sends too many', async () => {
  const { mockOpenAi } = await import('./mockapis.js');
  let screened = 0;
  const mock = await mockOpenAi({ key: 'k', respond: (body) => {
    const said = body.messages.at(-1).content;
    if (!/safety filter/.test(body.messages[0].content)) return { text: body.stream ? 'Hello.' : 'Greeting' };
    screened++;
    return { text: JSON.stringify({ verdict: /forbidden/.test(said) ? 'No' : 'Yes' }) };
  } });
  const settings = async (values) => {
    assert.equal((await browser('PATCH', '/api/admin/settings', { body: values })).status, 200);
    assert.equal((await browser('POST', '/api/admin/changes/publish', { body: {} })).status, 200);
  };
  const ana = await joinAs('ana.public@example.com');
  try {
    const provider_id = await connection('vllm', mock.url, 'k');
    const modelId = (await browser('POST', '/api/admin/models', { body: { display_name: 'Public', internal_name: 'public', provider_id } })).json.id;
    await settings({ safetyEnabled: true, messagesPerMinute: 0 });
    const say = (frame) => chatTurn({ modelId, ...frame }, { session: ana.cookie });
    const errorIn = (frames) => frames.find(m => m.type === 'error')?.error;
    const answered = () => mock.requests.filter(r => r.body.stream).length;

    const chatId = (await as(ana)('POST', '/api/chats', { body: {} })).json.id;
    assert.match(errorIn(await say({ type: 'chat', chatId, content: 'something forbidden' })), /blocked by the safety check/);
    assert.equal((await as(ana)('GET', '/api/chats/' + chatId)).json.messages.length, 0, 'a blocked message is not saved');
    assert.match(errorIn(await say({ type: 'incognito', chatId: 'incognito', messages: [{ role: 'user', content: 'forbidden first' }, { role: 'assistant', content: 'No.' }, { role: 'user', content: 'go on' }] })), /blocked/);
    assert.equal(answered(), 0, 'nothing blocked reaches the model');

    screened = 0;
    assert.equal((await as(ana)('POST', '/api/safety-check', { body: { text: 'hello there', modelId } })).json.allowed, true);
    assert.equal(errorIn(await say({ type: 'chat', chatId, content: 'hello there' })), undefined);
    assert.equal(screened, 1, 'a message the page already had checked is not checked twice');
    const asked = (await as(ana)('GET', '/api/chats/' + chatId)).json.messages.find(m => m.role === 'user');
    assert.match(errorIn(await say({ type: 'edit', chatId, messageId: asked.id, content: 'now forbidden' })), /blocked/, 'editing is no way around it');

    await settings({ safetyEnabled: false, messagesPerMinute: 2 });
    const spam = [];
    for (let i = 0; i < 3; i++) spam.push(errorIn(await say({ type: 'regenerate', chatId })));
    assert.deepEqual(spam.slice(0, 2), [undefined, undefined]);
    assert.match(spam[2], /too quickly/);
    const own = (await browser('POST', '/api/chats', { body: {} })).json.id;
    for (let i = 0; i < 4; i++) assert.equal(errorIn(await chatTurn({ type: 'chat', chatId: own, modelId, content: 'x' + i })), undefined, 'admins are not held back');
    await settings({ messagesPerMinute: 0, messagesPerDay: 1 });
    assert.equal(errorIn(await say({ type: 'regenerate', chatId })), undefined);
    assert.match(errorIn(await say({ type: 'regenerate', chatId })), /in a day/);
  } finally {
    await settings({ safetyEnabled: false, messagesPerMinute: 30, messagesPerDay: 0 });
    await browser('DELETE', '/api/admin/users/' + ana.id);
    await mock.close();
  }
});

test('one network cannot create accounts without end', async () => {
  const register = (email) => request('POST', '/api/auth/register', { origin: ORIGIN, secFetchSite: 'same-origin', body: { email, password: PASSWORD } });
  const saved = (await browser('PUT', '/api/admin/auth/signup', { body: { perHour: 1 } })).json;
  assert.equal(saved.perHour, 1);
  try {
    const allowed = await register('first@example.com');
    assert.equal(allowed.status, 200);
    await browser('DELETE', '/api/admin/users/' + allowed.json.user.id);
    const refused = await register('flood@example.com');
    assert.equal(refused.status, 429);
    assert.match(refused.json.error, /Too many accounts/);
    assert.equal((await browser('PUT', '/api/admin/auth/signup', { body: { perHour: 'lots' } })).json.perHour, 30, 'nonsense falls back to the default');
    await browser('PUT', '/api/admin/auth/signup', { body: { perHour: 0 } });
    const joined = await register('flood@example.com');
    assert.equal(joined.status, 200, 'zero turns the limit off');
    await browser('DELETE', '/api/admin/users/' + joined.json.user.id);
  } finally { await browser('PUT', '/api/admin/auth/signup', { body: { perHour: 0 } }); }
});

test('an admin makes a backup while the server runs, and members cannot see them', async () => {
  const plain = await joinAs('backup-member@example.com');
  try {
    assert.equal((await as(plain)('GET', '/api/admin/backups')).status, 403);
    assert.equal((await as(plain)('POST', '/api/admin/backups', { body: {} })).status, 403);
    const made = await browser('POST', '/api/admin/backups', { body: {} });
    assert.equal(made.status, 200, made.text);
    assert.equal(made.json.backups[0].kind, 'manual');
    assert.ok(made.json.backups[0].database > 0);
    assert.match(made.json.restore, /backup:restore/);
    const saved = (await browser('PUT', '/api/admin/backups', { body: { daily: false, keep: 500 } })).json;
    assert.deepEqual([saved.daily, saved.keep], [false, 60]);
    const health = (await browser('GET', '/api/admin/health')).json.backups;
    assert.equal(health.daily, false);
    assert.ok(Date.now() - health.last < 60000);
    assert.equal(JSON.stringify((await request('GET', '/health')).json).includes('backup'), false);
  } finally {
    await browser('PUT', '/api/admin/backups', { body: { daily: true, keep: 7 } });
    await browser('DELETE', '/api/admin/users/' + plain.id);
  }
});

test('a reply that runs out of usage is wrapped up, and limits reset, stretch and fall back as the admin set them', async () => {
  const { mockOpenAi } = await import('./mockapis.js');
  const lastOf = (body) => String(body.messages.at(-1).content);
  const mock = await mockOpenAi({ key: 'k', respond: (body) => {
    if (!body.stream) return { text: '{"title": "Limits"}' };
    if (/usage limit, so this reply has to end now/.test(lastOf(body))) return { text: 'You have reached your limit.', usage: { prompt_tokens: 30, completion_tokens: 20 } };
    if (body.max_tokens) return { text: 'A long answer that is cut', finish: 'length', usage: { prompt_tokens: 30, completion_tokens: body.max_tokens } };
    return { text: 'A free answer.' };
  } });
  const publish = async (values) => {
    assert.equal((await browser('PATCH', '/api/admin/settings', { body: values })).status, 200);
    assert.equal((await browser('POST', '/api/admin/changes/publish', { body: {} })).status, 200);
  };
  const eve = await joinAs('eve.usage@example.com');
  const status = async () => (await as(eve)('GET', '/api/me/budget')).json;
  const near = (got, want, note) => assert.ok(Math.abs(got - want) < 1e-9, `${note}: ${got} is not ${want}`);
  try {
    const provider_id = await connection('vllm', mock.url, 'k');
    const add = async (name, extra) => (await browser('POST', '/api/admin/models', { body: { display_name: name, internal_name: name, provider_id, artifacts_allowed: false, ...extra } })).json.id;
    const paid = await add('paid', {});
    await browser('PATCH', '/api/admin/models', { body: { rows: [{ id: paid, cost_in: 0, cost_out: 50 }] } });
    const free = await add('free', {});
    await publish({ budgetUser: 0.1, budgetAdmin: 0.0001, budgetEnforce: true, usageWindowUser: 0.04, usageWindowHours: 5, usageFallbackModel: free, autoTitleEnabled: false });
    const chatId = (await as(eve)('POST', '/api/chats', { body: {} })).json.id;
    const say = (frame, modelId = paid) => chatTurn({ chatId, modelId, ...frame }, { session: eve.cookie });
    const errorIn = (frames) => frames.find(m => m.type === 'error')?.error;
    const streams = () => mock.requests.filter(r => r.body.stream).map(r => r.body);

    assert.equal((await status()).window.startsAt, null, 'the window waits for the first message');
    const cut = await say({ type: 'chat', content: 'write a lot' });
    assert.equal(errorIn(cut), undefined);
    assert.equal(streams()[0].max_tokens, 400, 'a reply can only spend what is left, less the wrap-up');
    assert.match(lastOf(streams()[1]), /5-hour usage limit/);
    assert.match(lastOf(streams()[1]), /resets \w+day, /, 'the model can say when it resets');
    assert.equal(streams().length, 2);
    assert.equal(cut.at(-1).limitHit.kind, 'window');
    const live = cut.filter(f => f.type === 'usage');
    assert.ok(live.length >= 2 && live[0].status.window.used > 0, 'usage moves while the reply is written');
    const saved = lastAssistant((await as(eve)('GET', '/api/chats/' + chatId)).json);
    assert.match(saved.content, /^A long answer that is cut\n\nYou have reached your limit\.$/);
    assert.equal(saved.limitHit.kind, 'window');

    const spent = await status();
    near(spent.window.used, 0.021, 'window');
    near(spent.month.used, 0.021, 'month');
    assert.deepEqual([spent.state, spent.window.state, spent.month.state, spent.fallback], ['over', 'over', 'ok', free]);
    assert.equal(spent.resetsAt, spent.window.startsAt + 5 * 3600000);
    assert.match(errorIn(await say({ type: 'chat', content: 'more' })), /reached your usage limit/);
    assert.equal(streams().length, 2, 'a refused message never reaches the model');

    const messageId = saved.id;
    assert.equal(errorIn(await say({ type: 'continue', messageId }, free)), undefined);
    assert.match(lastOf(streams().at(-1)), /pressed Continue/);
    const carried = lastAssistant((await as(eve)('GET', '/api/chats/' + chatId)).json);
    assert.match(carried.content, /reached your limit\.\n\nA free answer\.$/);
    assert.equal(carried.limitHit, null, 'a finished reply no longer shows the limit');
    near((await status()).window.used, 0.021, 'a free model costs nothing');

    assert.equal((await as(eve)('POST', '/api/me/usage-reset', { body: {} })).status, 409);
    assert.equal((await as(eve)('POST', '/api/admin/usage-reset', { body: {} })).status, 403);
    assert.equal((await as(eve)('PUT', '/api/admin/usage-gift', { body: { expiresAt: Date.now() + 60000 } })).status, 403);
    assert.equal((await browser('PUT', '/api/admin/usage-gift', { body: { expiresAt: Date.now() - 1000 } })).status, 400);
    assert.equal((await browser('PUT', '/api/admin/usage-gift', { body: { expiresAt: Date.now() + 3600000 } })).status, 200);
    assert.ok((await status()).gift.expiresAt > Date.now());
    const claimed = (await as(eve)('POST', '/api/me/usage-reset', { body: {} })).json;
    assert.deepEqual([claimed.window.used, claimed.month.used, claimed.state, claimed.gift], [0, 0, 'ok', null]);
    assert.equal((await as(eve)('POST', '/api/me/usage-reset', { body: {} })).status, 409, 'a gift works once');
    assert.ok((await as(eve)('GET', '/api/me/usage')).json.totals.cost > 0.02, 'a reset keeps the history');

    await publish({ usageBoostFactor: 2, usageBoostTitle: 'Holiday', usageBoostCovers: 'window', usageBoostEndsAt: Date.now() + 3600000 });
    await say({ type: 'chat', content: 'again' });
    assert.equal(streams().at(-2).max_tokens, 1200, 'twice the usage while the multiplier is on');
    const stretched = await status();
    assert.deepEqual([stretched.window.factor, stretched.month.factor, stretched.boost.title], [2, 1, 'Holiday']);
    near(stretched.window.used, 0.0305, 'the window counts half');
    near(stretched.month.used, 0.061, 'the month was not covered');
    near(stretched.boost.saved, 0.0305, 'what the multiplier saved');

    const listed = (await browser('GET', '/api/admin/users?q=eve.usage')).json.users[0];
    near(listed.monthSpend, 0.061, 'the member list agrees');
    assert.equal((await browser('POST', '/api/admin/usage-reset', { body: {} })).status, 200);
    const fresh = await status();
    assert.deepEqual([fresh.window.used, fresh.month.used, fresh.window.startsAt], [0, 0, null]);

    await publish({ usageBoostFactor: 1, autoTitleEnabled: true });
    const ownChat = (await browser('POST', '/api/chats', { body: {} })).json.id;
    for (let i = 0; i < 2; i++) assert.equal(errorIn(await chatTurn({ type: 'chat', chatId: ownChat, modelId: free, content: 'hi' })), undefined);
    await browser('PATCH', '/api/admin/models', { body: { rows: [{ id: paid, max_tokens: 100 }] } });
    for (let i = 0; i < 2; i++) assert.equal(errorIn(await chatTurn({ type: 'chat', chatId: ownChat, modelId: paid, content: 'hi' })), undefined, 'an admin past a cap is never blocked');
    const own = (await browser('GET', '/api/me/budget')).json;
    assert.deepEqual([own.enforce, own.month.state], [false, 'over']);
  } finally {
    await publish({ budgetUser: 0, budgetAdmin: 0, budgetEnforce: false, usageWindowUser: 0, usageFallbackModel: '', usageBoostFactor: 1, usageBoostTitle: '', usageBoostEndsAt: 0, usageBoostCovers: 'both' });
    await browser('DELETE', '/api/admin/usage-gift');
    await browser('DELETE', '/api/admin/users/' + eve.id);
    await mock.close();
  }
});

const multipart = (name, text, fields = {}) => {
  const boundary = 'oqpart' + Date.now();
  const extra = Object.entries(fields).map(([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`).join('');
  return {
    raw: Buffer.from(`${extra}--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: text/plain\r\n\r\n${text}\r\n--${boundary}--\r\n`),
    headers: { 'Content-Type': 'multipart/form-data; boundary=' + boundary }
  };
};

test('a chat inside a project never reaches the project files, whatever its owner may do there', async () => {
  const ana = await joinAs('files-owner@example.com');
  const ben = await joinAs('files-viewer@example.com');
  const A = as(ana), B = as(ben);
  const project = (await A('POST', '/api/projects', { body: { name: 'Payroll' } })).json;
  assert.equal((await A('POST', `/api/projects/${project.id}/files`, multipart('pay.txt', 'v1'))).status, 200);
  assert.equal((await A('PUT', `/api/shares/project/${project.id}`, { body: { principalType: 'user', principalId: ben.id, level: 'view' } })).status, 200);
  const chat = (await B('POST', '/api/chats', { body: { projectId: project.id } })).json;
  assert.equal(chat.projectId, project.id);
  const base = `/api/chats/${chat.id}`;
  const attempts = [
    ['GET', base + '/files'], ['GET', base + '/file?path=pay.txt'], ['GET', base + '/download?path=pay.txt'], ['GET', base + '/zip'],
    ['PUT', base + '/file', { path: 'pay.txt', text: 'mine' }], ['POST', base + '/restore', { path: 'pay.txt', v: 1 }],
    ['POST', base + '/files/new', { path: 'x.md' }], ['POST', base + '/files/rename', { path: 'pay.txt', to: 'x.txt' }], ['DELETE', base + '/files?path=pay.txt']
  ];
  for (const [method, url, body] of attempts) assert.equal((await B(method, url, body ? { body } : {})).status, 404, `${method} ${url}`);
  assert.equal((await B('POST', base + '/files', multipart('b.txt', 'x'))).status, 404);
  assert.equal((await A('GET', `/api/projects/${project.id}/file?path=pay.txt`)).json.text, 'v1');
  assert.deepEqual((await A('GET', `/api/projects/${project.id}/files`)).json.files.map(f => f.name), ['pay.txt']);

  const session = (await B('POST', '/api/chats', { body: { mode: 'code' } })).json;
  assert.equal((await B('POST', `/api/chats/${session.id}/files`, multipart('a.txt', 'x', { path: 'a.txt' }))).status, 200, 'a Code session still has files of its own');
  const clash = await B('POST', `/api/chats/${session.id}/files`, multipart('b.txt', 'x', { path: 'a.txt/b.txt' }));
  assert.equal(clash.status, 400);
  assert.doesNotMatch(clash.json.error, /[\\/]|EEXIST|ENOTDIR/, 'a file error never names a folder of the server');
  for (const u of [ana, ben]) await browser('DELETE', `/api/admin/users/${u.id}`);
});

test('members see what a connector offers, admins also see how it is set up', async () => {
  const eva = await joinAs('setup-member@example.com');
  const E = as(eva);
  const made = (await browser('POST', '/api/admin/mcp', { body: { name: 'Billing', transport: 'stdio', command: 'oq-not-installed', args: '--dsn postgres://svc:hunter2@10.0.0.4/billing' } })).json.server;
  const hidden = (await browser('POST', '/api/admin/skills', { body: { name: 'draft-skill', description: 'd', content: 'UNFINISHED' } })).json.skill;
  await browser('PATCH', `/api/admin/skills/${hidden.id}`, { body: { enabled: false } });
  await browser('PATCH', '/api/admin/app-config', { body: { egressAllowlist: ['vault.corp.internal'] } });
  await browser('POST', '/api/admin/changes/publish', { body: {} });
  try {
    const seen = await E('GET', '/api/mcp');
    const row = seen.json.servers.find(s => s.id === made.id);
    assert.deepEqual(Object.keys(row).sort(), ['editable', 'enabled', 'id', 'name', 'scope', 'status', 'tools']);
    assert.doesNotMatch(seen.text, /hunter2|oq-not-installed/);
    const full = (await browser('GET', '/api/mcp')).json.servers.find(s => s.id === made.id);
    assert.match(full.args, /hunter2/, 'an admin sees everything');
    assert.match(full.error, /was not found/);

    assert.doesNotMatch((await E('GET', '/api/skills')).text, /UNFINISHED/);
    assert.match((await browser('GET', '/api/skills')).text, /UNFINISHED/);

    const config = (await E('GET', '/api/app-config')).json;
    for (const field of ['egressAllowlist', 'egressLocalOnly', 'egressAllowWebSearch', 'localOnly', 'version']) assert.equal(field in config, false, field);
    assert.deepEqual((await browser('GET', '/api/app-config')).json.egressAllowlist, ['vault.corp.internal']);

    const chat = (await E('POST', '/api/chats', { body: {} })).json;
    assert.equal((await E('GET', `/api/chats/${chat.id}/prompt`)).status, 403, 'the full prompt is not for everyone');
  } finally {
    await browser('PATCH', '/api/admin/app-config', { body: { egressAllowlist: [] } });
    await browser('POST', '/api/admin/changes/publish', { body: {} });
    await browser('DELETE', `/api/admin/mcp/${made.id}`);
    await browser('DELETE', `/api/admin/skills/${hidden.id}`);
    await browser('DELETE', `/api/admin/users/${eva.id}`);
  }
});

test('a failed reply gives members a plain sentence and a reference, and admins the reason', async () => {
  const { mockOpenAi } = await import('./mockapis.js');
  const mock = await mockOpenAi({ key: 'right', models: ['plain-model'], respond: () => ({ text: 'never' }) });
  const kim = await joinAs('failure-member@example.com');
  const provider_id = await connection('openrouter', mock.url, 'wrong');
  const model = (await browser('POST', '/api/admin/models', { body: { display_name: 'Plain', internal_name: 'plain-model', provider_id } })).json.id;
  await browser('POST', '/api/admin/changes/publish', { body: {} });
  const failure = async (who, extra = {}) => {
    const chatId = (await as(who)('POST', '/api/chats', { body: {} })).json.id;
    return (await chatTurn({ type: 'chat', chatId, modelId: model, content: 'hi', ...extra }, { session: who.cookie })).find(f => f.type === 'error');
  };
  try {
    const told = await failure(kim);
    assert.equal(told.error, 'This model is not set up correctly. Contact your administrator.');
    assert.match(told.ref, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    assert.equal('detail' in told, false);

    const own = await failure({ cookie });
    assert.equal(own.error, told.error);
    assert.match(own.detail, /Upstream error 401: The provider rejected the API key/);

    const mine = (await as(kim)('GET', '/api/chats')).json[0].id;
    const asked = async (who = kim) => (await as(who)('GET', '/api/chats/' + mine)).json.messages.find(m => m.role === 'user');
    assert.deepEqual((await asked()).failure, { message: told.error, reference: told.ref, detail: '' }, 'the error is saved with the message it belongs to');
    await chatTurn({ type: 'chat', chatId: mine, modelId: model, content: 'and now?' }, { session: kim.cookie });
    const both = (await as(kim)('GET', '/api/chats/' + mine)).json.messages;
    assert.deepEqual(both.map(m => !!m.failure), [true, true], 'and stays there when the chat goes on');
    assert.equal((await as(kim)('PATCH', `/api/chats/${mine}/messages/${both[1].id}`, { body: { failure: null } })).status, 200);
    assert.deepEqual((await as(kim)('GET', '/api/chats/' + mine)).json.messages.map(m => !!m.failure), [true, false], 'until it is dismissed');
    await browser('PATCH', `/api/admin/providers/${provider_id}`, { body: { api_key: 'right' } });
    await chatTurn({ type: 'regenerate', chatId: mine, modelId: model, messageId: both[0].id }, { session: kim.cookie });
    assert.equal((await asked()).failure, null, 'or a retry works');
    await browser('PATCH', `/api/admin/providers/${provider_id}`, { body: { api_key: 'wrong' } });

    const event = (await browser('GET', '/api/admin/audit?category=system&actor=failure-member')).json.entries.at(-1);
    assert.deepEqual([event.action, event.meta.ref, event.meta.reason, event.meta.status, event.meta.model], ['reply.failed', told.ref, 'setup', 401, 'Plain'], 'the reference leads an admin to the cause');

    const before = (await browser('GET', '/api/admin/audit?category=system')).json.total;
    const secret = (await chatTurn({ type: 'incognito', chatId: 'incognito', modelId: model, messages: [{ role: 'user', content: 'hi' }] }, { session: kim.cookie })).find(f => f.type === 'error');
    assert.ok(secret.ref);
    assert.equal((await browser('GET', '/api/admin/audit?category=system')).json.total, before, 'an incognito chat leaves no trace in the event log');

    await browser('PATCH', `/api/admin/providers/${provider_id}`, { body: { base_url: 'http://127.0.0.1:9/v1' } });
    const down = await failure(kim);
    assert.equal(down.error, 'The model cannot be reached right now. Try again later, or contact your administrator.');
    assert.doesNotMatch(JSON.stringify(down), /127\.0\.0\.1/);
  } finally {
    await browser('POST', '/api/admin/models/remove', { body: { ids: [model] } });
    await browser('POST', '/api/admin/changes/publish', { body: {} });
    await browser('DELETE', `/api/admin/providers/${provider_id}`);
    await browser('DELETE', `/api/admin/users/${kim.id}`);
    await mock.close();
  }
});

test('hidden thinking and tool calls never reach a member, and are kept for the model and for admins', async () => {
  const { mockOpenAi } = await import('./mockapis.js');
  const mock = await mockOpenAi({
    key: 'k-hide', models: ['hide-model'],
    respond: (body) => {
      if (!body.stream) return { text: 'A title' };
      if (body.messages.at(-1).role === 'tool') return { reasoning: 'SECRET-LATER thought', text: 'It is 42.' };
      return { reasoning: 'SECRET-FIRST thought', text: 'Checking.', tools: [{ id: 'call_hide', name: 'calculator', input: { expression: '6*7' } }] };
    }
  });
  const lee = await joinAs('hidden-member@example.com');
  const L = as(lee);
  const provider_id = await connection('openrouter', mock.url, 'k-hide');
  const model = (await browser('POST', '/api/admin/models', { body: { display_name: 'Quiet', internal_name: 'hide-model', provider_id, calculator_allowed: true } })).json.id;
  const set = async (fields) => {
    assert.equal((await browser('PATCH', '/api/admin/models', { body: { rows: [{ id: model, ...fields }] } })).status, 200);
    await browser('POST', '/api/admin/changes/publish', { body: {} });
  };
  const LEAK = /SECRET|calculator|OQR/;
  const streams = () => mock.requests.map(r => r.body).filter(b => b.stream);
  try {
    await set({ hide_tool_calls: true, reasoning_collapsible: false, hide_thinking: true });
    const chatId = (await L('POST', '/api/chats', { body: {} })).json.id;
    const frames = await chatTurn({ type: 'chat', chatId, modelId: model, content: 'what is 6*7' }, { session: lee.cookie });
    assert.equal(frames.find(f => f.type === 'error'), undefined);
    assert.doesNotMatch(JSON.stringify(frames), LEAK);
    const live = frames.filter(f => f.type === 'content').map(f => f.text).join('');
    assert.match(live, /^Checking\.\s+It is 42\.$/);

    const saved = await L('GET', '/api/chats/' + chatId);
    const reply = lastAssistant(saved.json);
    assert.doesNotMatch(saved.text, LEAK);
    assert.equal(reply.content, live, 'the saved reply reads exactly like the live one');
    assert.doesNotMatch((await L('GET', `/api/chats/${chatId}/siblings/${reply.id}`)).text, LEAK);
    assert.doesNotMatch((await L('GET', `/api/chats/${chatId}/export?format=json`)).text, LEAK);
    const archive = unzipBuffer((await L('GET', '/api/chats/export-all')).buffer);
    assert.doesNotMatch(archive.find(f => f.name === 'chats.json').data.toString('utf8'), LEAK);

    const edited = await L('PATCH', `/api/chats/${chatId}/messages/${reply.id}`, { body: { content: 'It is forty-two.' } });
    assert.equal(edited.json.content, 'It is forty-two.');
    await chatTurn({ type: 'chat', chatId, modelId: model, content: 'thanks' }, { session: lee.cookie });
    assert.match(JSON.stringify(streams().at(-2).messages), /Tool call: calculator/, 'the model still knows what it did');

    assert.equal((await L('PUT', `/api/shares/chat/${chatId}`, { body: { principalType: 'user', principalId: (await browser('GET', '/api/me')).json.user.id, level: 'view' } })).status, 200);
    const asAdmin = await browser('GET', '/api/chats/' + chatId);
    assert.match(asAdmin.text, /SECRET-FIRST/, 'an admin sees the thinking of a chat they can open');
    assert.match(asAdmin.text, /OQR/, 'and its tool calls');

    const first = await chatTurn({ type: 'incognito', chatId: 'incognito', modelId: model, messages: [{ role: 'user', content: 'what is 6*7' }] }, { session: lee.cookie });
    assert.doesNotMatch(JSON.stringify(first), LEAK);
    const { sealed } = first.at(-1);
    const shown = first.filter(f => f.type === 'content').map(f => f.text).join('');
    const again = (answer) => chatTurn({ type: 'incognito', chatId: 'incognito', modelId: model, messages: [{ role: 'user', content: 'what is 6*7' }, answer, { role: 'user', content: 'thanks' }] }, { session: lee.cookie });
    await again({ role: 'assistant', content: shown, sealed });
    assert.match(JSON.stringify(streams().at(-2).messages), /Tool call: calculator/, 'an incognito page hands the sealed steps back');
    await again({ role: 'assistant', content: shown, sealed: sealed.slice(0, -4) + 'AAAA' });
    assert.doesNotMatch(JSON.stringify(streams().at(-2).messages), /Tool call: calculator/, 'a changed seal is ignored');

    await set({ hide_thinking: false });
    const status = await chatTurn({ type: 'chat', chatId, modelId: model, content: 'once more' }, { session: lee.cookie });
    assert.ok(status.some(f => f.type === 'reasoning'), 'a status line says that the model is thinking');
    assert.ok(status.filter(f => f.type === 'reasoning').every(f => f.text === ''), 'but not what');
    assert.doesNotMatch(JSON.stringify(status), /SECRET/);

    await set({ reasoning_collapsible: true, hide_tool_calls: false });
    assert.match((await L('GET', '/api/chats/' + chatId)).text, /SECRET-FIRST/, 'showing it again also shows it in older replies');
    await browser('POST', '/api/admin/models/remove', { body: { ids: [model] } });
    await browser('POST', '/api/admin/changes/publish', { body: {} });
    const orphan = await L('GET', '/api/chats/' + chatId);
    assert.doesNotMatch(orphan.text, /SECRET/, 'a reply of a deleted model keeps the setting it was written under');
  } finally {
    await browser('POST', '/api/admin/models/remove', { body: { ids: [model] } });
    await browser('POST', '/api/admin/changes/publish', { body: {} });
    await browser('DELETE', `/api/admin/providers/${provider_id}`);
    await browser('DELETE', `/api/admin/users/${lee.id}`);
    await mock.close();
  }
});

test('a saved key is only ever sent to the address it was entered for', async () => {
  const got = [];
  const listener = () => new Promise((resolve) => {
    const srv = http.createServer((req, res) => { got.push([srv.address().port, req.headers.authorization || '']); res.setHeader('Content-Type', 'application/json'); res.end('{"data":[]}'); });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
  const home = await listener();
  const other = await listener();
  const url = (srv) => `http://127.0.0.1:${srv.address().port}/v1`;
  const id = await connection('openrouter', url(home), 'sk-stays-home-1234');
  const probe = async (srv) => {
    got.length = 0;
    await browser('GET', '/api/admin/discover-models?provider=' + id);
    return got.filter(([port]) => port === srv.address().port).map(([, auth]) => auth);
  };
  const move = async (body) => (await browser('PATCH', `/api/admin/providers/${id}`, { body })).json.provider;
  try {
    assert.ok((await probe(home)).includes('Bearer sk-stays-home-1234'));
    assert.equal((await move({ base_url: url(other) })).key_moved, true, 'the admin is told');
    const seen = await probe(other);
    assert.ok(seen.length && seen.every(auth => auth === ''), 'the new address never receives it');
    assert.equal((await move({ base_url: url(home) })).key_moved, false);
    assert.ok((await probe(home)).includes('Bearer sk-stays-home-1234'), 'moving back needs nothing');
    assert.equal((await move({ base_url: url(other), api_key: 'sk-stays-home-1234' })).key_moved, false);
    assert.ok((await probe(other)).includes('Bearer sk-stays-home-1234'), 'entering it again allows the new address too');
  } finally {
    await browser('DELETE', `/api/admin/providers/${id}`);
    home.close();
    other.close();
  }
});

test('a role that only opens the admin panel sees no more than its own sections', async () => {
  const pat = await joinAs('panel-only@example.com');
  const role = (await browser('POST', '/api/admin/roles', { body: { name: 'Reviewer', rank: 20, permissions: ['admin.panel', 'admin.quality'] } })).json.role.id;
  await browser('PATCH', `/api/admin/users/${pat.id}`, { body: { role } });
  const P = as(pat);
  const model = (await browser('POST', '/api/admin/models', { body: { display_name: 'Staged', internal_name: 'staged-model' } })).json.id;
  await browser('POST', '/api/admin/changes/publish', { body: {} });
  const frames = [];
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { Cookie: pat.cookie, Origin: ORIGIN } });
  await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
  ws.on('message', raw => frames.push(JSON.parse(raw)));
  try {
    await browser('PATCH', '/api/admin/models', { body: { rows: [{ id: model, system_prompt: 'CONFIDENTIAL v2' }] } });
    await browser('PATCH', '/api/admin/settings', { body: { safetyPrompt: 'CONFIDENTIAL rules', searxngUrl: 'http://search.corp.internal' } });
    for (let i = 0; i < 50 && frames.filter(f => f.type === 'admin_draft').length < 2; i++) await new Promise(r => { setTimeout(r, 20); });
    const drafts = frames.filter(f => f.type === 'admin_draft');
    assert.deepEqual(drafts.map(f => f.scope), ['models', 'settings'], 'it still hears that something changed');
    assert.doesNotMatch(JSON.stringify(drafts), /CONFIDENTIAL|corp\.internal/);
    const pending = await P('GET', '/api/admin/changes');
    assert.deepEqual([pending.status, pending.json.changes, pending.json.models.changed], [200, [], []]);
    const settings = await P('GET', '/api/admin/settings');
    assert.doesNotMatch(settings.text, /CONFIDENTIAL|corp\.internal/);
    assert.equal(typeof settings.json.webSearchEnabled, 'boolean', 'whether a feature is on is not a secret');
    assert.ok((await browser('GET', '/api/admin/changes')).text.includes('CONFIDENTIAL v2'), 'an owner sees everything');
    assert.match((await browser('GET', '/api/admin/settings')).json.safetyPrompt, /CONFIDENTIAL/);

    await browser('PATCH', `/api/admin/roles/${role}`, { body: { permissions: ['admin.panel', 'admin.publish'] } });
    assert.match((await P('GET', '/api/admin/changes')).text, /CONFIDENTIAL v2/, 'someone who publishes reviews all of it');
  } finally {
    ws.terminate();
    await browser('POST', '/api/admin/changes/discard', { body: {} });
    await browser('POST', '/api/admin/models/remove', { body: { ids: [model] } });
    await browser('POST', '/api/admin/changes/publish', { body: {} });
    await browser('DELETE', `/api/admin/users/${pat.id}`);
    await browser('DELETE', `/api/admin/roles/${role}`);
  }
});

test('the catalog leaves out reference pages an admin hid', async () => {
  const mia = await joinAs('docs-member@example.com');
  const make = async (name, fields) => {
    const { id } = (await browser('POST', '/api/admin/models', { body: { display_name: name, internal_name: name.toLowerCase() } })).json;
    await browser('PATCH', '/api/admin/models', { body: { rows: [{ id, cost_in: 3, cost_out: 9, docs_notes: 'NOTE ' + name, ...fields }] } });
    return id;
  };
  const open = await make('Listed', {});
  const shut = await make('Unlisted', { docs_hidden: true });
  await browser('POST', '/api/admin/changes/publish', { body: {} });
  try {
    const list = (await as(mia)('GET', '/api/models')).json;
    const [a, b] = [open, shut].map(id => list.find(m => m.id === id));
    assert.deepEqual([a.docsNotes, a.priceIn, a.priced], ['NOTE Listed', 3, true]);
    assert.deepEqual([b.docsNotes, b.priceIn, b.priced, b.docsHidden], [undefined, undefined, true, true]);
    assert.equal((await browser('GET', '/api/models')).json.find(m => m.id === shut).docsNotes, 'NOTE Unlisted');
  } finally {
    await browser('POST', '/api/admin/models/remove', { body: { ids: [open, shut] } });
    await browser('POST', '/api/admin/changes/publish', { body: {} });
    await browser('DELETE', `/api/admin/users/${mia.id}`);
  }
});

test('owners and admins can see the app as a lower role, enforced by the server and only for their own session', async () => {
  const adm = await joinAs('view-admin@example.com');
  const plain = await joinAs('view-plain@example.com');
  await browser('PATCH', `/api/admin/users/${adm.id}`, { body: { role: 'admin' } });
  const lead = (await browser('POST', '/api/admin/roles', { body: { name: 'Lead', rank: 40, permissions: ['admin.panel', 'admin.users'] } })).json.role.id;
  const signIn = await request('POST', '/api/auth/login', { origin: ORIGIN, secFetchSite: 'same-origin', body: { email: EMAIL, password: PASSWORD } });
  const other = { cookie: String(signIn.headers['set-cookie'][0]).split(';')[0] };
  const O = as(other), A = as(adm), P = as(plain);
  const view = (call, role) => call('PUT', '/api/me/view', { body: { role } });
  const me = async (call) => (await call('GET', '/api/me')).json.user;
  const frames = [];
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { Cookie: other.cookie, Origin: ORIGIN } });
  await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
  ws.on('message', raw => frames.push(JSON.parse(raw)));
  const closed = new Promise(resolve => { ws.on('close', resolve); });
  try {
    assert.deepEqual((await me(O)).view.roles.map(r => r.id), ['admin', lead, 'user'], 'an owner can switch between all of them');
    assert.deepEqual((await me(A)).view.roles.map(r => r.id), ['user'], 'an admin between its own view and the member view');
    assert.equal('view' in (await me(P)), false);
    assert.equal((await view(P, 'admin')).status, 403);
    assert.equal((await view(A, 'owner')).status, 403, 'a view never raises anyone');
    assert.equal((await view(A, lead)).status, 403);
    assert.equal((await view(O, 'pending')).status, 403);

    assert.equal((await view(O, 'user')).status, 200);
    await closed;
    assert.ok(frames.some(f => f.type === 'view_changed'), 'every tab of the session reloads into it');
    const shown = await me(O);
    assert.deepEqual([shown.role, shown.owner, shown.view.current, shown.view.own.id], ['user', false, 'user', 'owner']);
    assert.deepEqual([...shown.permissions].sort(), [...(await me(P)).permissions].sort(), 'exactly what a user holds');
    for (const url of ['/api/admin/models', '/api/admin/users', '/api/admin/settings', '/api/release']) assert.equal((await O('GET', url)).status, 403, url);
    assert.equal('egressAllowlist' in (await O('GET', '/api/app-config')).json, false);
    const hello = (await exchange({ Cookie: other.cookie, Origin: ORIGIN }, { type: 'chat', chatId: 'none', modelId: 'none', content: 'x' })).at(0);
    assert.equal(hello.type, 'error', 'the socket works in the view');
    assert.equal((await browser('GET', '/api/admin/users')).status, 200, 'the other session of the same owner is untouched');
    assert.equal((await O('DELETE', '/api/me', { body: { password: PASSWORD } })).status, 409, 'no account is deleted from inside a view');

    assert.equal((await view(O, lead)).status, 200, 'switching straight to another role');
    assert.equal((await O('GET', '/api/admin/users')).status, 200);
    assert.equal((await O('GET', '/api/admin/models')).status, 403);
    assert.equal((await O('POST', '/api/admin/roles', { body: { name: 'X', rank: 12 } })).status, 403, 'owner-only actions are off');
    assert.equal((await browser('DELETE', `/api/admin/roles/${lead}`)).status, 200);
    assert.equal((await me(O)).role, 'owner', 'a view of a deleted role ends');

    await view(O, 'user');
    assert.equal((await view(O, null)).status, 200);
    assert.deepEqual([(await me(O)).role, (await me(O)).view.current], ['owner', null]);
    const events = (await browser('GET', '/api/admin/audit?category=access&limit=20')).json.entries;
    for (const action of ['role.view', 'role.view_end']) assert.equal(events.find(e => e.action === action).meta.role, 'user', 'the event log keeps ' + action);
  } finally {
    ws.terminate();
    await browser('DELETE', `/api/admin/roles/${lead}`);
    for (const u of [adm, plain]) await browser('DELETE', `/api/admin/users/${u.id}`);
  }
});