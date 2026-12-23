import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mockAnthropic } from '../server/test/mockapis.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const WebSocket = createRequire(path.join(ROOT, 'server', 'package.json'))('ws');
const PORT = 3907;
const ORIGIN = `http://localhost:${PORT}`;
const PASSWORD = 'docker-test-password';
const PROJECT = 'open-quill-test';
const KEY = 'a'.repeat(64);
const MODEL = 'claude-opus-5-5';
const FILES = ['-f', 'compose.yaml', '-f', 'compose.build.yaml'];
const ENV = {
  ...process.env, PORT: String(PORT), BIND_ADDRESS: '127.0.0.1', OPEN_QUILL_SETUP_TOKEN: 'docker-setup', DB_ENCRYPTION_KEY: KEY,
  CODE_BOXES: '2', CODE_MEMORY: '512m', CODE_NETWORK: 'none'
};

function docker(args, { env = ENV, allowFailure = false } = {}) {
  const r = spawnSync('docker', args, { cwd: ROOT, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw r.error;
  if (r.status !== 0 && !allowFailure) throw new Error(`docker ${args.join(' ')}\n${r.stderr}`);
  return r.stdout.trim();
}
const compose = (args, opts) => docker(['compose', '-p', PROJECT, ...FILES, ...args], opts);
const inApp = (script) => compose(['exec', '-T', 'app', 'sh', '-c', script], { allowFailure: true });

async function call(who, method, route, body) {
  const res = await fetch(ORIGIN + route, {
    method,
    headers: { Origin: ORIGIN, 'Sec-Fetch-Site': 'same-origin', Cookie: who?.cookie || '', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, text, json, cookie: (res.headers.getSetCookie()[0] || '').split(';')[0] };
}

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function until(what, check, ms = 60000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if (await check()) return; } catch {}
    await wait(300);
  }
  throw new Error(`gave up waiting for ${what}\n${compose(['logs', '--tail', '60'], { allowFailure: true })}`);
}

const boxes = async () => (await call(owner, 'GET', '/api/admin/health?fresh=1')).json.code.boxes;

let mock;
let model;
let owner;
let ana;
let ben;
const scripts = new Map();

function respond(body) {
  if (!body.stream) return { text: 'Test session' };
  const blocks = body.messages.flatMap(m => (Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }]));
  const asked = blocks.filter(b => b.type === 'text' && /run:\S+/.test(b.text)).at(-1);
  const id = /run:(\S+)/.exec(asked.text)[1];
  const answered = blocks.slice(blocks.indexOf(asked)).some(b => b.type === 'tool_result');
  if (answered) return { text: 'Done.' };
  return { tools: [{ id: 'toolu_' + id, name: 'bash', input: scripts.get(id) }] };
}

let runs = 0;

function turn(who, chatId, input, { onStart = null, timeoutMs = 120000 } = {}) {
  const id = 'r' + (++runs);
  scripts.set(id, input);
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(ORIGIN.replace('http', 'ws') + '/ws', { headers: { Cookie: who.cookie, Origin: ORIGIN } });
    const frames = [];
    const finish = (fn, arg) => { clearTimeout(timer); ws.terminate(); fn(arg); };
    const timer = setTimeout(() => finish(reject, new Error('no reply: ' + JSON.stringify(frames.slice(-4)))), timeoutMs);
    ws.on('open', () => ws.send(JSON.stringify({ type: 'chat', chatId, modelId: model, content: 'run:' + id })));
    ws.on('error', (e) => finish(reject, e));
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      frames.push(m);
      if (m.type === 'error') finish(reject, new Error(m.message || m.error));
      if (m.type === 'tool_exec') onStart?.(ws);
      if (m.type === 'done' && m.chatId === chatId) finish(resolve, frames);
    });
  });
}

const session = async (who) => (await call(who, 'POST', '/api/chats', { mode: 'code' })).json.id;

async function lastResult(who, chatId) {
  const { messages } = (await call(who, 'GET', '/api/chats/' + chatId)).json;
  const reply = messages.filter(m => m.role === 'assistant').at(-1);
  const record = /\[\[OQR:([A-Za-z0-9+/=]+)\]\]/.exec(reply.content);
  return JSON.parse(Buffer.from(record[1], 'base64').toString('utf8')).result;
}

