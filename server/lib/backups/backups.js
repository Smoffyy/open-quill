import fs from 'fs';
import path from 'path';
import { DATA_ROOT, DB_NAME, dataPath } from '../core/dataroot.js';
import { FILE, KEYFILE, givenKey, storedKey, openDatabase } from '../../db/open.js';
import { LATEST_VERSION } from '../../db/schema.js';
import { APP_VERSION } from '../core/appversion.js';
import { isSessionKey } from '../../sandbox/paths.js';

export const KINDS = ['daily', 'manual', 'update'];
export const DEFAULT_KEEP = 7;
const KEEP = { __proto__: null, manual: 5, update: 3 };
const NAME = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z-(daily|manual|update)$/;
const MANIFEST = 'backup.json';
const PARTIAL = '.partial';
const SET_ASIDE = 'replaced-';
const ABANDONED_MS = 24 * 60 * 60 * 1000;
const HELD_BRIEFLY = new Set(['EPERM', 'EACCES', 'EBUSY']);
const RENAME_TRIES = 20;
const RENAME_WAIT_MS = 250;
const NOT_COPIED = new Set(['backups', 'databases', '.env', '.dbkey', 'data.db', 'data.db-wal', 'data.db-shm', 'data.db-journal']);

const CUSTOM_ROOT = String(process.env.OPEN_QUILL_BACKUP_DIR || '').trim();
export const BACKUP_ROOT = CUSTOM_ROOT ? path.join(path.resolve(CUSTOM_ROOT), DB_NAME) : dataPath('backups');

const stamp = (at) => new Date(at).toISOString().slice(0, 19).replace(/:/g, '-') + 'Z';

export function versionOf(sdb) {
  let app = '';
  try { app = JSON.parse(sdb.prepare("SELECT value FROM settings WHERE key = 'app_version'").get()?.value || '""'); } catch {}
  return { schema: sdb.pragma('user_version', { simple: true }), app: String(app) };
}

export function listBackups() {
  let names = [];
  try { names = fs.readdirSync(BACKUP_ROOT); } catch {}
  const out = [];
  for (const name of names.filter(n => NAME.test(n)).sort().reverse()) {
    try { out.push({ name, ...JSON.parse(fs.readFileSync(path.join(BACKUP_ROOT, name, MANIFEST), 'utf8')) }); } catch {}
  }
  return out;
}

function belongsToSession(parts) {
  if (parts[0] !== 'sandbox' || parts.length < 2) return false;
  const key = parts[1] === '.meta' ? parts[2] : parts[1];
  return !!key && isSessionKey(key.replace(/\.(json|hist)$/, ''));
}

function* filesToCopy(parts = []) {
  for (const entry of fs.readdirSync(path.join(DATA_ROOT, ...parts), { withFileTypes: true })) {
    if (!parts.length && (NOT_COPIED.has(entry.name) || entry.name.startsWith(SET_ASIDE))) continue;
    const next = [...parts, entry.name];
    if (belongsToSession(next)) continue;
    if (entry.isDirectory()) yield* filesToCopy(next);
    else if (entry.isFile()) yield next;
  }
}

function sameFile(from, earlier) {
  const a = fs.statSync(from);
  const b = fs.statSync(earlier, { throwIfNoEntry: false });
  return !!b && a.size === b.size && Math.abs(a.mtimeMs - b.mtimeMs) < 5;
}

function copyFile(from, earlier, to) {
  if (earlier && sameFile(from, earlier)) {
    try {
      fs.linkSync(earlier, to);
      return 0;
    } catch {}
  }
  fs.copyFileSync(from, to);
  const { size, atime, mtime } = fs.statSync(from);
  fs.utimesSync(to, atime, mtime);
  return size;
}

function copyFiles(dir) {
  const previous = listBackups().find(b => b.files > 0);
  const earlierRoot = previous && path.join(BACKUP_ROOT, previous.name, 'files');
  const made = new Set();
  let files = 0;
  let added = 0;
  for (const parts of filesToCopy()) {
    const from = path.join(DATA_ROOT, ...parts);
    const to = path.join(dir, 'files', ...parts);
    if (!made.has(path.dirname(to))) {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      made.add(path.dirname(to));
    }
    try {
      added += copyFile(from, earlierRoot && path.join(earlierRoot, ...parts), to);
      files++;
    } catch (e) {
      if (e?.code !== 'ENOENT') throw e;
    }
  }
  return { files, added };
}

function copyDatabase(sdb, key, dir) {
  const file = path.join(dir, 'data.db');
  sdb.prepare('VACUUM INTO ?').run(file);
  const copy = openDatabase(file, key, { readonly: true });
  try {
    const result = copy.pragma('quick_check(1)', { simple: true });
    if (result !== 'ok') throw new Error('The copy of the database is damaged: ' + result);
  } finally { copy.close(); }
  if (!givenKey() && storedKey()) fs.copyFileSync(KEYFILE, path.join(dir, '.dbkey'));
  return fs.statSync(file).size;
}

