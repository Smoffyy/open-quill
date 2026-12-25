import { db } from '../../db.js';
import { authMiddleware } from '../../auth.js';
import { requirePermission } from '../../lib/authz/middleware.js';
import { MAX_FOLDERS, createFolder, folderName, foldersOf } from '../../lib/chats/folders.js';

const view = (f, counts) => ({ id: f.id, name: f.name, sortOrder: f.sort_order || 0, chatCount: counts.get(f.id) || 0 });

const owned = (req) => {
  const f = db.folders.byId(req.params.id);
  return f && f.user_id === req.user.id ? f : null;
};

export default function registerFolderRoutes(app) {
  app.get('/api/folders', authMiddleware, (req, res) => {
    const counts = db.chats.folderCounts(req.user.id);
    res.json(foldersOf(req.user.id).map(f => view(f, counts)));
  });

  app.post('/api/folders', authMiddleware, requirePermission('chats.edit'), (req, res) => {
    const f = createFolder(req.user.id, req.body?.name);
    if (!f) return res.status(400).json({ error: `You can have at most ${MAX_FOLDERS} folders.` });
    res.json(view(f, new Map()));
  });

  app.put('/api/folders/order', authMiddleware, requirePermission('chats.edit'), (req, res) => {
    const list = foldersOf(req.user.id);
    const known = new Set(list.map(f => f.id));
    const asked = Array.isArray(req.body?.ids) ? req.body.ids.filter(id => known.has(id)) : [];
    const ids = [...new Set(asked)];
    const rest = list.map(f => f.id).filter(id => !ids.includes(id));
    db.folders.reorder([...ids, ...rest]);
    res.json({ ok: true });
  });

  app.patch('/api/folders/:id', authMiddleware, requirePermission('chats.edit'), (req, res) => {
    const f = owned(req);
    if (!f) return res.status(404).json({ error: 'Folder not found.' });
    if ('name' in (req.body || {})) db.folders.update(f.id, { name: folderName(req.body.name) });
    res.json({ ok: true });
  });

  app.delete('/api/folders/:id', authMiddleware, requirePermission('chats.edit'), (req, res) => {
    const f = owned(req);
    if (f) {
      for (const c of db.chats.where('folder_id', f.id)) {
        if (c.user_id === req.user.id) db.chats.update(c.id, { folder_id: null });
      }
      db.folders.removeById(f.id);
    }
    res.json({ ok: true });
  });
}