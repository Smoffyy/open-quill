import path from 'path';
import multer from 'multer';
import { db, now } from '../db.js';
import { authMiddleware } from '../auth.js';
import { requirePermission } from '../lib/authz/middleware.js';
import * as sandbox from '../sandbox.js';
import { workspaceFor } from '../lib/projects/projectfiles.js';
import { sandboxCap, attachName, cleanPath, createEmpty, renameTo, fileInfo, sendDownload, restoreVersion, saveText, freePath } from '../lib/files/workspacefiles.js';
import { workspaceOfProject } from '../lib/projects/projectfiles.js';
import { listArtifacts } from '../lib/files/artifacts.js';
import { turnChanges, undoChanges } from '../lib/files/turnchanges.js';
import { activePath } from '../lib/chats/tree.js';
import { activeTurn } from '../lib/ws/live.js';
import { access } from '../lib/authz/acl.js';
import { commandAccess } from '../lib/authz/commands.js';
import { isOwner } from '../lib/authz/effective.js';

const wsOf = (c) => workspaceFor(c);
const artOf = (c) => sandbox.artifactKey(c.id);
const fileUpload = multer({ storage: multer.memoryStorage(), defParamCharset: 'utf8', limits: { fileSize: 100 * 1024 * 1024 } });
const BUSY = 'Wait for the reply to finish before changing files.';

function ownChat(req, res) {
  const c = db.chats.byId(req.params.id);
  if (!c || c.user_id !== req.user.id) { res.status(404).json({ error: 'not found' }); return null; }
  return c;
}

function viewChat(req, res) {
  const r = access(req.user, 'chat', req.params.id);
  if (r.error) { res.status(r.status).json({ error: r.error }); return null; }
  return r.resource;
}

function openWorkspace(req, res) {
  const c = ownChat(req, res); if (!c) return null;
  if (sandbox.isBusy(sandbox.wsKey(c))) { res.status(409).json({ error: 'A command is still running in this session. Wait for it to finish.' }); return null; }
  return c;
}

const LIBRARY_PAGE = 60;
const LIBRARY_SCAN = 400;
const PREVIEW_CHARS = 600;
const VISUAL_EXT = new Set(['svg', 'html']);
const VISUAL_MAX = 32 * 1024;

