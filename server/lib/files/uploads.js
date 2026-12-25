import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { db, uid, now, tx, getSetting, setSetting } from '../../db.js';
import { dataPath } from '../core/dataroot.js';
import { looksTextual, extractDocument, isRtf } from './extract.js';
import { heldUpload } from './held.js';
import { LruMap } from '../core/lru.js';

export const UPLOADS = dataPath('uploads');
fs.mkdirSync(UPLOADS, { recursive: true });

function safeExt(originalName) {
  const base = path.basename(String(originalName || ''));
  const i = base.lastIndexOf('.');
  if (i <= 0) return '';
  const ext = base.slice(i + 1).toLowerCase();
  return /^[a-z0-9]{1,8}$/.test(ext) ? '.' + ext : '';
}

export const diskStore = multer.diskStorage({
  destination: UPLOADS,
  filename: (_r, file, cb) => cb(null, uid() + safeExt(file.originalname))
});

export function recordUploads(files, userId, workspace = false) {
  const at = now();
  tx(() => {
    for (const f of files) db.uploads.insert({ id: f.filename.toLowerCase(), file: f.filename, user_id: userId, workspace, created_at: at });
  });
}

export function copyUpload(url, userId) {
  const src = uploadPath(url);
  if (!src) return null;
  const file = uid() + safeExt(src);
  const dest = path.join(UPLOADS, file);
  try {
    fs.copyFileSync(src, dest);
    if (fs.existsSync(src + '.txt')) fs.copyFileSync(src + '.txt', dest + '.txt');
  } catch { return null; }
  db.uploads.insert({ id: file.toLowerCase(), file, user_id: userId, workspace: false, created_at: now() });
  return '/uploads/' + file;
}

function claimLegacyUploads() {
  const owners = new Map();
  const claim = (url, userId) => {
    if (typeof url !== 'string' || !url.startsWith('/uploads/') || !userId) return;
    const id = path.posix.basename(url).toLowerCase();
    if (!owners.has(id)) owners.set(id, userId);
  };
  for (const r of db.messages.attachmentOwners()) for (const a of JSON.parse(r.attachments)) claim(a?.url, r.user_id);
  for (const c of db.chats.withPins()) for (const p of c.pinned_files) claim(p?.url, c.user_id);
  const files = fs.readdirSync(UPLOADS, { withFileTypes: true }).filter(d => d.isFile()).map(d => d.name);
  const present = new Set(files);
  const at = now();
  tx(() => {
    for (const file of files) {
      const id = file.toLowerCase();
      if ((file.endsWith('.txt') && present.has(file.slice(0, -4))) || db.uploads.byId(id)) continue;
      const owner = owners.get(id) || null;
      db.uploads.insert({ id, file, user_id: owner, workspace: !owner, created_at: at });
    }
  });
  setSetting('uploads_owned_v1', '1');
}

if (!getSetting('uploads_owned_v1')) claimLegacyUploads();

const TEXT_EXT = new Set(['.txt', '.md', '.markdown', '.csv', '.tsv', '.json', '.js', '.jsx', '.ts', '.tsx', '.py', '.lua', '.html', '.css', '.xml', '.yml', '.yaml', '.sh', '.c', '.cpp', '.h', '.java', '.rb', '.go', '.rs', '.php', '.sql', '.ini', '.cfg', '.log']);
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.tif': 'image/tiff', '.tiff': 'image/tiff', '.avif': 'image/avif', '.heic': 'image/heic', '.heif': 'image/heif' };
const VISION_MIME = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

export function imageMime(a) {
  if (a?.type && a.type.startsWith('image/')) return a.type;
  return MIME[path.extname(a?.name || '').toLowerCase()] || null;
}

export function imageKind(a) {
  const mime = imageMime(a);
  if (!mime || mime === 'image/svg+xml') return null;
  return VISION_MIME.has(mime) ? 'vision' : 'other';
}

