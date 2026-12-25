import { pipeline, Readable } from 'stream';
import multer from 'multer';
import { db } from '../../db.js';
import { authMiddleware } from '../../auth.js';
import { requirePermission } from '../../lib/authz/middleware.js';
import { activePath } from '../../lib/chats/tree.js';
import { archiveEntries, exportBundle, importBundle } from '../../lib/chats/transfer.js';
import { readableText } from '../../lib/context/history.js';
import { pipeChatPdf } from '../../lib/files/chatpdf.js';
import { memoriesOf, sanitizeMemories, legacyMemories, newMemoryId, MEMORY_MAX_ITEMS } from '../../lib/members/memory.js';
import { cleanStyles, prefsFit } from '../../lib/members/profile.js';
import { visibleReply } from '../../lib/chats/replyview.js';
import { zipParts } from '../../sandbox/zip.js';

const IMPORT_MAX_BYTES = 32 * 1024 * 1024;
const importUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: IMPORT_MAX_BYTES, files: 1 } }).single('file');

function readImport(req, res, next) {
  importUpload(req, res, (err) => {
    if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'The request is too large.' });
    if (err) return res.status(400).json({ error: 'Upload failed.' });
    if (!req.file) return next();
    try { req.body = JSON.parse(req.file.buffer.toString('utf8')); }
    catch { return res.status(400).json({ error: 'The request body is not valid JSON.' }); }
    next();
  });
}

function mergeById(mine, theirs, clean) {
  const out = Array.isArray(mine) ? [...mine] : [];
  const seen = new Set(out.map(x => x && x.id));
  for (const x of clean((Array.isArray(theirs) ? theirs : []).filter(t => t && t.id))) if (!seen.has(x.id)) { out.push(x); seen.add(x.id); }
  return clean(out);
}

function mergeProfile(userId, pf) {
  const u = db.users.byId(userId) || {};
  const patch = { styles: mergeById(u.styles, pf.styles, cleanStyles) };
  if (typeof pf.instructions === 'string' && pf.instructions.trim() && !(u.instructions || '').trim()) patch.instructions = pf.instructions.slice(0, 8000);
  const incoming = Array.isArray(pf.memories) ? sanitizeMemories(pf.memories)
    : (typeof pf.memory === 'string' ? legacyMemories(pf.memory, Date.now()) : []);
  if (incoming.length) {
    const mem = memoriesOf(userId);
    const texts = new Set(mem.map(m => m.text.toLowerCase()));
    const ids = new Set(mem.map(m => m.id));
    for (const m of incoming) {
      if (mem.length >= MEMORY_MAX_ITEMS) break;
      if (texts.has(m.text.toLowerCase())) continue;
      const id = ids.has(m.id) ? newMemoryId(ids) : m.id;
      mem.push({ ...m, id });
      ids.add(id); texts.add(m.text.toLowerCase());
    }
    patch.memories = mem;
  }
  if (pf.prefs && typeof pf.prefs === 'object' && !Array.isArray(pf.prefs)) {
    const prefs = { ...pf.prefs, ...(u.prefs || {}) };
    if (prefsFit(prefs)) patch.prefs = prefs;
  }
  db.users.update(userId, patch);
}

export default function registerTransferRoutes(app) {
  app.get('/api/chats/export-all', authMiddleware, requirePermission('chats.export'), (req, res) => {
    const archive = exportBundle(req.user);
    const name = 'open-quill-chats-' + new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${name}.zip"`);
    pipeline(Readable.from(zipParts(archiveEntries(archive))), res, (err) => {
      if (err && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error('[export] could not finish the archive', err);
    });
  });

  app.get('/api/chats/import', authMiddleware, (req, res) => {
    res.json({ keys: [...db.chats.importKeys(req.user.id)] });
  });

  app.post('/api/chats/import', authMiddleware, requirePermission('chats.create'), readImport, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const single = Array.isArray(body.messages) ? [{ title: body.title, summary: body.summary, messages: body.messages }] : [];
    const chats = Array.isArray(body.chats) ? body.chats : single;
    const profile = body.profile && typeof body.profile === 'object' ? body.profile : null;
    if (!chats.length && !profile) return res.status(400).json({ error: 'Nothing to import, pick a valid open-quill export file.' });
    if (profile) mergeProfile(req.user.id, profile);
    res.json({ ok: true, ...importBundle(req.user, { ...body, chats }), profile: !!profile });
  });

  app.get('/api/chats/:id/export', authMiddleware, requirePermission('chats.export'), (req, res) => {
    const c = db.chats.byId(req.params.id);
    if (!c || c.user_id !== req.user.id) return res.status(404).json({ error: 'not found' });
    const path = activePath(c.id);
    const fmt = (req.query.format || 'md').toLowerCase();
    const safeName = (c.title || 'chat').replace(/[^a-z0-9-_ ]/gi, '').trim().slice(0, 60) || 'chat';
    if (fmt === 'json') {
      const out = { title: c.title, exportedAt: new Date().toISOString(), summary: c.summary || '', messages: path.map(m => ({ role: m.role, content: visibleReply(req.user, m).content, reasoning: visibleReply(req.user, m).reasoning, model_id: m.model_id, attachments: (m.attachments || []).map(a => ({ name: a.name, type: a.type })), created_at: m.created_at })) };
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}.json"`);
      return res.send(JSON.stringify(out, null, 2));
    }
    if (fmt === 'pdf') {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}.pdf"`);
      return pipeChatPdf(res, { title: c.title, summary: c.summary || '', messages: path });
    }
    const lines = [`# ${c.title || 'Conversation'}`, '', `_Exported ${new Date().toLocaleString()}_`, ''];
    if (c.summary) { lines.push('> **Summary of earlier conversation:**', '> ' + c.summary.replace(/\n/g, '\n> '), ''); }
    for (const m of path) {
      const who = m.role === 'user' ? '🧑 User' : '🤖 Assistant';
      lines.push(`## ${who}`, '');
      if ((m.attachments || []).length) lines.push(...m.attachments.map(a => `*(attachment: ${a.name})*`), '');
      lines.push(readableText(m.content), '');
    }
    res.setHeader('Content-Type', 'text/markdown');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}.md"`);
    res.send(lines.join('\n'));
  });
}