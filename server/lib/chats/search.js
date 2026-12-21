import { db } from '../../db.js';
import { activePath } from './tree.js';
import { stripToolSyntax } from '../context/history.js';

const CHAT_SEARCH_MAX = 25;
const CHAT_SEARCH_SCAN = 400;

export function runChatSearchTool(userId, currentChatId, call, projectId = null) {
  if (call.tool === 'chat_search') {
    const q = String(call.query || '').trim().toLowerCase();
    if (!q) return { ok: false, error: 'Empty query.' };
    const byId = new Map();
    for (const c of db.chats.listByUser(userId)) if (c.id !== currentChatId && (!projectId || c.project_id === projectId)) byId.set(c.id, c);
    const dateOf = (c) => new Date(c.updated_at || 0).toISOString().slice(0, 10);
    const matches = [];
    const seen = new Set();
    for (const c of byId.values()) {
      const title = c.title || 'Untitled';
      if (!title.toLowerCase().includes(q)) continue;
      seen.add(c.id);
      matches.push({ chat_id: c.id, title, date: dateOf(c), text: '(title match)' });
      if (matches.length >= CHAT_SEARCH_MAX) break;
    }
    if (matches.length < CHAT_SEARCH_MAX) {
      for (const row of db.messages.searchForUser(userId, q, CHAT_SEARCH_SCAN)) {
        const c = byId.get(row.chatId);
        if (!c || seen.has(c.id)) continue;
        const content = String(row.content || '');
        const idx = content.toLowerCase().indexOf(q);
        if (idx === -1) continue;
        seen.add(c.id);
        matches.push({
          chat_id: c.id, title: c.title || 'Untitled', date: dateOf(c), role: row.role || '',
          text: content.slice(Math.max(0, idx - 80), idx + q.length + 120).replace(/\s+/g, ' ')
        });
        if (matches.length >= CHAT_SEARCH_MAX) break;
      }
    }
    return { ok: true, query: call.query, count: matches.length, matches };
  }
  if (call.tool === 'chat_view') {
    const c = db.chats.byId(String(call.chat_id || ''));
    if (!c || c.user_id !== userId || (projectId && c.project_id !== projectId)) return { ok: false, error: 'No such chat.' };
    const limit = Math.min(60, Math.max(1, parseInt(call.limit) || 20));
    const msgs = activePath(c.id).filter(m => m.role === 'user' || m.role === 'assistant').slice(-limit)
      .map(m => ({ role: m.role, content: stripToolSyntax(String(m.content || '')).slice(0, 2000) }));
    return { ok: true, chat_id: c.id, title: c.title || 'Untitled', count: msgs.length, messages: msgs };
  }
  return { ok: false, error: 'Unknown chat tool.' };
}

export function formatChatSearchResult(call, r) {
  if (!r.ok) return `${call.tool} \u2192 ERROR: ${r.error}`;
  if (call.tool === 'chat_search') {
    return `chat_search "${call.query}" \u2192 ${r.count} match(es)` + (r.matches.length ? '\n' + r.matches.map(m => `[${m.chat_id}] ${m.title} (${m.date})${m.role ? ' ' + m.role : ''}: ${m.text}`).join('\n') : '');
  }
  return `chat_view ${r.chat_id} \u2014 ${r.title} \u2192\n` + r.messages.map(m => `${m.role}: ${m.content}`).join('\n');
}

export function chatSearchPayload(call, r) {
  const o = { ok: !!r.ok };
  if (r.error) o.error = r.error;
  if (r.count != null) o.count = r.count;
  if (r.title) o.title = r.title;
  if (call.tool === 'chat_search' && Array.isArray(r.matches)) o.matches = r.matches.slice(0, 10).map(m => ({ chat_id: m.chat_id, title: m.title }));
  return o;
}