const INLINE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.avif', '.svg', '.mp3', '.wav', '.ogg', '.m4a', '.webm', '.mp4']);

export function isPublicUpload(reqPath) {
  const icon = String(getSetting('app_icon', '') || '');
  if (!icon.startsWith('/uploads/')) return false;
  const wanted = path.posix.basename(icon);
  return !!wanted && path.posix.basename(reqPath) === wanted;
}

export function uploadHeaders(req, res, next) {
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  if (!INLINE_EXT.has(path.extname(req.path).toLowerCase())) res.setHeader('Content-Disposition', 'attachment');
  next();
}

export function isTextLike(a) {
  const held = heldUpload(a?.url);
  if (held) return !!held.text;
  if (a?.type && (a.type.startsWith('text/') || a.type === 'application/json')) return true;
  const ext = path.extname(a?.name || '').toLowerCase();
  if (TEXT_EXT.has(ext)) return true;
  if (hasSidecar(a?.url)) return true;
  if (imageKind(a)) return false;
  return sniffUpload(a?.url);
}

function uploadPath(url) {
  const p = path.join(UPLOADS, path.basename(url || ''));
  return p.startsWith(UPLOADS_PREFIX) ? p : null;
}

export function readUpload(url) {
  const p = uploadPath(url);
  try { return p ? fs.readFileSync(p) : null; } catch { return null; }
}

export function sidecarPath(url) {
  const p = uploadPath(url);
  return p ? p + '.txt' : null;
}

function hasSidecar(url) {
  const s = sidecarPath(url);
  try { return !!s && fs.statSync(s).size > 0; } catch { return false; }
}

const sniffCache = new LruMap(256);

function startsWithRtf(p) {
  try {
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(5);
    try { fs.readSync(fd, buf, 0, 5, 0); } finally { fs.closeSync(fd); }
    return isRtf(buf);
  } catch { return false; }
}

const SKIP_EXTRACT = /^(image|audio|video|font)\//;
const extractChecked = new Set();

export async function ensureSidecar(a) {
  if (!a?.url || (a.type && SKIP_EXTRACT.test(a.type)) || INLINE_EXT.has(path.extname(a.name || a.url).toLowerCase())) return;
  const p = uploadPath(a.url);
  if (!p || hasSidecar(a.url)) return;
  let key;
  try { const st = fs.statSync(p); key = p + ':' + st.mtimeMs + ':' + st.size; } catch { return; }
  if (extractChecked.has(key)) return;
  extractChecked.add(key);
  if (extractChecked.size > 1024) extractChecked.delete(extractChecked.values().next().value);
  if (sniffUpload(a.url) && !startsWithRtf(p)) return;
  try {
    const text = await extractDocument(await fs.promises.readFile(p), a.name);
    if (text) await fs.promises.writeFile(p + '.txt', text);
  } catch (e) {
    console.warn('[uploads] could not extract text from', a.name, '-', e?.message || e);
  }
}

export async function ensureSidecars(list) {
  for (const a of list || []) await ensureSidecar(a);
}

export async function ensureChatSidecars(chatId) {
  const list = [];
  for (const m of db.messages.byChat(chatId)) for (const a of (m.attachments || [])) list.push(a);
  const pins = db.chats.byId(chatId)?.pinned_files;
  if (Array.isArray(pins)) list.push(...pins);
  await ensureSidecars(list);
}

function sniffUpload(url) {
  const p = uploadPath(url);
  if (!p) return false;
  try {
    const st = fs.statSync(p);
    const key = p + ':' + st.mtimeMs + ':' + st.size;
    const hit = sniffCache.get(key);
    if (hit !== undefined) return hit;
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(Math.min(4096, st.size));
    try { fs.readSync(fd, buf, 0, buf.length, 0); } finally { fs.closeSync(fd); }
    const ok = looksTextual(buf);
    sniffCache.set(key, ok);
    return ok;
  } catch { return false; }
}

