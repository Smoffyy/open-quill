import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { spawn, spawnSync } from 'child_process';
import { createCapture, posixScript } from './capture.js';
import { probeHostEnv } from './hostenv.js';

const DIR = '/run/open-quill';
const ROOT = '/workspaces';
const APP = 1000;
const FIRST_UID = 20000;
const SLOTS = 64;
const FOLDER_MODE = 0o2770;
const OPEN_MODE = 0o710;
const SHUT_MODE = 0o700;
const DRAIN_MS = 250;
const WATCH_MS = 500;
const MAX_FILES = 200000;
const BODY_MAX = 4 * 1024 * 1024;
const WORKSPACE = /^[a-z0-9_-]+\/[A-Za-z0-9_-]+$/;
const BLOCKED_V4 = '0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.0.0.0/24, 192.0.2.0/24, 192.168.0.0/16, 198.18.0.0/15, 198.51.100.0/24, 203.0.113.0/24, 224.0.0.0/3';

const BLOCKED_V6 = '2001::/32, 2001:db8::/32, 2002::/16';
const HOST_BRIDGES = ['docker0', 'podman0'];

const log = (...args) => console.log('[code box]', ...args);
const fail = (message) => { console.error('[code box]', message); process.exit(1); };

function claimSlot() {
  for (let slot = 1; slot <= SLOTS; slot++) {
    const fd = fs.openSync(path.join(DIR, `box-${slot}.lock`), 'w', 0o600);
    if (spawnSync('flock', ['-n', '3'], { stdio: ['ignore', 'ignore', 'ignore', fd] }).status === 0) return slot;
    fs.closeSync(fd);
  }
  return fail(`All ${SLOTS} slots are taken.`);
}

if (process.platform !== 'linux' || process.getuid() !== 0) fail('This runs only as root inside the Code box container.');
fs.chownSync(DIR, 0, APP);
fs.chmodSync(DIR, 0o750);

const SLOT = claimSlot();
const UID = FIRST_UID + SLOT;
const SOCKET = path.join(DIR, `box-${SLOT}.sock`);
const asUser = { uid: UID, gid: UID, cwd: '/', stdio: 'ignore' };
const online = Object.values(os.networkInterfaces()).flat().some(n => !n.internal);

function closeNetwork() {
  const dns = fs.readFileSync('/etc/resolv.conf', 'utf8').split('\n').map(l => /^nameserver\s+(\d+\.\d+\.\d+\.\d+)\s*$/.exec(l)?.[1]).filter(Boolean);
  const allowDns = dns.length ? `ip daddr { ${[...new Set(dns)].join(', ')} } meta l4proto { tcp, udp } th dport 53 accept` : '';
  const rules = `table inet openquill
delete table inet openquill
table inet openquill {
  chain output {
    type filter hook output priority 0; policy accept;
    meta skuid ${FIRST_UID}-${FIRST_UID + SLOTS} jump commands
  }
  chain commands {
    oifname "lo" accept
    ${allowDns}
    ip daddr { ${BLOCKED_V4} } reject
    ip6 daddr != 2000::/3 reject
    ip6 daddr { ${BLOCKED_V6} } reject
  }
}
`;
  const r = spawnSync('nft', ['-f', '-'], { input: rules, encoding: 'utf8' });
  if (r.status !== 0) fail(`Internet access is on, but private networks could not be blocked, so this box will not start. ${r.stderr || r.error?.message || ''}`);
}

