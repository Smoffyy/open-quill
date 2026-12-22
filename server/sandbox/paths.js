import fs from 'fs';
import path from 'path';
import { dataPath, DB_NAME } from '../lib/core/dataroot.js';
import { normalizeRel } from './guard.js';
import { isBusy, BUSY_MESSAGE } from './lock.js';

export const SANDBOX_ROOT = dataPath('sandbox');
export const SESSION_ROOT = process.env.CODE_WORKSPACES ? path.join(process.env.CODE_WORKSPACES, DB_NAME) : SANDBOX_ROOT;
export const META_DIR = path.join(SANDBOX_ROOT, '.meta');

export const safeId = (chatId) => String(chatId).replace(/[^a-zA-Z0-9_-]/g, '');

const PROJECT_PREFIX = 'p-';

const ARTIFACT_PREFIX = 'a-';

export function projectKey(projectId) { return PROJECT_PREFIX + safeId(projectId); }
export function isProjectKey(key) { return String(key || '').startsWith(PROJECT_PREFIX); }
export function artifactKey(chatId) { return ARTIFACT_PREFIX + safeId(chatId); }

export function wsKey(chat) {
  if (!chat) return '';
  if (typeof chat === 'string') return safeId(chat);
  return chat.project_id ? projectKey(chat.project_id) : safeId(chat.id);
}

export const isSessionKey = (key) => !key.startsWith(PROJECT_PREFIX) && !key.startsWith(ARTIFACT_PREFIX);

export function holderFor(chatId) {
  const id = safeId(chatId);
  return path.join(isSessionKey(id) ? SESSION_ROOT : SANDBOX_ROOT, id);
}

export function dirFor(chatId) {
  const holder = holderFor(chatId);
  return SESSION_ROOT !== SANDBOX_ROOT && isSessionKey(safeId(chatId)) ? path.join(holder, 'files') : holder;
}

export const boxWorkspace = (chatId) => `${path.basename(SESSION_ROOT)}/${safeId(chatId)}`;

function present(p) {
  try { return fs.lstatSync(p); } catch { return null; }
}

export function staysInside(root, target) {
  if (!present(root)) return true;
  let cur = target;
  while (cur !== root && !present(cur)) cur = path.dirname(cur);
  try {
    const realRoot = fs.realpathSync.native(root);
    const real = fs.realpathSync.native(cur);
    return real === realRoot || real.startsWith(realRoot + path.sep);
  } catch { return false; }
}

const refusal = (message, status = 400) => Object.assign(new Error(message), { status });

export function resolveSafe(chatId, rel, { entry = false } = {}) {
  if (isBusy(safeId(chatId))) throw refusal(BUSY_MESSAGE, 409);
  const root = dirFor(chatId);
  const norm = normalizeRel(rel, { allowEmpty: true });
  if (!norm.ok) throw refusal(norm.error);
  const p = path.resolve(root, norm.rel);
  if (p !== root && !p.startsWith(root + path.sep)) throw refusal('That path leaves the workspace root. Use a path relative to the workspace, such as "src/app.py".');
  if (!staysInside(root, entry && p !== root ? path.dirname(p) : p)) throw refusal('That path is a link to somewhere outside the workspace, so it cannot be opened.');
  const st = entry ? null : fs.statSync(p, { throwIfNoEntry: false });
  if (st && !st.isFile() && !st.isDirectory()) throw refusal('That path is not a regular file, so it cannot be opened.');
  return p;
}

export function relOf(chatId, abs) { return path.relative(dirFor(chatId), abs).split(path.sep).join('/'); }