const READ_CACHE_MAX = 64;
const READ_CACHE_CHARS = 64 * 1024 * 1024;
const textCache = new Map();
const imageCache = new Map();
const cacheChars = new Map([[textCache, 0], [imageCache, 0]]);

function cacheGet(store, key, mtime, size) {
  const hit = store.get(key);
  if (!hit || hit.mtime !== mtime || hit.size !== size) return undefined;
  store.delete(key);
  store.set(key, hit);
  return hit.value;
}

function cacheDrop(store, key) {
  const hit = store.get(key);
  if (!hit) return;
  store.delete(key);
  cacheChars.set(store, cacheChars.get(store) - hit.value.length);
}

function cacheSet(store, key, mtime, size, value) {
  cacheDrop(store, key);
  if (value.length > READ_CACHE_CHARS) return value;
  store.set(key, { mtime, size, value });
  cacheChars.set(store, cacheChars.get(store) + value.length);
  while (store.size > READ_CACHE_MAX || cacheChars.get(store) > READ_CACHE_CHARS) cacheDrop(store, store.keys().next().value);
  return value;
}

const UPLOADS_PREFIX = UPLOADS + path.sep;

export function readUploadText(url) {
  const held = heldUpload(url);
  if (held) return held.text;
  try {
    const direct = path.join(UPLOADS, path.basename(url || ''));
    if (!direct.startsWith(UPLOADS_PREFIX)) return '';
    const side = direct + '.txt';
    const p = fs.existsSync(side) ? side : direct;
    const st = fs.statSync(p);
    const cached = cacheGet(textCache, p, st.mtimeMs, st.size);
    if (cached !== undefined) return cached;
    return cacheSet(textCache, p, st.mtimeMs, st.size, fs.readFileSync(p, 'utf8'));
  } catch { return ''; }
}

const PREVIEW_CHARS = 512 * 1024;

export function uploadPreview(a) {
  const p = uploadPath(a?.url);
  if (!p) return null;
  try { if (!fs.statSync(p).isFile()) return null; } catch { return null; }
  if (!isTextLike(a)) return { text: null, extracted: false, truncated: false };
  const text = readUploadText(a.url);
  return { text: text.slice(0, PREVIEW_CHARS), extracted: hasSidecar(a.url), truncated: text.length > PREVIEW_CHARS };
}

export function readImageDataUri(a) {
  const held = heldUpload(a.url);
  if (held) return `data:${imageMime(a) || 'image/png'};base64,${held.buffer.toString('base64')}`;
  try {
    const p = path.join(UPLOADS, path.basename(a.url || ''));
    if (!p.startsWith(UPLOADS_PREFIX)) return null;
    const mime = imageMime(a) || 'image/png';
    const st = fs.statSync(p);
    const key = mime + '|' + p;
    const cached = cacheGet(imageCache, key, st.mtimeMs, st.size);
    if (cached !== undefined) return cached;
    return cacheSet(imageCache, key, st.mtimeMs, st.size, `data:${mime};base64,${fs.readFileSync(p).toString('base64')}`);
  } catch { return null; }
}

export function attachmentUrlsOf(chatIds) {
  const ids = chatIds instanceof Set ? chatIds : new Set([chatIds]);
  const urls = new Set();
  for (const cid of ids) {
    for (const m of db.messages.byChat(cid)) {
      for (const a of (m.attachments || [])) if (a?.url) urls.add(a.url);
    }
  }
  return urls;
}

export function purgeUnreferencedUploads(urls) {
  if (!urls || !urls.size) return 0;
  let removed = 0;
  for (const url of urls) {
    if (db.messages.mentions(url)) continue;
    const fname = path.basename(url);
    if (!fname) continue;
    const p = path.join(UPLOADS, fname);
    if (!p.startsWith(UPLOADS_PREFIX)) continue;
    try { fs.unlinkSync(p); removed++; } catch {}
    try { fs.unlinkSync(p + '.txt'); } catch {}
    db.uploads.removeById(fname.toLowerCase());
  }
  return removed;
}