function find(dir, ...args) {
  const r = spawnSync('find', ['-P', dir, '-xdev', ...args], { stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' });
  if (r.status !== 0) console.error('[code box] find', args.join(' '), r.stderr);
}

const isFolder = (dir) => !!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory();

function lockFolder(dir) {
  fs.lchownSync(dir, APP, APP);
  fs.chmodSync(dir, FOLDER_MODE);
}

function openWorkspace({ holder, dir }) {
  find(dir, '(', '!', '-user', String(UID), '-o', '!', '-group', String(APP), ')', '-exec', 'chown', '-h', `${UID}:${APP}`, '{}', '+');
  fs.chmodSync(dir, FOLDER_MODE);
  fs.lchownSync(holder, APP, UID);
  fs.chmodSync(holder, OPEN_MODE);
}

function shut(holder) {
  fs.lchownSync(holder, APP, APP);
  fs.chmodSync(holder, SHUT_MODE);
}

function closeWorkspace({ holder, dir }) {
  shut(holder);
  spawnSync('setfacl', ['-R', '-P', '-b', '-k', dir], { stdio: 'ignore' });
  find(dir, '!', '-type', 'f', '!', '-type', 'd', '!', '-type', 'l', '-delete');
  find(dir, '!', '-group', String(APP), '-exec', 'chgrp', '-h', String(APP), '{}', '+');
  find(dir, '-type', 'd', '(', '!', '-perm', '-2770', '-o', '-perm', '/1000', ')', '-exec', 'chmod', 'ug+rwx,g+s,o-t', '{}', '+');
  find(dir, '-type', 'f', '!', '-perm', '-0660', '-exec', 'chmod', 'ug+rw', '{}', '+');
  lockFolder(dir);
}

function prepareWorkspaces() {
  fs.chownSync(ROOT, APP, APP);
  fs.chmodSync(ROOT, 0o711);
  for (const db of fs.readdirSync(ROOT, { withFileTypes: true })) {
    if (!db.isDirectory()) continue;
    const base = path.join(ROOT, db.name);
    fs.chmodSync(base, 0o711);
    for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const holder = path.join(base, entry.name);
      const dir = path.join(holder, 'files');
      const st = fs.lstatSync(holder);
      if (st.gid === UID && isFolder(dir)) closeWorkspace({ holder, dir });
      else if (st.gid === UID || st.mode & 0o007) shut(holder);
    }
  }
}

function survivors() {
  let n = 0;
  for (const pid of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
      if (Number(/^Uid:\s+(\d+)/m.exec(status)?.[1]) === UID && !/^State:\s+[ZX]/m.test(status)) n++;
    } catch {}
  }
  return n;
}

const killAll = () => spawnSync('/bin/bash', ['-c', 'kill -KILL -1'], asUser);

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function endEverything() {
  for (let i = 0; i < 100; i++) {
    killAll();
    if (!survivors()) return;
    await pause(20);
  }
  fail('A command could not be stopped, so the box is restarting.');
}

function clearLeftovers() {
  spawnSync('ipcrm', ['--all'], asUser);
  for (const dir of ['/tmp', '/dev/shm', '/dev/mqueue']) {
    if (fs.existsSync(dir)) spawnSync('find', [dir, '-mindepth', '1', '-delete'], { stdio: 'ignore' });
  }
}

function commandEnv(dir) {
  const home = path.join(dir, '.home');
  const quick = online ? {} : { NPM_CONFIG_FETCH_RETRIES: '0', PIP_RETRIES: '0', PIP_DEFAULT_TIMEOUT: '3' };
  return {
    HOME: home, USER: `quill${SLOT}`, LOGNAME: `quill${SLOT}`, SHELL: '/bin/bash', TERM: 'dumb', LANG: 'C.UTF-8', TMPDIR: '/tmp',
    PATH: `${home}/.local/bin:/usr/local/bin:/usr/bin:/bin`, OQ_WORKSPACE: dir, CI: '1', NO_COLOR: '1',
    PIP_BREAK_SYSTEM_PACKAGES: '1', PIP_DISABLE_PIP_VERSION_CHECK: '1', NPM_CONFIG_PREFIX: `${home}/.local`,
    NPM_CONFIG_FUND: 'false', NPM_CONFIG_AUDIT: 'false', NPM_CONFIG_UPDATE_NOTIFIER: 'false', ...quick
  };
}

function du(dir, flag) {
  return new Promise((resolve) => {
    const child = spawn('du', ['-sx', flag, dir], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (b) => { out += b; });
    child.on('error', () => resolve(0));
    child.on('close', () => resolve(parseInt(out, 10) || 0));
  });
}

async function overLimit(dir, maxBytes) {
  const [kb, files] = await Promise.all([du(dir, '-k'), du(dir, '--inodes')]);
  return kb * 1024 > maxBytes || files > MAX_FILES;
}

let current = null;

