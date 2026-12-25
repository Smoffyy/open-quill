import path from 'path';
import { db, uid, now, tx } from '../../db.js';
import { can } from '../authz/effective.js';
import { ownsUpload } from '../authz/acl.js';
import { resolveModel } from '../catalog/models.js';
import { cleanAttachments } from '../files/attachments.js';
import { readUpload } from '../files/uploads.js';
import { memoriesOf } from '../members/memory.js';
import { createProject, projectText } from '../projects/projectrows.js';
import { cleanTags, parseTags } from './chattags.js';
import { createFolder, folderName, foldersOf } from './folders.js';
import { ensureChain, sortedMsgs } from './tree.js';
import { visibleReply } from './replyview.js';

const TITLE_MAX = 200;
const INSTRUCTIONS_MAX = 8000;
const KEY_MAX = 200;

const text = (value, cap = Infinity) => (typeof value === 'string' ? value.slice(0, cap) : '');
const list = (value) => (Array.isArray(value) ? value : []);
const fileOf = (url) => path.posix.basename(String(url || ''));

function exportMessage(m, user, files) {
  const attachments = list(m.attachments).map(a => {
    const file = ownsUpload(user, a.url) ? fileOf(a.url) : undefined;
    if (file) files.add(file);
    return { name: a.name, type: a.type, size: a.size, file };
  });
  const shown = visibleReply(user, m);
  return {
    id: m.id, parent_id: m.parent_id ?? null, role: m.role, content: shown.content, created_at: m.created_at,
    model_id: m.model_id || undefined, model_name: m.model_name || undefined,
    reasoning: shown.reasoning || undefined, reasoning_ms: m.reasoning_ms || undefined,
    reasoning_segs: shown.segs || undefined, reasoning_seg_ms: shown.segMs || undefined,
    pinned: m.pinned || undefined, truncated: m.truncated || undefined,
    attachments: attachments.length ? attachments : undefined
  };
}

export function exportBundle(user) {
  const files = new Set();
  const folders = foldersOf(user.id);
  const projects = db.projects.byUser(user.id);
  const folderNames = new Map(folders.map(f => [f.id, f.name]));
  const projectNames = new Map(projects.map(p => [p.id, p.name]));
  const chats = db.chats.oldestByUser(user.id).map(row => {
    const c = ensureChain(row.id);
    return {
      id: c.id, key: c.import_key || c.id, title: c.title, mode: c.mode === 'code' ? 'code' : 'chat',
      starred: !!c.starred, archived: !!c.archived, tags: Array.isArray(c.tags) ? c.tags : parseTags(c.tags),
      folder: folderNames.get(c.folder_id), project: projectNames.get(c.project_id),
      instructions: c.instructions || undefined, summary: c.summary || '', summary_upto: c.summary_upto || undefined,
      created_at: c.created_at, updated_at: c.updated_at, active_leaf: c.active_leaf,
      messages: sortedMsgs(c.id).map(m => exportMessage(m, user, files))
    };
  });
  const u = db.users.byId(user.id) || {};
  const bundle = {
    type: 'open-quill-chats-export', version: 3, exportedAt: new Date().toISOString(),
    folders: folders.map(f => f.name),
    projects: projects.map(p => ({ name: p.name, description: p.description || '', instructions: p.instructions || '', notes: p.notes || '', starred: !!p.starred })),
    chats,
    profile: {
      instructions: u.instructions || '', memories: memoriesOf(user.id),
      styles: list(u.styles),
      prefs: u.prefs && typeof u.prefs === 'object' ? u.prefs : {}
    }
  };
  return { bundle, files };
}

export function* archiveEntries({ bundle, files }) {
  yield { name: 'chats.json', data: Buffer.from(JSON.stringify(bundle)) };
  for (const file of files) {
    const data = readUpload(file);
    if (data) yield { name: 'files/' + file, data, store: true };
  }
}

function ownFolders(user, names) {
  const found = new Map(foldersOf(user.id).map(f => [f.name, f.id]));
  if (!can(user, 'chats.edit')) return found;
  for (const raw of names) {
    const name = folderName(text(raw));
    if (found.has(name)) continue;
    const folder = createFolder(user.id, name);
    if (!folder) break;
    found.set(name, folder.id);
  }
  return found;
}

