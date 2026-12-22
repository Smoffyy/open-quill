import fs from 'fs';
import crypto from 'crypto';
import Database from 'better-sqlite3-multiple-ciphers';
import { DATA_ROOT, dataPath } from './lib/core/dataroot.js';
import { migrate } from './db/schema.js';
import { createCollections } from './db/queries.js';
import { runUpgrades } from './db/upgrades.js';
import { auditCategory } from './lib/audit/auditcategory.js';

fs.mkdirSync(DATA_ROOT, { recursive: true });
const FILE = dataPath('data.db');
const KEYFILE = dataPath('.dbkey');
const HEX_KEY = /^[0-9a-fA-F]{64}$/;
const BUSY_TIMEOUT_MS = 5000;

function loadKey() {
  const file = String(process.env.DB_ENCRYPTION_KEY_FILE || '').trim();
  const env = file ? fs.readFileSync(file, 'utf8') : process.env.DB_ENCRYPTION_KEY;
  if (env && env.trim()) return env.trim();
  if (file) throw new Error(`[db] ${file} is empty. DB_ENCRYPTION_KEY_FILE must name a file that holds the database key.`);
  try {
    const k = fs.readFileSync(KEYFILE, 'utf8').trim();
    if (k) return k;
  } catch (e) { if (e?.code !== 'ENOENT') throw e; }
  const k = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(KEYFILE, k, { mode: 0o600 });
  try { fs.chmodSync(KEYFILE, 0o600); } catch {}
  return k;
}

function keyPragma(key) {
  if (HEX_KEY.test(key)) return `key="x'${key.toLowerCase()}'"`;
  return `key='${key.replace(/'/g, "''")}'`;
}

const KEY = loadKey();

export const deriveKey = (label) => Buffer.from(crypto.hkdfSync('sha256', Buffer.from(KEY), Buffer.alloc(0), Buffer.from('open-quill ' + label), 32));
const sdb = new Database(FILE);
try { fs.chmodSync(FILE, 0o600); } catch {}
sdb.pragma(`cipher='sqlcipher'`);
sdb.pragma(keyPragma(KEY));

try {
  sdb.prepare('SELECT count(*) FROM sqlite_master').get();
} catch (e) {
  throw new Error(`[db] Cannot open encrypted database (${e.message}). The encryption key does not match this data.db. Set DB_ENCRYPTION_KEY or restore the original server/.dbkey.`, { cause: e });
}

sdb.pragma('journal_mode = WAL');
sdb.pragma('synchronous = NORMAL');
sdb.pragma('foreign_keys = ON');
sdb.pragma(`busy_timeout = ${BUSY_TIMEOUT_MS}`);

migrate(sdb);

sdb.function('oq_icontains', { deterministic: true }, (hay, needle) => {
  if (typeof hay !== 'string' || !hay || !needle) return 0;
  return hay.toLowerCase().includes(needle) ? 1 : 0;
});

sdb.function('oq_audit_category', { deterministic: true }, (action) => auditCategory(action));

export function tx(fn) { return sdb.transaction(fn)(); }

export const uid = () => crypto.randomUUID();
let lastTs = 0;
export const now = () => { const t = Date.now(); lastTs = t > lastTs ? t : lastTs + 1; return lastTs; };

export const db = createCollections(sdb);

const sGet = sdb.prepare('SELECT value FROM settings WHERE key=?');
const sSet = sdb.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
const sDel = sdb.prepare('DELETE FROM settings WHERE key=?');
const sKeys = sdb.prepare('SELECT key FROM settings WHERE key LIKE ?');
const pingStmt = sdb.prepare('SELECT 1 AS ok');

const settingsCache = new Map();
let settingsRev = 0;

export const settingsVersion = () => settingsRev;

export function getSetting(key, fallback = null) {
  if (settingsCache.has(key)) {
    const hit = settingsCache.get(key);
    return hit === undefined ? fallback : hit;
  }
  const r = sGet.get(key);
  let val;
  if (!r) val = undefined;
  else { try { val = JSON.parse(r.value); } catch { val = undefined; } }
  settingsCache.set(key, val);
  return val === undefined ? fallback : val;
}

export function setSetting(key, value) {
  sSet.run(key, JSON.stringify(value));
  settingsCache.set(key, value);
  settingsRev++;
}

export function delSetting(key) {
  sDel.run(key);
  settingsCache.delete(key);
  settingsRev++;
}

export function settingKeysWithPrefix(prefix) {
  return sKeys.all(prefix + '%').map(r => r.key);
}

export function pingDb() {
  return sdb.open && pingStmt.get()?.ok === 1;
}

export function dbFiles() {
  return { db: FILE, wal: FILE + '-wal' };
}

function checkpoint() {
  if (!sdb.open) return;
  try { sdb.pragma('wal_checkpoint(TRUNCATE)'); } catch (e) { console.error('[db] checkpoint failed', e.message); }
}

const shutdownHooks = [];

export function onShutdown(fn) { shutdownHooks.push(fn); }

function runShutdownHooks() {
  for (const fn of shutdownHooks.splice(0)) {
    try { fn(); } catch (e) { console.error('[db] shutdown hook failed', e.message); }
  }
}

export function closeDb() {
  runShutdownHooks();
  if (!sdb.open) return;
  checkpoint();
  sdb.close();
}

process.on('exit', () => {
  runShutdownHooks();
  checkpoint();
});

runUpgrades({ db, tx, uid, getSetting, setSetting });

export default db;