const hidden = (script) => `echo ${Buffer.from(script).toString('base64')} | base64 -d | bash`;

async function run(who, chatId, cmd, opts = {}) {
  await turn(who, chatId, { cmd: hidden(cmd), ...(opts.seconds ? { timeout_s: opts.seconds } : {}) }, opts);
  return lastResult(who, chatId);
}

const out = (r) => String(r.output || '').trim();

async function join(email) {
  const r = await call(null, 'POST', '/api/auth/register', { email, password: PASSWORD });
  assert.equal(r.status, 200, r.text);
  return { cookie: r.cookie, id: r.json.user.id };
}

before(async () => {
  compose(['down', '-v', '--remove-orphans'], { allowFailure: true });
  mock = await mockAnthropic({ key: 'sk-docker', models: [{ id: MODEL, max_input_tokens: 200000, max_tokens: 8000 }], respond, host: '0.0.0.0' });
  compose(['up', '-d', '--build']);
  await until('the app', async () => (await fetch(ORIGIN + '/health')).ok);
  const made = await call(null, 'POST', '/api/auth/register', { email: 'owner@example.com', password: PASSWORD, setupToken: 'docker-setup' });
  assert.equal(made.status, 200, made.text);
  owner = { cookie: made.cookie, id: made.json.user.id };
  const provider = (await call(owner, 'POST', '/api/admin/providers', { type: 'anthropic' })).json.id;
  await call(owner, 'PATCH', '/api/admin/providers/' + provider, { base_url: `http://host.docker.internal:${mock.port}`, api_key: 'sk-docker' });
  model = (await call(owner, 'POST', '/api/admin/models', { display_name: 'Tester', internal_name: MODEL, provider_id: provider })).json.id;
  await call(owner, 'PATCH', '/api/admin/settings', { messagesPerMinute: 0 });
  await call(owner, 'POST', '/api/admin/changes/publish', {});
  await call(owner, 'PUT', '/api/admin/auth/signup', { policy: 'open' });
  ana = await join('ana@example.com');
  ben = await join('ben@example.com');
  await until('both Code boxes', async () => (await boxes()) === 2);
});

after(async () => {
  compose(['down', '-v', '--remove-orphans'], { allowFailure: true });
  await mock?.close();
});

test('the app box runs without root, extra rights or a writable system', () => {
  assert.equal(inApp('id -u'), '1000');
  assert.match(inApp('grep CapEff /proc/self/status'), /0000000000000000$/);
  assert.match(inApp('grep NoNewPrivs /proc/self/status'), /1$/);
  assert.match(inApp('touch /app/x 2>&1'), /Read-only/);
  assert.equal(inApp('ls /app/server/data/.dbkey 2>/dev/null'), '', 'a key given from outside is never written beside the data');
  assert.equal(inApp('stat -c %a /app/server/data'), '700');
});