function execute(job, dir) {
  const base = job.cwd ? `${dir}/${job.cwd}` : dir;
  const maxFileKb = job.maxBytes ? Math.ceil(job.maxBytes / 1024) : undefined;
  const script = `umask 0007
echo 1000 > /proc/self/oom_score_adj 2>/dev/null
ulimit -c 0
mkdir -p "$HOME"
${posixScript(base, job.cmd, { cpuSeconds: job.cpuSeconds, maxFileKb })}`;
  return new Promise((resolve) => {
    let reason = null;
    let watch = null;
    const child = spawn('/bin/bash', ['-c', script], { ...asUser, env: commandEnv(dir), detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const stop = (why) => { reason ||= why; killAll(); };
    current.stop = stop;
    if (current.stopped) stop('stopped');
    const capture = createCapture(() => stop('flood'));
    child.stdout.on('data', (b) => capture.push('out', b));
    child.stderr.on('data', (b) => capture.push('err', b));
    const timer = setTimeout(() => stop('timeout'), job.timeoutMs);
    const measure = async () => {
      const started = Date.now();
      const over = await overLimit(dir, job.maxBytes);
      if (!watch) return;
      if (over) stop('storage');
      else watch = setTimeout(measure, Math.max(WATCH_MS, (Date.now() - started) * 5));
    };
    if (job.maxBytes) watch = setTimeout(measure, WATCH_MS);
    const done = (r) => {
      clearTimeout(watch);
      watch = null;
      clearTimeout(timer);
      resolve({ ...capture.read(), reason, ...r });
    };
    child.on('error', (e) => done({ reason: 'failed', message: e.message }));
    child.on('close', (code) => done({ code }));
    child.on('exit', (code) => setTimeout(() => done({ code }), DRAIN_MS));
  });
}

function workspaceFor(workspace) {
  if (typeof workspace !== 'string' || !WORKSPACE.test(workspace)) throw new Error('Unknown workspace.');
  const holder = path.join(ROOT, workspace);
  const dir = path.join(holder, 'files');
  if (!isFolder(dir) || fs.realpathSync(dir) !== dir) throw new Error('Unknown workspace.');
  return { holder, dir };
}

function cleanJob(body) {
  const cwd = String(body.cwd || '');
  if (cwd.startsWith('/') || cwd.includes('\0') || cwd.split('/').includes('..')) throw new Error('Unknown folder.');
  const number = (v, max) => Math.min(max, Math.max(0, Math.floor(Number(v)) || 0));
  return { id: String(body.id), cwd, cmd: String(body.cmd), timeoutMs: number(body.timeoutMs, 600000) || 60000, cpuSeconds: number(body.cpuSeconds, 700) || 90, maxBytes: number(body.maxBytes, Number.MAX_SAFE_INTEGER) };
}

async function run(body) {
  const space = workspaceFor(body.workspace);
  const job = cleanJob(body);
  current = { id: job.id, stop: null, stopped: false };
  try {
    openWorkspace(space);
    return await execute(job, space.dir);
  } finally {
    await endEverything();
    closeWorkspace(space);
    clearLeftovers();
    current = null;
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > BODY_MAX) reject(new Error('That command is too long.'));
      else chunks.push(c);
    });
    req.on('error', reject);
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { reject(e); } });
  });
}

const ENV = probeHostEnv();

const ROUTES = {
  __proto__: null,
  'GET /info': async () => ({ slot: SLOT, idle: !current, internet: online, env: { ...ENV, isolated: true, internet: online } }),
  'POST /run': async (body) => {
    if (current) throw new Error('This box is already running a command.');
    return run(body);
  },
  'POST /stop': async (body) => {
    if (current?.id === body.id) {
      current.stopped = true;
      current.stop?.('stopped');
    }
    return { ok: true };
  },
  'POST /release': async (body) => {
    if (current) throw new Error('This box is already running a command.');
    closeWorkspace(workspaceFor(body.workspace));
    return { ok: true };
  }
};

if (HOST_BRIDGES.some(name => fs.existsSync('/sys/class/net/' + name))) fail('This box shares the network of the machine it runs on, so it will not start. Set CODE_NETWORK to none or bridge.');
if (online) closeNetwork();
prepareWorkspaces();
clearLeftovers();
fs.rmSync(SOCKET, { force: true });

const server = http.createServer(async (req, res) => {
  const route = ROUTES[`${req.method} ${req.url}`];
  const answer = (status, value) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
  if (!route) return answer(404, { error: 'not found' });
  try { return answer(200, await route(await readBody(req))); }
  catch (e) { return answer(400, { error: e.message }); }
});
server.requestTimeout = 0;
server.listen(SOCKET, () => {
  fs.chownSync(SOCKET, 0, APP);
  fs.chmodSync(SOCKET, 0o660);
  log(`box ${SLOT} is ready, ${online ? 'with internet access and private networks blocked' : 'with no network access'}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));