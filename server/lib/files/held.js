import path from 'path';
import { uid } from '../../db.js';
import { looksTextual, extractDocument, isRtf } from './extract.js';

const PREFIX = '/api/held/';
const MAX_BYTES = 256 * 1024 * 1024;
const TTL_MS = 12 * 60 * 60 * 1000;
const PREVIEW_CHARS = 512 * 1024;

const files = new Map();
let total = 0;

function drop(id) {
  total -= files.get(id)?.size || 0;
  files.delete(id);
}

function trim() {
  const oldest = Date.now() - TTL_MS;
  for (const [id, f] of files) {
    if (f.at > oldest && total <= MAX_BYTES) break;
    drop(id);
  }
}

export function heldUpload(url) {
  const text = String(url || '');
  return text.startsWith(PREFIX) ? files.get(text.slice(PREFIX.length)) || null : null;
}

export function heldPreview(f) {
  return { text: f.text ? f.text.slice(0, PREVIEW_CHARS) : null, extracted: f.extracted, truncated: f.text.length > PREVIEW_CHARS };
}

export async function holdUploads(list, userId) {
  const out = [];
  for (const file of list) {
    const ext = path.extname(file.originalname).toLowerCase();
    const id = uid() + (/^\.[a-z0-9]{1,8}$/.test(ext) ? ext : '');
    const entry = { userId, name: file.originalname, type: file.mimetype, size: file.size, buffer: file.buffer, text: '', extracted: false, at: Date.now() };
    if (!/^(image|audio|video|font)\//.test(file.mimetype)) {
      if (looksTextual(file.buffer.subarray(0, 4096)) && !isRtf(file.buffer)) entry.text = file.buffer.toString('utf8');
      else {
        try { entry.text = await extractDocument(file.buffer, file.originalname) || ''; }
        catch (e) { console.warn('[uploads] could not extract text from', file.originalname, '-', e?.message || e); }
        entry.extracted = !!entry.text;
      }
    }
    files.set(id, entry);
    total += entry.size;
    out.push({ url: PREFIX + id, name: entry.name, type: entry.type, size: entry.size });
  }
  trim();
  return out;
}

export function dropHeld(userId, urls) {
  for (const url of Array.isArray(urls) ? urls : []) {
    if (heldUpload(url)?.userId === userId) drop(String(url).slice(PREFIX.length));
  }
}