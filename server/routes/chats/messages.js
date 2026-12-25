import { db, uid, now, tx } from '../../db.js';
import { authMiddleware } from '../../auth.js';
import { requirePermission } from '../../lib/authz/middleware.js';
import { stripToolSyntax } from '../../lib/context/history.js';
import { ensureChain, childrenOf, activePath, leafUnder, sortedMsgs } from '../../lib/chats/tree.js';
import { copyArtifacts } from '../../lib/files/artifacts.js';
import { copyUpload } from '../../lib/files/uploads.js';
import { access } from '../../lib/authz/acl.js';
import { visibleReply, keepHidden } from '../../lib/chats/replyview.js';
import { savedFailure } from '../../lib/core/failures.js';

const PREVIEW_MAX = 140;
const CONTENT_MAX = 200000;

function previewText(content) {
  const raw = stripToolSyntax(content || '');
  const clean = raw.replace(/```[\s\S]*?(?:```|$)/g, ' ').replace(/\s+/g, ' ').trim();
  return clean.length > PREVIEW_MAX ? clean.slice(0, PREVIEW_MAX - 1) + '…' : clean;
}

export default function registerMessageRoutes(app) {
  app.get('/api/chats/:id', authMiddleware, (req, res) => {
    const r = access(req.user, 'chat', req.params.id);
    if (r.error) return res.status(r.status).json({ error: r.error });
    const c = r.resource;
    const path = activePath(c.id);
    const modelById = new Map(db.models.all().map(x => [x.id, x]));
    const legacyName = new Map();
    for (const m of path) {
      if (m.role !== 'assistant' || !m.model_id || m.model_name || modelById.has(m.model_id) || legacyName.has(m.model_id)) continue;
      legacyName.set(m.model_id, db.usage.nameForModel(m.model_id));
    }
    const messages = path.map(m => {
      const sibs = childrenOf(c.id, m.parent_id ?? null);
      const mm = m.model_id ? modelById.get(m.model_id) : null;
      const shown = visibleReply(req.user, m);
      return {
        id: m.id, role: m.role, content: shown.content, reasoning: shown.reasoning, reasoningSegs: shown.segs, reasoningSegMs: shown.segMs, model_id: m.model_id, attachments: m.attachments || [], created_at: m.created_at, pinned: !!m.pinned, steers: Array.isArray(m.steers) ? m.steers : null, truncated: !!m.truncated, limitHit: m.limit_hit || null, plan: !!m.plan_mode, filesUndone: !!m.files_undone, failure: savedFailure(req.user, m), feedback: m.feedback || 0,
        model_name: m.model_name || mm?.display_name || legacyName.get(m.model_id) || '', model_icon: m.model_icon || mm?.static_icon || '',
        extended: !!m.extended, reasoningEffort: m.reasoning_effort || null, kwargValues: m.kwarg_values || null,
        reasoningMs: Number(m.reasoning_ms) > 0 ? Number(m.reasoning_ms) : null,
        speed: m.speed && m.speed.tps > 0 ? { tps: m.speed.tps, promptTps: m.speed.promptTps || 0, exact: !!m.speed.exact, out: (m.usage && m.usage.completion) || 0 } : null,
        parentId: m.parent_id ?? null, branchIndex: sibs.findIndex(s => s.id === m.id), branchCount: sibs.length,
        siblings: sibs.map(s => s.id)
      };
    });
    if (r.level !== 'owner') {
      const owner = db.users.byId(c.user_id);
      return res.json({
        chat: { id: c.id, title: c.title, starred: false, mode: 'chat', summary: '', hasSummary: false, projectId: null, instructions: '', pinnedFiles: [], ended: !!c.ended, endedReason: c.ended_reason || '', genParams: null, systemOverride: '', planDismissed: null, mcpOff: [], access: r.level, owner: owner ? owner.display_name || (owner.email || '').split('@')[0] : '' },
        messages: messages.map(m => ({ ...m, pinned: false, failure: null, feedback: 0, steers: null, branchIndex: 0, branchCount: 1, siblings: [m.id] }))
      });
    }
    res.json({ chat: { id: c.id, title: c.title, starred: !!c.starred, mode: c.mode === 'code' ? 'code' : 'chat', summary: c.summary || '', hasSummary: !!c.summary, projectId: c.project_id || null, instructions: c.instructions || '', pinnedFiles: Array.isArray(c.pinned_files) ? c.pinned_files : [], ended: !!c.ended, endedReason: c.ended_reason || '', genParams: c.gen_params || null, systemOverride: c.system_override || '', planDismissed: c.plan_dismissed || null, mcpOff: Array.isArray(c.mcp_off) ? c.mcp_off : [], access: 'owner' }, messages });
  });

  app.get('/api/chats/:id/siblings/:mid', authMiddleware, (req, res) => {
    const c = db.chats.byId(req.params.id);
    if (!c || c.user_id !== req.user.id) return res.status(404).json({ error: 'not found' });
    const m = db.messages.byId(req.params.mid);
    if (!m || m.chat_id !== c.id) return res.status(404).json({ error: 'message not found' });
    const sibs = childrenOf(c.id, m.parent_id ?? null);
    const nameById = new Map(db.models.all().map(x => [x.id, x.display_name || '']));
    res.json({
      activeId: m.id,
      siblings: sibs.map((s, i) => ({
        id: s.id, index: i, role: s.role, content: stripToolSyntax(s.content || ''), reasoning: visibleReply(req.user, s).reasoning,
        modelId: s.model_id || null, modelName: nameById.get(s.model_id) || '', created_at: s.created_at
      }))
    });
  });

  app.get('/api/chats/:id/tree', authMiddleware, (req, res) => {
    const c = db.chats.byId(req.params.id);
    if (!c || c.user_id !== req.user.id) return res.status(404).json({ error: 'not found' });
    ensureChain(c.id);
    const msgs = sortedMsgs(c.id);
    const path = activePath(c.id);
    const onPath = new Set(path.map(m => m.id));
    const nameById = new Map(db.models.all().map(x => [x.id, x.display_name || '']));
    const nodes = msgs.map(m => ({
      id: m.id,
      parentId: m.parent_id ?? null,
      role: m.role,
      modelName: m.model_name || nameById.get(m.model_id) || '',
      created_at: m.created_at,
      onPath: onPath.has(m.id),
      preview: previewText(m.content)
    }));
    res.json({ activeLeaf: db.chats.byId(c.id)?.active_leaf || null, path: path.map(m => m.id), nodes });
  });

  app.post('/api/chats/:id/branch', authMiddleware, requirePermission('chats.edit'), (req, res) => {
    const c = db.chats.byId(req.params.id);
    if (!c || c.user_id !== req.user.id) return res.status(404).json({ error: 'not found' });
    ensureChain(c.id);
    const start = db.messages.byId(req.body.messageId);
    if (!start || start.chat_id !== c.id) return res.status(404).json({ error: 'message not found' });
    db.chats.update(c.id, { active_leaf: leafUnder(c.id, start.id) });
    res.json({ ok: true });
  });

  app.post('/api/chats/:id/cherrypick', authMiddleware, requirePermission('chats.edit'), (req, res) => {
    const c = db.chats.byId(req.params.id);
    if (!c || c.user_id !== req.user.id) return res.status(404).json({ error: 'not found' });
    if (c.ended) return res.status(403).json({ error: 'This conversation was ended by the assistant and cannot be continued.' });
    ensureChain(c.id);
    const src = db.messages.byId(req.body.messageId);
    if (!src || src.chat_id !== c.id) return res.status(404).json({ error: 'message not found' });
    const path = activePath(c.id);
    if (path.some(m => m.id === src.id)) return res.status(400).json({ error: 'That message is already in this branch.' });
    const leaf = (db.chats.byId(c.id) || {}).active_leaf || null;
    const id = uid();
    db.messages.insert({
      id, chat_id: c.id, role: src.role, content: src.content || '', reasoning: src.reasoning || '',
      model_id: src.model_id || null, thinking_view: src.thinking_view, attachments: src.attachments || [],
      parent_id: leaf, created_at: now(), copied_from: src.id
    });
    db.chats.update(c.id, { active_leaf: id });
    res.json({ ok: true, id });
  });

  app.post('/api/chats/:id/fork', authMiddleware, requirePermission('chats.create', 'chats.edit'), (req, res) => {
    const c = db.chats.byId(req.params.id);
    if (!c || c.user_id !== req.user.id) return res.status(404).json({ error: 'not found' });
    if (c.ended) return res.status(403).json({ error: 'This conversation was ended by the assistant and cannot be continued or branched.' });
    ensureChain(c.id);
    const path = activePath(c.id);
    if (!path.length) return res.status(400).json({ error: 'empty chat' });
    const cutId = req.body.messageId;
    const cut = cutId ? path.findIndex(m => m.id === cutId) : path.length - 1;
    if (cut < 0) return res.status(404).json({ error: 'message not found' });
    const slice = path.slice(0, cut + 1);
    const t = now();
    const nc = db.chats.insert({
      id: uid(), user_id: req.user.id, project_id: c.project_id || null, folder_id: c.folder_id || null,
      title: (c.title ? c.title + ' (fork)' : 'Forked chat').slice(0, 120), starred: 0, sandbox: c.sandbox ? 1 : 0, mode: c.mode === 'code' ? 'code' : 'chat',
      origin_project_id: c.origin_project_id || null, summary: '', summary_upto: 0, created_at: t, updated_at: t
    });
    let prev = null, ts = t, leaf = null;
    tx(() => {
      for (const m of slice) {
        const nid = uid();
        const copy = { ...m, id: nid, chat_id: nc.id, parent_id: prev, created_at: ts++ };
        delete copy.active_leaf;
        db.messages.insert(copy);
        prev = nid; leaf = nid;
      }
    });
    db.chats.update(nc.id, { active_leaf: leaf });
    if (nc.mode !== 'code') copyArtifacts(c.id, nc.id);
    res.json({ id: nc.id, title: nc.title, mode: nc.mode });
  });

  app.post('/api/chats/:id/copy', authMiddleware, requirePermission('chats.create'), (req, res) => {
    const r = access(req.user, 'chat', req.params.id);
    if (r.error) return res.status(r.status).json({ error: r.error });
    const c = r.resource;
    if (c.mode === 'code') return res.status(404).json({ error: 'not found' });
    if (c.ended) return res.status(403).json({ error: 'This conversation was ended by the assistant and cannot be continued or branched.' });
    ensureChain(c.id);
    const path = activePath(c.id);
    if (!path.length) return res.status(400).json({ error: 'empty chat' });
    const copies = new Map();
    const copyOf = (url) => {
      if (!copies.has(url)) copies.set(url, copyUpload(url, req.user.id));
      return copies.get(url);
    };
    const rows = path.map(m => ({ ...m, attachments: (m.attachments || []).map(a => ({ ...a, url: copyOf(a.url) })).filter(a => a.url) }));
    const t = now();
    const nc = db.chats.insert({ id: uid(), user_id: req.user.id, project_id: null, folder_id: null, title: (c.title ? c.title + ' (copy)' : 'Copied chat').slice(0, 120), starred: 0, sandbox: 0, mode: 'chat', summary: '', summary_upto: 0, created_at: t, updated_at: t });
    let prev = null, ts = t, leaf = null;
    tx(() => {
      for (const m of rows) {
        const nid = uid();
        const copy = { ...m, id: nid, chat_id: nc.id, parent_id: prev, pinned: false, failure: null, feedback: 0, created_at: ts++ };
        delete copy.active_leaf;
        db.messages.insert(copy);
        prev = nid; leaf = nid;
      }
    });
    db.chats.update(nc.id, { active_leaf: leaf });
    copyArtifacts(c.id, nc.id);
    res.json({ id: nc.id, title: nc.title, mode: 'chat', updated_at: t });
  });

  app.patch('/api/chats/:id/messages/:mid', authMiddleware, requirePermission('chats.edit'), (req, res) => {
    const c = db.chats.byId(req.params.id);
    if (!c || c.user_id !== req.user.id) return res.status(404).json({ error: 'not found' });
    const m = db.messages.byId(req.params.mid);
    if (!m || m.chat_id !== c.id) return res.status(404).json({ error: 'message not found' });
    const patch = {};
    if ('pinned' in req.body) patch.pinned = req.body.pinned ? 1 : 0;
    if (req.body.failure === null) patch.failure = null;
    if ('content' in req.body) {
      if (m.role !== 'assistant') return res.status(400).json({ error: 'only an assistant message can be edited in place' });
      if (typeof req.body.content !== 'string') return res.status(400).json({ error: 'content must be a string' });
      const next = req.body.content.slice(0, CONTENT_MAX).trim();
      if (!next) return res.status(400).json({ error: 'content cannot be empty' });
      patch.content = keepHidden(req.user, m, next);
    }
    const saved = db.messages.update(m.id, patch) || m;
    res.json({ ok: true, pinned: !!saved.pinned, content: visibleReply(req.user, saved).content });
  });

  app.delete('/api/chats/:id/messages/:mid', authMiddleware, requirePermission('chats.edit'), (req, res) => {
    const c = db.chats.byId(req.params.id);
    if (!c || c.user_id !== req.user.id) return res.status(404).json({ error: 'not found' });
    ensureChain(c.id);
    const m = db.messages.byId(req.params.mid);
    if (!m || m.chat_id !== c.id) return res.status(404).json({ error: 'message not found' });
    const cascade = req.query.cascade === '1';
    const removed = new Set([m.id]);
    if (cascade) {
      let frontier = [m.id];
      while (frontier.length) {
        const next = [];
        for (const pid of frontier) for (const kid of childrenOf(c.id, pid)) if (!removed.has(kid.id)) { removed.add(kid.id); next.push(kid.id); }
        frontier = next;
      }
    } else {
      for (const kid of childrenOf(c.id, m.id)) db.messages.update(kid.id, { parent_id: m.parent_id ?? null });
    }
    db.messages.removeByIds(removed);
    const fresh = db.chats.byId(c.id);
    if (removed.has(fresh.active_leaf)) {
      const anchor = m.parent_id ?? null;
      const roots = childrenOf(c.id, null);
      db.chats.update(c.id, { active_leaf: anchor ? leafUnder(c.id, anchor) : (roots.length ? leafUnder(c.id, roots[roots.length - 1].id) : null) });
    }
    res.json({ ok: true, removed: removed.size });
  });
}