function ownProjects(user, wanted) {
  const found = new Map(db.projects.byUser(user.id).map(p => [p.name, p.id]));
  if (!can(user, 'projects.create')) return found;
  for (const fields of wanted) {
    if (!fields || typeof fields !== 'object') continue;
    const name = projectText.name(fields.name);
    if (found.has(name)) continue;
    const project = createProject(user.id, fields);
    if (!project) break;
    found.set(name, project.id);
  }
  return found;
}

function readMessages(messages, { chatId, user, modelIdOf, at }) {
  const tree = messages.some(m => m && typeof m === 'object' && 'parent_id' in m);
  const placed = new Map();
  const rows = [];
  let last = null;
  for (const m of messages) {
    if (!m || typeof m !== 'object') continue;
    const parent = tree ? placed.get(m.parent_id) || null : last;
    if ((m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string') {
      placed.set(m.id, parent);
      continue;
    }
    const earliest = parent ? parent.created_at + 1 : 1;
    const sent = Number(m.created_at);
    const row = {
      id: uid(), chat_id: chatId, role: m.role, content: m.content, reasoning: text(m.reasoning),
      model_id: modelIdOf(m.model_id), model_name: text(m.model_name, 120),
      attachments: cleanAttachments(m.attachments, user), parent_id: parent ? parent.id : null,
      created_at: sent > 0 && sent <= at ? Math.max(Math.round(sent), earliest) : parent ? earliest : at
    };
    if (Array.isArray(m.reasoning_segs)) row.reasoning_segs = m.reasoning_segs.map(s => text(s));
    if (Array.isArray(m.reasoning_seg_ms)) row.reasoning_seg_ms = m.reasoning_seg_ms.map(n => Number(n) || 0);
    if (Number(m.reasoning_ms) > 0) row.reasoning_ms = Number(m.reasoning_ms);
    if (m.pinned) row.pinned = true;
    if (m.truncated) row.truncated = true;
    rows.push(row);
    placed.set(m.id, row);
    last = row;
  }
  return { rows, placed, last };
}

export function importBundle(user, { chats, folders, projects }) {
  const at = now();
  const known = db.chats.importKeys(user.id);
  const folderIds = ownFolders(user, list(folders));
  const projectIds = ownProjects(user, list(projects));
  const modelIds = new Map();
  const modelIdOf = (id) => {
    if (typeof id !== 'string' || !id) return null;
    if (!modelIds.has(id)) modelIds.set(id, resolveModel(id, user) ? id : null);
    return modelIds.get(id);
  };
  let imported = 0;
  let skipped = 0;
  tx(() => {
    for (const c of chats) {
      if (!c || !Array.isArray(c.messages)) continue;
      const key = text(c.key, KEY_MAX);
      if (key && known.has(key)) { skipped++; continue; }
      const id = uid();
      const { rows, placed, last } = readMessages(c.messages, { chatId: id, user, modelIdOf, at });
      if (!rows.length) continue;
      const code = c.mode === 'code' && can(user, 'code.use');
      const updated = Number(c.updated_at);
      db.chats.insert({
        id, user_id: user.id, title: text(c.title, TITLE_MAX) || 'Imported chat', mode: code ? 'code' : 'chat', sandbox: 0,
        project_id: code ? null : projectIds.get(c.project) || null, folder_id: code ? null : folderIds.get(c.folder) || null,
        starred: c.starred ? 1 : 0, archived: c.archived ? 1 : 0, tags: cleanTags(c.tags),
        instructions: text(c.instructions, INSTRUCTIONS_MAX),
        summary: text(c.summary), summary_upto: Number(c.summary_upto) || 0, import_key: key || undefined,
        created_at: rows[0].created_at, updated_at: updated > 0 && updated <= at ? updated : last.created_at,
        active_leaf: (placed.get(c.active_leaf) || last).id
      });
      for (const row of rows) db.messages.insert(row);
      if (key) known.add(key);
      imported++;
    }
  });
  return { imported, skipped };
}