export default function registerArtifactRoutes(app) {
  app.get('/api/artifacts', authMiddleware, (req, res) => {
    const q = String(req.query.q ?? '').slice(0, 120).trim().toLowerCase();
    const limit = Math.min(LIBRARY_PAGE, Math.max(1, parseInt(req.query.limit, 10) || LIBRARY_PAGE));
    const chats = db.chats.listByUser(req.user.id)
      .filter(c => !c.archived && c.mode !== 'code')
      .slice(0, LIBRARY_SCAN);
    const items = [];
    let scanned = 0;
    for (const c of chats) {
      if (items.length >= limit) break;
      scanned++;
      const key = artOf(c);
      const title = c.title || '';
      for (const f of listArtifacts(c.id)) {
        if (items.length >= limit) break;
        if (q && !f.path.toLowerCase().includes(q) && !title.toLowerCase().includes(q)) continue;
        let preview = '';
        const rendered = VISUAL_EXT.has(f.ext) && f.size > 0 && f.size <= VISUAL_MAX;
        if (f.size > 0 && f.size < 512 * 1024) {
          try {
            if (rendered) preview = sandbox.readHead(key, f.path, VISUAL_MAX);
            else if (sandbox.isText(f.path)) preview = sandbox.readHead(key, f.path, PREVIEW_CHARS * 4).slice(0, PREVIEW_CHARS);
          } catch { preview = ''; }
        }
        items.push({
          preview,
          rendered: rendered && !!preview,
          id: key + ':' + f.path,
          chatId: c.id,
          chatTitle: title,
          path: f.path,
          name: f.path.split('/').pop(),
          ext: f.ext || '',
          size: f.size || 0,
          v: f.v || 1,
          updated_at: c.updated_at || 0
        });
      }
    }
    res.json({ artifacts: items, scanned, more: chats.length > scanned });
  });

  app.get('/api/chats/:id/artifacts', authMiddleware, (req, res) => {
    const c = viewChat(req, res); if (!c) return;
    res.json({ files: listArtifacts(c.id) });
  });

  app.get('/api/chats/:id/artifacts/file', authMiddleware, (req, res) => {
    const c = viewChat(req, res); if (!c) return;
    const r = fileInfo(artOf(c), String(req.query.path || ''), parseInt(req.query.v), `/api/chats/${c.id}/artifacts`);
    res.status(r.status).json(r.body);
  });

  app.get('/api/chats/:id/artifacts/download', authMiddleware, (req, res) => {
    const c = viewChat(req, res); if (!c) return;
    sendDownload(res, artOf(c), String(req.query.path || ''), parseInt(req.query.v));
  });

  app.get('/api/chats/:id/artifacts/zip', authMiddleware, (req, res) => {
    const c = viewChat(req, res); if (!c) return;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${attachName((c.title || 'artifacts').replace(/[^a-zA-Z0-9_-]/g, '_'))}.zip"`);
    res.send(sandbox.zipAll(artOf(c)));
  });

  app.put('/api/chats/:id/artifacts/file', authMiddleware, requirePermission('chats.edit'), (req, res) => {
    const c = ownChat(req, res); if (!c) return;
    if (activeTurn(c.id)) return res.status(409).json({ error: 'Wait for the reply to finish before editing artifacts.' });
    const r = saveText(artOf(c), String(req.body?.path || ''), req.body?.text, req.body?.v, sandboxCap(req.user));
    res.status(r.status).json(r.body);
  });

  app.post('/api/chats/:id/artifacts/restore', authMiddleware, requirePermission('chats.edit'), (req, res) => {
    const c = ownChat(req, res); if (!c) return;
    if (activeTurn(c.id)) return res.status(409).json({ error: BUSY });
    const r = restoreVersion(artOf(c), String(req.body?.path || ''), parseInt(req.body?.v));
    res.status(r.status).json(r.body);
  });

  app.delete('/api/chats/:id/artifacts', authMiddleware, requirePermission('chats.edit'), (req, res) => {
    const c = ownChat(req, res); if (!c) return;
    if (activeTurn(c.id)) return res.status(409).json({ error: BUSY });
    const rel = String(req.query.path || '');
    if (rel && listArtifacts(c.id).some(f => f.path === rel)) sandbox.deleteFile(artOf(c), rel);
    res.json({ files: listArtifacts(c.id) });
  });

  function saveToProject(req, res, c, from) {
    const target = access(req.user, 'project', String(req.body?.projectId || c.project_id || c.origin_project_id || ''), 'edit');
    if (target.status === 403) return res.status(403).json({ error: target.error });
    if (target.error) return res.status(400).json({ error: 'Choose a project to save it to.' });
    const p = target.resource;
    const rel = String(req.body?.path || '');
    if (!sandbox.list(from).some(f => f.path === rel)) return res.status(404).json({ error: 'not found' });
    const ws = workspaceOfProject(p.id);
    const dest = freePath(ws, rel);
    const r = sandbox.importBuffer(ws, dest, sandbox.readBuffer(from, rel), sandboxCap(req.user));
    if (!r.ok) return res.status(400).json({ error: r.error });
    db.projects.update(p.id, { updated_at: now() });
    res.json({ ok: true, projectId: p.id, projectName: p.name, path: dest });
  }

  app.post('/api/chats/:id/artifacts/save', authMiddleware, requirePermission('chats.edit'), (req, res) => {
    const c = ownChat(req, res); if (!c) return;
    saveToProject(req, res, c, artOf(c));
  });

  app.post('/api/chats/:id/files/save', authMiddleware, requirePermission('code.use'), (req, res) => {
    const c = openWorkspace(req, res); if (!c) return;
    if (c.mode !== 'code') return res.status(404).json({ error: 'not found' });
    saveToProject(req, res, c, wsOf(c));
  });

  app.get('/api/code/access', authMiddleware, requirePermission('code.use'), async (req, res) => {
    await sandbox.refreshBoxes();
    const commands = commandAccess(req.user);
    const trusted = commands === 'direct' && !isOwner(req.user);
    res.json({ commands, internet: commands === 'isolated' && sandbox.boxStatus().internet, ...(trusted ? { trusted } : {}) });
  });

  app.get('/api/chats/:id/files', authMiddleware, (req, res) => {
    const c = ownChat(req, res); if (!c) return;
    res.json({ files: sandbox.list(wsOf(c)) });
  });

  app.post('/api/chats/:id/files', authMiddleware, requirePermission('code.use', 'uploads.create'), fileUpload.single('file'), (req, res) => {
    const c = ownChat(req, res); if (!c) return;
    if (activeTurn(c.id)) return res.status(409).json({ error: BUSY });
    if (!req.file) return res.status(400).json({ error: 'No file received.' });
    const ws = wsOf(c);
    const p = cleanPath(ws, req.body?.path || path.basename(String(req.file.originalname || 'file')));
    if (!p.ok) return res.status(400).json({ error: p.error });
    const r = sandbox.importBuffer(ws, p.rel, req.file.buffer, sandboxCap(req.user));
    if (!r.ok) return res.status(400).json({ error: r.error });
    db.chats.update(c.id, { updated_at: now() });
    res.json({ path: p.rel, files: sandbox.list(ws) });
  });

  app.post('/api/chats/:id/files/new', authMiddleware, requirePermission('code.use'), (req, res) => {
    const c = ownChat(req, res); if (!c) return;
    if (activeTurn(c.id)) return res.status(409).json({ error: BUSY });
    const ws = wsOf(c);
    const r = createEmpty(ws, req.body?.path);
    res.status(r.status).json(r.status === 200 ? { ...r.body, files: sandbox.list(ws) } : r.body);
  });

  app.post('/api/chats/:id/files/rename', authMiddleware, requirePermission('code.use'), (req, res) => {
    const c = ownChat(req, res); if (!c) return;
    if (activeTurn(c.id)) return res.status(409).json({ error: BUSY });
    const ws = wsOf(c);
    const r = renameTo(ws, String(req.body?.path || ''), req.body?.to);
    res.status(r.status).json(r.status === 200 ? { ...r.body, files: sandbox.list(ws) } : r.body);
  });

  app.delete('/api/chats/:id/files', authMiddleware, requirePermission('code.use'), (req, res) => {
    const c = ownChat(req, res); if (!c) return;
    if (activeTurn(c.id)) return res.status(409).json({ error: BUSY });
    const ws = wsOf(c);
    const rel = String(req.query.path || '');
    if (rel) sandbox.deleteFile(ws, rel);
    res.json({ files: sandbox.list(ws) });
  });

  app.get('/api/chats/:id/file', authMiddleware, (req, res) => {
    const c = openWorkspace(req, res); if (!c) return;
    const r = fileInfo(wsOf(c), String(req.query.path || ''), parseInt(req.query.v), `/api/chats/${c.id}`);
    res.status(r.status).json(r.body);
  });

  app.get('/api/chats/:id/download', authMiddleware, (req, res) => {
    const c = openWorkspace(req, res); if (!c) return;
    sendDownload(res, wsOf(c), String(req.query.path || ''), parseInt(req.query.v));
  });

  app.put('/api/chats/:id/file', authMiddleware, requirePermission('code.use'), (req, res) => {
    const c = ownChat(req, res); if (!c) return;
    if (activeTurn(c.id)) return res.status(409).json({ error: 'Wait for the reply to finish before editing files.' });
    const r = saveText(wsOf(c), String(req.body?.path || ''), req.body?.text, req.body?.v, sandboxCap(req.user));
    res.status(r.status).json(r.body);
  });

  app.post('/api/chats/:id/restore', authMiddleware, requirePermission('code.use'), (req, res) => {
    const c = ownChat(req, res); if (!c) return;
    const r = restoreVersion(wsOf(c), String(req.body?.path || ''), parseInt(req.body?.v));
    res.status(r.status).json(r.body);
  });

  app.post('/api/chats/:id/messages/:mid/undo-files', authMiddleware, requirePermission('code.use'), (req, res) => {
    const c = ownChat(req, res); if (!c) return;
    if (c.mode !== 'code') return res.status(404).json({ error: 'not found' });
    if (activeTurn(c.id)) return res.status(409).json({ error: BUSY });
    const last = activePath(c.id).at(-1);
    if (!last || last.id !== req.params.mid || last.role !== 'assistant') return res.status(409).json({ error: 'Only the changes of the latest reply can be undone.' });
    const changes = turnChanges(last.content);
    if (last.files_undone || !changes.reversible) return res.status(400).json({ error: 'The changes of this reply cannot be undone.' });
    const ws = wsOf(c);
    const outcome = undoChanges(ws, changes.files);
    if (outcome === 'changed') return res.status(409).json({ error: 'A file changed after this reply, so its changes cannot be undone.' });
    if (outcome === 'missing') return res.status(409).json({ error: 'An earlier version of a file is no longer kept, so these changes cannot be undone.' });
    db.messages.update(last.id, { files_undone: 1 });
    db.chats.update(c.id, { updated_at: now() });
    res.json({ files: sandbox.list(ws) });
  });

  app.get('/api/chats/:id/zip', authMiddleware, (req, res) => {
    const c = openWorkspace(req, res); if (!c) return;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${attachName((c.title || 'sandbox').replace(/[^a-zA-Z0-9_-]/g, '_'))}.zip"`);
    res.send(sandbox.zipAll(wsOf(c)));
  });
}