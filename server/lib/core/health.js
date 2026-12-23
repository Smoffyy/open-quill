import fs from 'fs';
import os from 'os';
import path from 'path';
import { performance } from 'perf_hooks';
import { pingDb, dbFiles } from '../../db.js';
import { DATA_ROOT } from './dataroot.js';
import { APP_VERSION, INSTALL } from './appversion.js';
import { getProviders } from '../catalog/providers.js';
import { fetchListing } from '../catalog/listing.js';
import * as mcp from '../mcp/index.js';
import { commandPolicy, trustedPeople } from '../authz/commands.js';
import { backupStatus } from '../backups/schedule.js';
import { boxStatus, refreshBoxes } from '../../sandbox.js';

const PROVIDER_PROBE_MS = 5000;
const PROVIDER_CACHE_MS = 30000;
const startedAt = Date.now();
let loopMark = performance.eventLoopUtilization();

const runtime = { clientDist: null, websocket: null };
let providerCache = { at: 0, results: null };

export function configureHealth({ clientDist, websocket }) {
  runtime.clientDist = clientDist;
  runtime.websocket = websocket;
}

function timed(fn) {
  const started = performance.now();
  try {
    const detail = fn();
    return { status: 'ok', ms: Math.round(performance.now() - started), ...detail };
  } catch (e) {
    return { status: 'down', ms: Math.round(performance.now() - started), error: String(e?.message || e) };
  }
}

function interfaceCheck() {
  const index = runtime.clientDist && path.join(runtime.clientDist, 'index.html');
  if (index && fs.existsSync(index)) return { status: 'ok', mode: 'bundle' };
  return { status: 'skipped', mode: 'dev server' };
}

export function healthChecks() {
  return {
    api: { status: 'ok' },
    database: timed(() => {
      if (!pingDb()) throw new Error('The database did not answer.');
    }),
    storage: timed(() => {
      fs.accessSync(DATA_ROOT, fs.constants.R_OK | fs.constants.W_OK);
    }),
    websocket: runtime.websocket ? { status: 'ok', clients: runtime.websocket.clients.size } : { status: 'down', error: 'The WebSocket server is not running.' },
    interface: interfaceCheck()
  };
}

export function overallStatus(checks) {
  return Object.values(checks).some(c => c.status === 'down') ? 'down' : 'ok';
}

export function publicHealth() {
  const checks = healthChecks();
  const summary = {};
  for (const [name, c] of Object.entries(checks)) summary[name] = c.status;
  return { status: overallStatus(checks), checks: summary };
}

function withTimeout(promise, ms, fallback) {
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(fallback), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function failureReason(e) {
  return String(e?.cause?.code || e?.code || e?.message || e).slice(0, 200);
}

async function probeProvider(prov) {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  try {
    const r = await withTimeout(fetchListing(prov, PROVIDER_PROBE_MS), PROVIDER_PROBE_MS, { error: `No answer within ${PROVIDER_PROBE_MS / 1000} seconds.` });
    if (r.error) return { id: prov.id, name: prov.name || prov.type, type: prov.type, status: 'down', ms: elapsed(), error: r.error };
    return { id: prov.id, name: prov.name || prov.type, type: prov.type, status: 'ok', ms: elapsed(), models: r.ids.length };
  } catch (e) {
    return { id: prov.id, name: prov.name || prov.type, type: prov.type, status: 'down', ms: elapsed(), error: failureReason(e) };
  }
}

async function providerHealth(fresh) {
  if (!fresh && providerCache.results && Date.now() - providerCache.at < PROVIDER_CACHE_MS) return providerCache.results;
  const results = await Promise.all(getProviders().map(probeProvider));
  providerCache = { at: Date.now(), results };
  return results;
}

function mcpHealth() {
  return mcp.list().filter(s => s.enabled).map(s => ({
    id: s.id,
    name: s.name,
    status: s.status === 'connected' ? 'ok' : s.status === 'error' ? 'down' : 'pending',
    tools: (s.tools || []).length,
    error: s.error || ''
  }));
}

function fileSize(p) {
  try { return fs.statSync(p).size; } catch { return 0; }
}

function storageStats() {
  const files = dbFiles();
  const out = { dbBytes: fileSize(files.db), walBytes: fileSize(files.wal), freeBytes: null, totalBytes: null };
  try {
    const st = fs.statfsSync(DATA_ROOT);
    out.freeBytes = st.bavail * st.bsize;
    out.totalBytes = st.blocks * st.bsize;
  } catch {}
  return out;
}

function eventLoopStats() {
  const now = performance.eventLoopUtilization();
  const since = performance.eventLoopUtilization(now, loopMark);
  loopMark = now;
  return { utilization: Math.round(since.utilization * 1000) / 1000 };
}

export async function systemHealth({ fresh = false, activeTurns = 0 } = {}) {
  const checks = healthChecks();
  const providers = await providerHealth(fresh);
  await refreshBoxes(fresh);
  const memory = process.memoryUsage();
  return {
    status: overallStatus(checks),
    checks,
    providers,
    mcp: mcpHealth(),
    version: APP_VERSION,
    install: INSTALL,
    node: process.version,
    platform: `${os.platform()} ${os.arch()}`,
    startedAt,
    uptimeMs: Date.now() - startedAt,
    activeTurns,
    memory: { rssBytes: memory.rss, heapUsedBytes: memory.heapUsed, heapTotalBytes: memory.heapTotal },
    eventLoop: eventLoopStats(),
    storage: storageStats(),
    code: { policy: commandPolicy(), trusted: trustedPeople(), ...boxStatus() },
    backups: backupStatus()
  };
}