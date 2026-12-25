import { db, getSetting, setSetting, uid } from '../../db.js';
import { lineNames } from '../core/secrets.js';
import { bindSecret, secretFor, secretMoved } from '../core/secretorigin.js';
import { hostAddress } from '../core/localhost.js';
import { memberRequest, memberPolicy } from './net.js';
import { broadcastAdmins, broadcastToUser } from '../ws/broadcast.js';
import { can, groupIdsOf } from '../authz/effective.js';
import { cleanGroupIds } from '../authz/access.js';

export const USER_SERVER_LIMIT = 10;

export function slugify(s) {
  return String(s || '').toLowerCase().trim().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24) || 'server';
}

export function list(userId = null) {
  const raw = userId ? (db.users.byId(userId) || {}).mcp_servers : getSetting('mcp_servers', []);
  return Array.isArray(raw) ? raw.map(s => (s.url ? { ...s, url: hostAddress(s.url) } : s)) : [];
}
function save(arr, userId = null) {
  if (userId) db.users.update(userId, { mcp_servers: arr });
  else setSetting('mcp_servers', arr);
}
export function getEnabled(userId = null, { off = [], workspace = true, personal = true, groups = null, everyServer = false } = {}) {
  const visible = (s) => groups === null || everyServer || !s.access_groups?.length || s.access_groups.some(g => groups.has(g));
  const shared = workspace ? list().filter(s => s.enabled && visible(s)) : [];
  const own = personal && userId && memberPolicy().allowed ? list(userId).filter(s => s.enabled) : [];
  return [...shared, ...own].filter(s => !off.includes(s.id));
}

export function scopeFor(user, off = []) {
  return { off, workspace: can(user, 'tools.mcp'), personal: can(user, 'mcp.connect'), groups: groupIdsOf(user), everyServer: can(user, 'admin.tools') };
}

export const TOOL_MODES = ['on', 'ask', 'off'];

export function defaultMode(tool) {
  const a = tool?.annotations || {};
  return a.destructiveHint === true && a.readOnlyHint !== true ? 'ask' : 'on';
}

export function toolMode(server, tool) {
  const set = server?.tool_modes?.[tool?.name];
  return TOOL_MODES.includes(set) ? set : defaultMode(tool);
}

export function setToolModes(id, modes, userId = null) {
  const server = byId(id, userId);
  if (!server) return { error: 'Server not found.' };
  const known = new Set((server.tools || []).map(t => t.name));
  const next = { ...(server.tool_modes || {}) };
  for (const [name, mode] of Object.entries(modes && typeof modes === 'object' ? modes : {})) {
    if (!known.has(name) || !TOOL_MODES.includes(mode)) continue;
    if (mode === defaultMode(server.tools.find(t => t.name === name))) delete next[name];
    else next[name] = mode;
  }
  patchServer(id, { tool_modes: next }, userId);
  return { server: byId(id, userId) };
}
export function byId(id, userId = null) { return list(userId).find(s => s.id === id) || null; }

export function isMember(server) { return !list().some(s => s.id === server.id); }
export function via(server) { return isMember(server) ? memberRequest(server.url) : {}; }

