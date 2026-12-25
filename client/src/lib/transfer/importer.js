import { baseName } from '../files.js';
import { fromChatGpt, fileIdOf } from './chatgpt.js';
import { fromClaude } from './claude.js';
import { joinText, missingNote } from './text.js';
import { isZip, readZip } from './zip.js';

const BATCH_CHARS = 4 * 1024 * 1024;
const UPLOAD_GROUP = 10;
const CHAT_FILE = /^(?:chats|conversations(?:-\d+)?)\.json$/i;
const IMAGE_TYPES = { __proto__: null, png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

export class ImportError extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

export function readBundle(data) {
  if (data?.mapping || data?.chat_messages) return readBundle([data]);
  if (Array.isArray(data)) {
    if (data.some(c => c?.mapping)) return { chats: data.map(fromChatGpt).filter(Boolean) };
    if (!data.length || data.some(c => c?.chat_messages)) return { chats: data.map(fromClaude).filter(Boolean) };
  }
  if (Array.isArray(data?.chats) || data?.profile) return { ...data, chats: data.chats || [] };
  if (Array.isArray(data?.messages)) return { chats: [data] };
  throw new ImportError('format');
}

async function parse(blob) {
  try { return JSON.parse(await blob.text()); }
  catch { throw new ImportError('format'); }
}

const unreadable = () => { throw new ImportError('zip'); };

async function openArchive(blob) {
  const entries = await readZip(blob).catch(unreadable);
  if (entries.some(e => CHAT_FILE.test(baseName(e.name)))) return entries;
  const inner = [];
  for (const e of entries) if (/\.zip$/i.test(e.name)) inner.push(...await e.open().then(readZip).catch(unreadable));
  return inner;
}

async function* bundlesIn(file) {
  if (!await isZip(file)) {
    yield { data: readBundle(await parse(file)), entryOf: () => null };
    return;
  }
  const entries = await openArchive(file);
  const parts = entries.filter(e => CHAT_FILE.test(baseName(e.name)));
  if (!parts.length) throw new ImportError('format');
  const byName = new Map(entries.map(e => [e.name, e]));
  const byId = new Map();
  for (const e of entries) {
    const id = fileIdOf(baseName(e.name));
    if (id && baseName(e.name).startsWith(id)) byId.set(id, e);
  }
  const entryOf = (f) => (f.file ? byName.get('files/' + f.file) : byId.get(f.id));
  for (const part of parts) yield { data: readBundle(await parse(await part.open().catch(unreadable))), entryOf };
}

async function openFile(f, entryOf) {
  if (f.text) return new File([f.text], f.name, { type: f.type });
  const entry = entryOf(f);
  if (!entry) return null;
  const stored = baseName(entry.name);
  const name = f.name || stored.replace(f.id, '').replace(/^[-_.]+(?=.*\.)/, '') || stored;
  const type = f.type || IMAGE_TYPES[name.split('.').pop().toLowerCase()] || '';
  return new File([await entry.open()], name, { type });
}

async function uploadAll(files, upload) {
  try { return (await upload(files)).files; }
  catch (e) {
    if (files.length === 1 || e.status === 403) return files.map(() => null);
    const out = [];
    for (const f of files) out.push(...await uploadAll([f], upload));
    return out;
  }
}

async function placeFiles(messages, { entryOf, upload }) {
  const wanted = messages.flatMap(m => (m?.files || m?.attachments || []).map(f => ({ message: m, f })));
  const placed = new Map();
  for (let i = 0; i < wanted.length; i += UPLOAD_GROUP) {
    const group = [];
    for (const w of wanted.slice(i, i + UPLOAD_GROUP)) {
      const file = await openFile(w.f, entryOf).catch(() => null);
      if (file) group.push({ ...w, file });
    }
    if (!group.length) continue;
    const stored = await uploadAll(group.map(g => g.file), upload);
    group.forEach((g, n) => placed.set(g.f, stored[n]));
  }
  return messages.map(m => {
    const listed = m?.files || m?.attachments;
    if (!listed?.length) return m;
    const { files: _files, ...rest } = m;
    const missing = listed.filter(f => !placed.get(f)).map(f => missingNote(f.name || 'image'));
    return { ...rest, content: joinText([...missing, m.content]), attachments: listed.map(f => placed.get(f)).filter(Boolean) };
  });
}

export async function importFiles(files, { api, onProgress }) {
  const known = new Set((await api.get('/api/chats/import')).keys);
  const total = { imported: 0, skipped: 0, failed: 0 };
  let batch = [];
  let size = 0;

  async function send(extra = {}) {
    if (!batch.length && !Object.keys(extra).length) return;
    const count = batch.length;
    const fields = Object.entries(extra).map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`);
    const body = `{${[...fields, `"chats":[${batch.join(',')}]`].join(',')}}`;
    batch = [];
    size = 0;
    try {
      const r = await api.uploadTo('/api/chats/import', new File([body], 'import.json', { type: 'application/json' }));
      total.imported += r.imported;
      total.skipped += r.skipped;
    } catch (e) {
      if (e.status !== 413) throw e;
      total.failed += count;
    }
  }

  for (const [n, file] of files.entries()) {
    for await (const { data, entryOf } of bundlesIn(file)) {
      const { chats, folders, projects, profile } = data;
      if (profile) await send({ folders, projects, profile });
      for (const [i, chat] of chats.entries()) {
        if (chat?.key && known.has(chat.key)) {
          total.skipped++;
          continue;
        }
        const messages = await placeFiles(Array.isArray(chat?.messages) ? chat.messages : [], { entryOf, upload: api.uploadFiles });
        const json = JSON.stringify({ ...chat, messages });
        if (size && size + json.length > BATCH_CHARS) await send();
        batch.push(json);
        size += json.length;
        if (chat?.key) known.add(chat.key);
        onProgress((n + (i + 1) / chats.length) / files.length);
      }
      await send();
    }
  }
  return total;
}