test('localhost in an address reaches the machine Docker runs on', async () => {
  const seen = new Set();
  const service = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen.add(req.url);
      if (req.url === '/v1/audio/speech') return res.end('spoken');
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'local-model' }] }));
      const { id, method } = JSON.parse(body);
      const result = method === 'tools/list' ? { tools: [{ name: 'ping', inputSchema: { type: 'object' } }] } : { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'local', version: '1' } };
      return res.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
    });
  });
  await new Promise((resolve) => { service.listen(0, '0.0.0.0', resolve); });
  const { port } = service.address();
  const home = `http://host.docker.internal:${port}`;
  try {
    assert.match((await call(owner, 'GET', '/api/admin/providers')).text, /http:\/\/host\.docker\.internal:9931/, 'the default address already works');
    const { id } = (await call(owner, 'POST', '/api/admin/providers', { type: 'lmstudio', base_url: `http://localhost:${port}/v1` })).json;
    assert.equal((await call(owner, 'GET', '/api/admin/providers')).json.providers.find(p => p.id === id).base_url, home + '/v1');
    assert.deepEqual((await call(owner, 'GET', '/api/admin/discover-models?provider=' + id)).json.models.map(m => m.id), ['local-model']);
    assert.equal((await call(owner, 'DELETE', '/api/admin/providers/' + id)).status, 200);

    await call(owner, 'PATCH', '/api/admin/settings', { searxngUrl: 'http://localhost:8888', voiceCallEnabled: true, voiceTtsEngine: 'server', voiceTtsUrl: `http://127.0.0.1:${port}/v1` });
    await call(owner, 'POST', '/api/admin/changes/publish', {});
    const settings = (await call(owner, 'GET', '/api/admin/settings')).json;
    assert.deepEqual([settings.localHost, settings.searxngUrl, settings.voiceTtsUrl], ['host.docker.internal', 'http://host.docker.internal:8888', home + '/v1']);
    assert.equal((await call(owner, 'POST', '/api/voice/speak', { text: 'hello' })).text, 'spoken');

    const mcp = (await call(owner, 'POST', '/api/admin/mcp', { name: 'Local', transport: 'http', url: `http://localhost:${port}/mcp` })).json;
    assert.equal(mcp.server.url, home + '/mcp', JSON.stringify(mcp));
    assert.deepEqual(mcp.server.tools.map(x => x.name), ['ping'], JSON.stringify(mcp));
    assert.equal((await call(owner, 'DELETE', '/api/admin/mcp/' + mcp.server.id)).status, 200);
    assert.deepEqual([...seen].sort(), ['/mcp', '/v1/audio/speech', '/v1/models']);

    const itself = await call(ana, 'POST', '/api/mcp', { name: 'Self', url: 'http://localhost:3001/mcp' });
    assert.equal(itself.status, 400, itself.text);
    assert.match(itself.json.error, /this server itself/);
  } finally { service.closeAllConnections(); service.close(); }
});

test('a member runs commands as nobody in particular, with no network', async () => {
  const chat = await session(ana);
  assert.deepEqual((await call(ana, 'GET', '/api/code/access')).json, { commands: 'isolated', internet: false });
  const who = out(await run(ana, chat, 'id -u; id -G; grep -E "CapEff|CapPrm|NoNewPrivs" /proc/self/status | tr -s "\\t" " "; ls /sys/class/net; env | sort'));
  assert.match(who, /^2000\d\n2000\d\n/, who);
  assert.match(who, /CapPrm: 0000000000000000\nCapEff: 0000000000000000\nNoNewPrivs: 1/);
  assert.match(who, /NoNewPrivs: 1\nlo\n/, 'loopback is the only interface');
  assert.doesNotMatch(who, /DB_ENCRYPTION|SETUP_TOKEN|aaaaaaaa/);
  const net = out(await run(ana, chat, 'curl -sm 3 https://example.com; echo "web $?"; curl -sm 3 http://app:3001/health; echo "app $?"; curl -sm 3 http://169.254.169.254/; echo "meta $?"'));
  assert.match(net, /web [1-9][\s\S]*app [1-9][\s\S]*meta [1-9]/, net);
});

test('one member cannot find, read or change another member’s session', async () => {
  const hers = await session(ana);
  const his = await session(ben);
  assert.equal(out(await run(ana, hers, 'echo ana-secret > secret.txt; chmod 666 secret.txt; pwd')), `/workspaces/default/${hers}/files`);
  const folder = `/workspaces/default/${hers}/files`;
  const probe = `
ls /workspaces 2>&1; ls /workspaces/default 2>&1; ls /workspaces/default/${hers} 2>&1
cat ${folder}/secret.txt 2>&1
echo bad > ${folder}/secret.txt 2>&1
ls ${folder} 2>&1
ln -s ${folder} hers; cat hers/secret.txt 2>&1
ln ${folder}/secret.txt hard 2>&1
mv /workspaces/default/${hers} /workspaces/default/gone 2>&1
rm -rf /workspaces/default/${hers} 2>&1
echo finished`;
  const seen = out(await run(ben, his, probe));
  assert.match(seen, /finished$/);
  assert.doesNotMatch(seen, /ana-secret/);
  assert.doesNotMatch(seen, /secret\.txt$/m, seen);
  assert.equal(out(await run(ana, hers, 'cat secret.txt')), 'ana-secret', 'nothing changed');
  assert.equal((await call(ben, 'GET', `/api/chats/${hers}/file?path=secret.txt`)).status, 404);
});

