import fs from 'fs';
import path from 'path';
import http from 'http';
import { list } from './files.js';
import { lockWorkspace, unlockWorkspace, isBusy, whenFree, BUSY_MESSAGE } from './lock.js';
import { fileError } from '../lib/core/fileerror.js';

const DIR = process.env.CODE_RUNNER_DIR || '';
const SOCKET = /^box-\d+\.sock$/;
const REFRESH_MS = 5000;
const ANSWER_MS = 3000;
const CLEANUP_MS = 30000;
const GONE = new Set(['ENOENT', 'ECONNREFUSED']);

export const NO_BOX = 'The Code box is not running, so commands cannot run right now. Files can still be read and changed.';

export const isolatedCommands = !!DIR;

const boxes = new Map();
const waiting = [];
let checkedAt = 0;
let checking = null;

function ask(box, method, route, { body, timeoutMs = ANSWER_MS } = {}) {
  const payload = body === undefined ? null : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request({
      socketPath: path.join(DIR, box.name), method, path: route, agent: false,
      headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('error', reject);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }); }
        catch (e) { reject(e); }
      });
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('The Code box did not answer in time.')));
    req.on('error', reject);
    req.end(payload);
  });
}

function settle(box) {
  if (!box.key) return;
  unlockWorkspace(box.key);
  box.key = '';
  box.userId = '';
}

async function check(box) {
  try {
    const { status, body } = await ask(box, 'GET', '/info');
    box.info = status === 200 ? body : null;
    if (box.lost && body?.idle) { box.lost = false; settle(box); }
  } catch (e) {
    box.info = null;
    if (box.lost && GONE.has(e.code)) { box.lost = false; settle(box); }
  }
}

async function look() {
  let names = [];
  try { names = fs.readdirSync(DIR).filter(n => SOCKET.test(n)); } catch {}
  for (const name of names) if (!boxes.has(name)) boxes.set(name, { name, info: null, key: '', userId: '', lost: false, last: '' });
  await Promise.all([...boxes.values()].map(async (box) => {
    if (box.key && !box.lost) return;
    await check(box);
    if (!box.info && !box.key && !names.includes(box.name)) boxes.delete(box.name);
  }));
  checkedAt = Date.now();
  next();
}

export function refreshBoxes(force = false) {
  if (!isolatedCommands) return Promise.resolve();
  if (!force && boxesReady() && Date.now() - checkedAt < REFRESH_MS) return checking || Promise.resolve();
  checking ||= look().finally(() => { checking = null; });
  return checking;
}

export function watchBoxes() {
  if (!isolatedCommands) return;
  refreshBoxes(true);
  setInterval(() => refreshBoxes(true), REFRESH_MS).unref();
}

const ready = () => [...boxes.values()].filter(b => b.info);

export const boxesReady = () => ready().length > 0;
export const boxEnv = () => ready()[0]?.info.env || null;

export function boxStatus() {
  const up = ready();
  return { boxes: up.length, busy: up.filter(b => b.key).length, internet: up.some(b => b.info.internet) };
}

const shareOf = (total) => Math.max(1, Math.ceil(total / 2));

function pick(job) {
  const up = ready();
  if (up.filter(b => b.key && b.userId === job.userId).length >= shareOf(up.length)) return null;
  const free = up.filter(b => !b.key);
  return free.find(b => b.last === job.key) || free[0] || null;
}

function next() {
  if (waiting.length && !boxesReady() && ![...boxes.values()].some(b => b.key)) {
    for (const w of waiting.splice(0)) w.give(null);
    return;
  }
  for (let i = 0; i < waiting.length; i++) {
    const box = pick(waiting[i].job);
    if (!box) continue;
    const [w] = waiting.splice(i--, 1);
    claim(box, w.job);
    w.give(box);
  }
}

function claim(box, job) {
  box.key = job.key;
  box.userId = job.userId;
  box.last = job.key;
}

function takeBox(job, signal) {
  const box = pick(job);
  if (box) { claim(box, job); return Promise.resolve(box); }
  if (!boxesReady()) return Promise.resolve(null);
  return new Promise((resolve) => {
    const onAbort = () => {
      const at = waiting.findIndex(w => w.job === job);
      if (at !== -1) waiting.splice(at, 1);
      resolve('stopped');
    };
    waiting.push({ job, give: (b) => { signal?.removeEventListener('abort', onAbort); resolve(b); } });
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function freeWithin(key, ms) {
  if (!isBusy(key)) return true;
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    whenFree(key, () => { clearTimeout(timer); resolve(true); });
  });
}

export async function runInBox(job, signal) {
  const empty = { transcript: '', stderr: '' };
  if (signal?.aborted) return { ...empty, reason: 'stopped' };
  if (!await freeWithin(job.key, CLEANUP_MS)) return { ...empty, reason: 'failed', message: BUSY_MESSAGE };
  await refreshBoxes();
  const box = await takeBox(job, signal);
  if (box === 'stopped') return { ...empty, reason: 'stopped' };
  if (!box) return { ...empty, reason: 'unavailable', message: NO_BOX };

  try { lockWorkspace(job.key, list(job.key)); }
  catch (e) { box.key = ''; box.userId = ''; next(); return { ...empty, reason: 'failed', message: fileError(e) }; }

  const id = `${job.key}-${Date.now()}`;
  const stop = () => { ask(box, 'POST', '/stop', { body: { id } }).catch(() => {}); };
  signal?.addEventListener('abort', stop, { once: true });
  try {
    const { workspace, cwd, cmd, timeoutMs, cpuSeconds, maxBytes } = job;
    const { status, body } = await ask(box, 'POST', '/run', { body: { id, workspace, cwd, cmd, timeoutMs, cpuSeconds, maxBytes }, timeoutMs: timeoutMs + CLEANUP_MS });
    settle(box);
    if (status !== 200) return { ...empty, reason: 'failed', message: body.error || 'The Code box refused the command.' };
    return body;
  } catch (e) {
    console.error('[code box]', box.name, e.message);
    box.info = null;
    box.lost = true;
    return { ...empty, reason: 'unavailable', message: 'The Code box stopped before the command finished. It may have run out of memory.' };
  } finally {
    signal?.removeEventListener('abort', stop);
    if (box.lost) refreshBoxes(true);
    else next();
  }
}

export async function releaseInBox(workspace) {
  await refreshBoxes(true);
  const box = ready().find(b => !b.key);
  if (!box) throw new Error(NO_BOX);
  const { status, body } = await ask(box, 'POST', '/release', { body: { workspace }, timeoutMs: CLEANUP_MS });
  if (status !== 200) throw new Error(body.error);
}