function validate(b, existingId, userId = null) {
  const name = String(b.name || '').trim().slice(0, 60);
  if (!name) return { error: 'Server name is required.' };
  let slug = slugify(b.slug || name);
  const taken = userId ? [...list(), ...list(userId)] : list();
  if (taken.some(s => s.slug === slug && s.id !== existingId)) slug = slug.slice(0, 20) + '_' + Math.random().toString(36).slice(2, 5);
  const transport = b.transport === 'http' ? 'http' : 'stdio';
  if (userId && transport !== 'http') return { error: 'You can only add HTTP servers. Ask an admin to add a local command server.' };
  const out = {
    name, slug, transport,
    command: String(b.command || '').trim().slice(0, 500),
    args: String(b.args || '').trim().slice(0, 1000),
    env: userId ? '' : String(b.env || '').slice(0, 4000),
    url: String(b.url || '').trim().slice(0, 500),
    headers: String(b.headers || '').slice(0, 2000),
    timeout_s: Math.min(300, Math.max(0, parseInt(b.timeout_s, 10) || 0)),
    enabled: b.enabled !== false,
    access_groups: userId ? [] : cleanGroupIds(b.access_groups)
  };
  if (transport === 'stdio' && !out.command) return { error: 'A command is required for stdio servers.' };
  if (transport === 'http' && !/^https?:\/\//.test(out.url)) return { error: 'A valid http(s) URL is required for HTTP servers.' };
  return out;
}

const COMMAND_FIELDS = ['transport', 'command', 'args', 'env'];

export function changesCommand(b, id = null) {
  const cur = id ? byId(id) : null;
  const next = { ...cur, ...Object.fromEntries(Object.entries(b || {}).filter(([k, v]) => COMMAND_FIELDS.includes(k) && typeof v === 'string')) };
  if (next.transport === 'http') return false;
  return !cur || COMMAND_FIELDS.some(k => String(next[k] || '').trim() !== String(cur[k] || '').trim());
}

export function create(b, userId = null) {
  if (userId && list(userId).length >= USER_SERVER_LIMIT) return { error: 'You have reached the connector limit.' };
  const v = validate(b, undefined, userId);
  if (v.error) return v;
  if (!userId) bindSecret(v.headers.trim(), v.url);
  const server = { id: uid(), ...v, tools: [], status: 'new', error: '', created_at: Date.now() };
  save([...list(userId), server], userId);
  return { server };
}

export function publicServer(s) {
  if (!s) return s;
  const { headers, env, ...rest } = s;
  return { ...rest, tools: publicTools(s), headers: '', env: '', headerNames: lineNames(headers, ':'), envNames: lineNames(env, '='), headersMoved: secretMoved(headers.trim(), s.url) };
}

export function headersOf(server) {
  return isMember(server) ? server.headers : secretFor(String(server.headers || '').trim(), server.url);
}

export function publicTools(s) {
  return (s.tools || []).map(t => ({ ...t, mode: toolMode(s, t), defaultMode: defaultMode(t) }));
}

export function patchServer(id, patch, userId = null) {
  const before = byId(id, userId);
  save(list(userId).map(s => s.id === id ? { ...s, ...patch } : s), userId);
  const after = byId(id, userId);
  if (before && after && ('status' in patch) && (before.status !== after.status || before.error !== after.error)) announce(after, userId);
}

function announce(server, userId) {
  const frame = { type: 'mcp_status', id: server.id, status: server.status || 'new', error: server.error || '', toolCount: (server.tools || []).length };
  if (userId) broadcastToUser(userId, frame);
  else broadcastAdmins(user => (can(user, 'admin.tools') ? frame : null));
}

export function update(id, b, userId = null) {
  const cur = byId(id, userId);
  if (!cur) return { error: 'Server not found.' };
  const given = Object.fromEntries(Object.entries(b || {}).filter(([k, v]) => v !== undefined && !((k === 'headers' || k === 'env') && typeof v !== 'string')));
  const v = validate({ ...cur, ...given }, id, userId);
  if (v.error) return v;
  if (!userId && 'headers' in given) bindSecret(v.headers.trim(), v.url);
  const moved = ['transport', 'command', 'args', 'env', 'url', 'headers'].some(k => (cur[k] || '') !== (v[k] || ''));
  const server = { ...cur, ...v, ...(moved ? { http_mode: '', status: 'new', error: '' } : {}) };
  save(list(userId).map(s => s.id === id ? server : s), userId);
  return { server };
}

export function remove(id, userId = null) {
  if (userId && !byId(id, userId)) return { error: 'Server not found.' };
  save(list(userId).filter(s => s.id !== id), userId);
  return { ok: true };
}