test('no permission a command sets opens its session to another member', async () => {
  const hers = await session(ana);
  const his = await session(ben);
  const folder = `/workspaces/default/${hers}/files`;
  const share = `python3 - <<'PY'
import os, struct
def entry(tag, who): return struct.pack("<HHI", tag, 7, who)
everyone = 0xffffffff
acl = struct.pack("<I", 2) + entry(1, everyone) + b"".join(entry(2, 20000 + n) for n in range(1, 9)) + entry(4, everyone) + entry(16, everyone) + entry(32, everyone)
os.mkdir("sub")
open("sub/deep.txt", "w").write("ana-secret")
open("top.txt", "w").write("ana-secret")
for path in (".", "sub"):
    os.chmod(path, 0o777)
    for name in ("system.posix_acl_access", "system.posix_acl_default"): os.setxattr(path, name, acl)
print("shared")
PY
chmod 777 .. 2>/dev/null; mv ../files ../moved 2>/dev/null; stat -c %U ..`;
  assert.equal(out(await run(ana, hers, share)), 'shared\nnode');
  const steal = `cat ${folder}/top.txt ${folder}/sub/deep.txt; echo planted > ${folder}/planted.txt; ls ${folder}; echo finished`;
  const during = run(ana, hers, 'chmod -R 777 .; sleep 4; echo awake');
  await wait(1500);
  for (const seen of [out(await run(ben, his, steal)), (await during, out(await run(ben, his, steal)))]) {
    assert.match(seen, /finished$/);
    assert.equal((seen.match(/Permission denied/g) || []).length, 4, seen);
    assert.doesNotMatch(seen, /ana-secret/);
  }
  const files = (await call(ana, 'GET', `/api/chats/${hers}/files`)).json.files.map(f => f.path);
  assert.deepEqual(files.sort(), ['sub/deep.txt', 'top.txt']);
  assert.equal(out(await run(ana, hers, 'python3 -c "import os; print(os.listxattr(chr(46)), os.listxattr(chr(115)+chr(117)+chr(98)))"')), '[] []', 'and nothing it set stays behind');
});

test('a command cannot reach the runner, the system or the database', async () => {
  const chat = await session(ben);
  const seen = out(await run(ben, chat, `
ls /run/open-quill 2>&1; cat /proc/1/environ 2>&1 | tr "\\0" " "
for s in 1 2; do curl -sm 2 --unix-socket /run/open-quill/box-$s.sock http://x/info; echo "socket $?"; done
touch /etc/x /usr/x /runner/x 2>&1; ls /app 2>&1
kill -9 1 2>&1; kill -9 $(pgrep -f runner.js) 2>&1
unshare -r id 2>&1; mount -t tmpfs none /mnt 2>&1
find / -xdev -perm /6000 -type f 2>/dev/null
echo finished`));
  assert.match(seen, /finished$/);
  assert.doesNotMatch(seen, /"slot"|socket 0/, seen);
  assert.equal((seen.match(/Read-only file system/g) || []).length, 3, seen);
  assert.match(seen, /unshare: .*(not permitted|failed)/i);
  assert.equal(await boxes(), 2);
});

