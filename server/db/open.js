import fs from 'fs';
import crypto from 'crypto';
import Database from 'better-sqlite3-multiple-ciphers';
import { dataPath } from '../lib/core/dataroot.js';

export const FILE = dataPath('data.db');
export const KEYFILE = dataPath('.dbkey');
const HEX_KEY = /^[0-9a-fA-F]{64}$/;
const BUSY_TIMEOUT_MS = 5000;

export function givenKey() {
  const file = String(process.env.DB_ENCRYPTION_KEY_FILE || '').trim();
  const key = String((file ? fs.readFileSync(file, 'utf8') : process.env.DB_ENCRYPTION_KEY) || '').trim();
  if (file && !key) throw new Error(`[db] ${file} is empty. DB_ENCRYPTION_KEY_FILE must name a file that holds the database key.`);
  return key;
}

export function storedKey(file = KEYFILE) {
  try { return fs.readFileSync(file, 'utf8').trim(); }
  catch (e) {
    if (e?.code === 'ENOENT') return '';
    throw e;
  }
}

export function loadKey() {
  const known = givenKey() || storedKey();
  if (known) return known;
  const key = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(KEYFILE, key, { mode: 0o600 });
  try { fs.chmodSync(KEYFILE, 0o600); } catch {}
  return key;
}

function keyPragma(key) {
  if (HEX_KEY.test(key)) return `key="x'${key.toLowerCase()}'"`;
  return `key='${key.replace(/'/g, "''")}'`;
}

export function openDatabase(file, key, options = {}) {
  const sdb = new Database(file, options);
  sdb.pragma(`cipher='sqlcipher'`);
  sdb.pragma(keyPragma(key));
  try {
    sdb.prepare('SELECT count(*) FROM sqlite_master').get();
  } catch (e) {
    sdb.close();
    throw e;
  }
  sdb.pragma(`busy_timeout = ${BUSY_TIMEOUT_MS}`);
  return sdb;
}