function prune(kind, keep) {
  for (const old of listBackups().filter(b => b.kind === kind).slice(Math.max(1, keep))) {
    fs.rmSync(path.join(BACKUP_ROOT, old.name), { recursive: true, force: true });
  }
  for (const name of fs.readdirSync(BACKUP_ROOT).filter(n => n.endsWith(PARTIAL))) {
    const dir = path.join(BACKUP_ROOT, name);
    const { mtimeMs = Date.now() } = fs.statSync(dir, { throwIfNoEntry: false }) || {};
    if (Date.now() - mtimeMs > ABANDONED_MS) fs.rmSync(dir, { recursive: true, force: true });
  }
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function finish(from, to) {
  for (let tries = 1; ; tries++) {
    try { return fs.renameSync(from, to); }
    catch (e) {
      if (!HELD_BRIEFLY.has(e?.code) || tries >= RENAME_TRIES) throw e;
      sleep(RENAME_WAIT_MS);
    }
  }
}

function claimName(kind, at) {
  fs.mkdirSync(BACKUP_ROOT, { recursive: true, mode: 0o700 });
  for (let when = at; ; when += 1000) {
    const name = `${stamp(when)}-${kind}`;
    const dir = path.join(BACKUP_ROOT, name + PARTIAL);
    if (fs.existsSync(path.join(BACKUP_ROOT, name))) continue;
    try {
      fs.mkdirSync(dir, { mode: 0o700 });
      return { name, dir };
    } catch (e) { if (e?.code !== 'EEXIST') throw e; }
  }
}

export function createBackup(sdb, key, kind, { keep = KEEP[kind] || DEFAULT_KEEP, at = Date.now() } = {}) {
  const { name, dir } = claimName(kind, at);
  try {
    const { schema, app } = versionOf(sdb);
    const database = copyDatabase(sdb, key, dir);
    const { files, added } = kind === 'update' ? { files: 0, added: 0 } : copyFiles(dir);
    const manifest = { kind, at, app: app || (kind === 'update' ? '' : APP_VERSION), schema, database, files, added: database + added };
    fs.writeFileSync(path.join(dir, MANIFEST), JSON.stringify(manifest));
    finish(dir, path.join(BACKUP_ROOT, name));
    prune(kind, keep);
    return { name, ...manifest };
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}

function assertStopped() {
  if (!fs.existsSync(FILE)) return;
  let sdb;
  try { sdb = openDatabase(FILE, givenKey() || storedKey()); } catch { return; }
  try {
    sdb.pragma('busy_timeout = 500');
    if (sdb.pragma('journal_mode = DELETE', { simple: true }) !== 'delete') throw new Error('locked');
  } catch { throw new Error('Open Quill is still running. Stop it first, then restore.'); }
  finally { sdb.close(); }
}

function setAside(name, folder) {
  const from = dataPath(name);
  if (!fs.existsSync(from)) return;
  const to = path.join(folder, name);
  fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
  finish(from, to);
}

const SHARED_FOLDERS = new Set(['sandbox', path.join('sandbox', '.meta')]);

function restoreFiles(source, aside, folder = '') {
  for (const entry of fs.readdirSync(path.join(source, folder))) {
    const name = path.join(folder, entry);
    if (SHARED_FOLDERS.has(name)) {
      restoreFiles(source, aside, name);
      continue;
    }
    setAside(name, aside);
    fs.cpSync(path.join(source, name), dataPath(name), { recursive: true, preserveTimestamps: true });
  }
}

export function restoreBackup(name, at = Date.now()) {
  const backup = listBackups().find(b => b.name === name);
  if (!backup) throw new Error(`There is no backup named ${name || '(empty)'}.`);
  if (backup.schema > LATEST_VERSION) throw new Error(`That backup was made by a newer version of Open Quill (${backup.app}). Install that version first.`);
  const dir = path.join(BACKUP_ROOT, name);
  const savedKey = storedKey(path.join(dir, '.dbkey'));
  const key = givenKey() || savedKey || storedKey();
  openDatabase(path.join(dir, 'data.db'), key, { readonly: true }).close();
  assertStopped();
  const aside = dataPath(SET_ASIDE + stamp(at));
  for (const file of ['data.db', 'data.db-wal', 'data.db-shm']) setAside(file, aside);
  fs.copyFileSync(path.join(dir, 'data.db'), FILE);
  if (savedKey && savedKey !== storedKey()) {
    setAside('.dbkey', aside);
    fs.writeFileSync(KEYFILE, savedKey, { mode: 0o600 });
  }
  if (backup.files) restoreFiles(path.join(dir, 'files'), aside);
  return { backup, aside: fs.existsSync(aside) ? aside : '' };
}