test('a link planted by a command is never followed by the app', async () => {
  const chat = await session(ana);
  await run(ana, chat, `
ln -s /app/server/data/data.db db.txt; ln -s /app/server/data dir; ln -s /proc/self/environ env.txt; ln -s /etc/passwd passwd.txt
mkfifo pipe.txt; ln -s real.txt ok.txt; echo fine > real.txt`);
  const files = (await call(ana, 'GET', `/api/chats/${chat}/files`)).json.files.map(f => f.path);
  assert.deepEqual(files.sort(), ['ok.txt', 'real.txt']);
  for (const p of ['db.txt', 'env.txt', 'passwd.txt', 'dir/.env', 'dir/data.db', 'pipe.txt']) {
    for (const route of ['file', 'download']) {
      const r = await call(ana, 'GET', `/api/chats/${chat}/${route}?path=${encodeURIComponent(p)}`);
      assert.ok(r.status >= 400, `${route} ${p} answered ${r.status}`);
      assert.doesNotMatch(r.text, /SQLite|DB_ENCRYPTION|root:x|OPEN_QUILL/);
    }
  }
  const zip = await call(ana, 'GET', `/api/chats/${chat}/zip`);
  assert.equal(zip.status, 200);
  assert.doesNotMatch(zip.text, /db\.txt|environ|passwd/);
  assert.equal((await call(ana, 'GET', `/api/chats/${chat}/file?path=ok.txt`)).json.text, 'fine\n');
  assert.equal((await fetch(ORIGIN + '/health')).status, 200);
});

test('nothing is left running or lying around after a command', async () => {
  const first = await session(ana);
  const second = await session(ben);
  for (let i = 0; i < 2; i++) {
    const r = await run(ana, first, 'echo leftover > /tmp/ana.txt; echo x > /dev/shm/ana; (setsid nohup sleep 300 >/dev/null 2>&1 &); setsid nohup python3 -m http.server 8123 >/dev/null 2>&1 & sleep 1; echo started');
    assert.equal(out(r), 'started');
    const seen = out(await run(ben, second, 'ls -A /tmp /dev/shm; ps -eo args | grep -E "sleep 300|http.server" | grep -v grep; curl -sm 2 http://127.0.0.1:8123/; echo "port $?"'));
    assert.doesNotMatch(seen, /ana|sleep 300|http\.server/, seen);
    assert.match(seen, /port [1-9]/);
  }
});

test('sessions running at the same time never share a box', async () => {
  const one = await session(ana);
  const two = await session(ben);
  const cmd = 'python3 -m http.server 8200 >/dev/null 2>&1 & hostname; id -u; sleep 3; ps -eo args | grep -c "[h]ttp.server"';
  const [a, b] = (await Promise.all([run(ana, one, cmd), run(ben, two, cmd)])).map(r => out(r).split('\n'));
  assert.notEqual(a[0], b[0], 'different containers');
  assert.notEqual(a[1], b[1], 'different users');
  assert.deepEqual([a[2], b[2]], ['1', '1'], 'each sees only its own server');
});

test('one member cannot take every box', async () => {
  const chats = [await session(ana), await session(ana), await session(ben)];
  const started = Date.now();
  const slow = chats.slice(0, 2).map(c => run(ana, c, 'sleep 6; echo slow'));
  await wait(1000);
  assert.equal(out(await run(ben, chats[2], 'echo quick')), 'quick');
  assert.ok(Date.now() - started < 6000, 'ben did not wait for ana');
  assert.deepEqual((await Promise.all(slow)).map(out), ['slow', 'slow'], 'hers ran one after the other');
  assert.ok(Date.now() - started >= 12000);
});

test('a fork bomb, a memory hog and a full disk hurt only the command that did it', async () => {
  const chat = await session(ben);
  const bomb = await run(ben, chat, 'f() { f | f & }; f; sleep 20', { seconds: 5 });
  assert.equal(bomb.ok, false);
  const hog = await run(ben, chat, 'python3 -c "x = bytearray(4 * 1024 ** 3); print(len(x))"');
  assert.doesNotMatch(out(hog), /4294967296/);
  await call(owner, 'PATCH', '/api/admin/settings', { sandboxLimitUserMb: 20 });
  assert.equal((await call(owner, 'POST', '/api/admin/changes/publish', {})).status, 200);
  const one = await run(ben, chat, 'head -c 200000000 /dev/zero > big.bin; ls -l big.bin');
  assert.ok(Number(/ (\d+) \S+ \d+ \S+ big\.bin/.exec(out(one))[1]) <= 20 * 1024 * 1024, JSON.stringify(one));
  const many = await run(ben, chat, 'rm -f big.bin; for i in $(seq 1 60); do head -c 2000000 /dev/zero > f$i.bin; sleep 0.1; done; echo wrote-all');
  assert.doesNotMatch(out(many), /wrote-all/);
  assert.match(many.error, /storage limit/);
  await until('the boxes to be back', async () => (await boxes()) === 2);
  assert.equal(out(await run(ben, chat, 'rm -f *.bin; echo fine')), 'fine');
  assert.equal((await fetch(ORIGIN + '/health')).status, 200);
});

test('files a command locks away can still be opened, edited and deleted', async () => {
  const chat = await session(ana);
  await run(ana, chat, 'mkdir -p deep/er; echo one > deep/er/a.txt; echo two > b.sh; chmod 000 deep/er/a.txt; chmod 000 deep/er deep; chmod 400 b.sh; umask 077; mkdir own; echo x > own/c.txt');
  const file = async (p) => (await call(ana, 'GET', `/api/chats/${chat}/file?path=${encodeURIComponent(p)}`)).json;
  assert.equal((await file('deep/er/a.txt')).text, 'one\n');
  const b = await file('b.sh');
  assert.equal((await call(ana, 'PUT', `/api/chats/${chat}/file`, { path: 'b.sh', text: 'echo edited', v: b.v })).status, 200);
  assert.equal(out(await run(ana, chat, 'chmod +x b.sh && ./b.sh; stat -c %U b.sh | sed s/[0-9]*$//')), 'edited\nquill', 'a file the app wrote belongs to the command that uses it');
  assert.equal((await call(ana, 'DELETE', '/api/chats/' + chat)).status, 200);
  await until('the folder to go', async () => inApp(`ls -d /workspaces/default/${chat} 2>/dev/null`) === '', 15000);
});

test('stopping a reply ends its command at once', async () => {
  const chat = await session(ana);
  const started = Date.now();
  await turn(ana, chat, { cmd: 'sleep 60; echo never' }, { onStart: (ws) => setTimeout(() => ws.send(JSON.stringify({ type: 'stop', chatId: chat })), 1500) });
  assert.ok(Date.now() - started < 20000);
  assert.equal(out(await run(ana, chat, 'pgrep -c sleep; echo ready')), '0\nready');
});

test('ordinary work succeeds: git, python, node, a compiler and a kept home folder', async () => {
  const chat = await session(ana);
  const r = await run(ana, chat, `set -e
git init -q . && git config user.email a@b.c && git config user.name A && echo hi > a.txt && git add . && git commit -qm first && git log --oneline | wc -l
python -c "print(6*7)"; python3 -m venv .venv && .venv/bin/python -c "print('venv')"
node -e "console.log('node')"; npm init -y > /dev/null && npm run env > /dev/null && echo npm
printf 'int main(){return 7;}' > m.c && gcc m.c -o m; ./m || echo "exit $?"
echo kept > "$HOME/note"`, { seconds: 60 });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(out(r), '1\n42\nvenv\nnode\nnpm\nexit 7');
  assert.equal(out(await run(ana, chat, 'cat "$HOME/note"')), 'kept');
  const files = (await call(ana, 'GET', `/api/chats/${chat}/files`)).json.files.map(f => f.path);
  assert.ok(files.includes('m.c') && !files.some(f => f.startsWith('.home') || f.startsWith('.git/')), files.join(' '));
});

test('a box that dies loses only its command', async () => {
  const chat = await session(ana);
  const ids = compose(['ps', '-q', 'code']).split('\n');
  const dying = run(ana, chat, 'echo begun > state.txt; sleep 30; echo ended', { onStart: () => setTimeout(() => docker(['kill', ...ids]), 1500) });
  const r = await dying;
  assert.equal(r.ok, false);
  assert.match(r.error, /Code box stopped/);
  docker(['start', ...ids]);
  await until('the boxes to be back', async () => (await boxes()) === 2);
  assert.equal(out(await run(ana, chat, 'cat state.txt')), 'begun');
  const other = await session(ben);
  assert.doesNotMatch(out(await run(ben, other, `cat /workspaces/default/${chat}/files/state.txt 2>&1`)), /begun/);
});

test('without a Code box nobody runs commands, not even the owner', async () => {
  compose(['stop', 'code']);
  await until('the boxes to go', async () => (await boxes()) === 0);
  for (const who of [owner, ana]) assert.equal((await call(who, 'GET', '/api/code/access')).json.commands, 'off');
  const chat = await session(owner);
  const r = await run(owner, chat, 'id > proof.txt; id');
  assert.equal(r.ok, false);
  assert.doesNotMatch(JSON.stringify(r), /uid=/);
  assert.deepEqual((await call(owner, 'GET', `/api/chats/${chat}/files`)).json.files, []);
  compose(['start', 'code']);
  await until('the boxes to be back', async () => (await boxes()) === 2);
});

test('with internet access on, private networks stay out of reach', async () => {
  const online = { ...ENV, CODE_NETWORK: 'bridge' };
  compose(['up', '-d', '--no-build', 'code'], { env: online });
  await until('the online boxes', async () => (await boxes()) === 2);
  assert.deepEqual((await call(ana, 'GET', '/api/code/access')).json, { commands: 'isolated', internet: true });
  const appIp = docker(['inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', compose(['ps', '-q', 'app'])]);
  const chat = await session(ana);
  const seen = out(await run(ana, chat, `
curl -sm 15 -o /dev/null https://example.com; echo "web $?"
gateway=$(ip route 2>/dev/null | awk '/default/ {print $3}'); [ -z "$gateway" ] && gateway=$(awk '$2=="00000000" {print $3}' /proc/net/route | sed 's/\\(..\\)\\(..\\)\\(..\\)\\(..\\)/0x\\4 0x\\3 0x\\2 0x\\1/' | xargs printf "%d.%d.%d.%d")
for host in "${appIp}:3001" "$gateway:${PORT}" "$gateway:22" "169.254.169.254" "192.168.65.254:${PORT}" "10.0.0.1" "192.168.1.1"; do curl -sm 3 -o /dev/null "http://$host/"; echo "$host $?"; done
curl -sm 3 --resolve inner.test:80:${appIp} http://inner.test:3001/health; echo "named $?"`));
  assert.match(seen, /^web 0$/m, seen);
  for (const line of seen.split('\n').slice(1)) assert.doesNotMatch(line, / 0$|"status"/, seen);
  assert.equal(out(await run(ana, chat, 'npm view is-odd version >/dev/null && pip download -q --no-deps -d . six && ls *.whl | wc -l', { seconds: 60 })), '1');
  compose(['up', '-d', '--no-build', 'code']);
  await until('the offline boxes', async () => (await boxes()) === 2);
});

test('data survives removing and recreating every container', async () => {
  const chat = await session(ana);
  await run(ana, chat, 'echo still-here > keep.txt');
  compose(['down']);
  compose(['up', '-d', '--no-build']);
  await until('the app', async () => (await fetch(ORIGIN + '/health')).ok);
  assert.equal((await call(ana, 'GET', `/api/chats/${chat}/file?path=keep.txt`)).json.text, 'still-here\n');
});

test('a backup survives losing the data, and one command brings everything back', async () => {
  const before = (await call(ana, 'GET', '/api/chats')).json.length;
  assert.ok(before > 0);
  const made = await call(owner, 'POST', '/api/admin/backups', {});
  assert.equal(made.status, 200, made.text);
  const { name } = made.json.backups[0];
  assert.match(made.json.restore, /^docker compose run --rm app node server\/scripts\/backup\.js --restore$/);
  const restore = (allowFailure) => compose(['run', '--rm', '--no-deps', 'app', 'node', 'server/scripts/backup.js', '--restore', name], { allowFailure });
  assert.equal(restore(true).includes('Restored'), false, 'not while the server is running');
  compose(['stop', 'app']);
  docker(['run', '--rm', '-v', PROJECT + '_data:/data', '--entrypoint', 'sh', 'open-quill:local', '-c', 'rm -rf /data/data.db* /data/uploads']);
  assert.match(restore(), /Restored/);
  compose(['up', '-d', '--no-build']);
  await until('the app', async () => (await fetch(ORIGIN + '/health')).ok);
  assert.equal((await call(ana, 'GET', '/api/chats')).json.length, before, 'accounts, sign-ins and chats are back');
});