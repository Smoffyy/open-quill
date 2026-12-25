import { db } from '../../db.js';
import { withView } from '../authz/viewas.js';

export const clients = new Map();

export function requestedKwargs(msg) {
  const out = {};
  if (msg && typeof msg.reasoningEffort === 'string' && msg.reasoningEffort) out.effort = msg.reasoningEffort;
  if (msg && msg.kwargValues && typeof msg.kwargValues === 'object') {
    for (const k of Object.keys(msg.kwargValues)) {
      const v = msg.kwargValues[k];
      if (v == null) continue;
      out[String(k).slice(0, 40)] = String(v).slice(0, 200);
    }
  }
  return out;
}

function send(ws, msg) { if (ws.readyState !== 1) return; try { ws.send(msg); } catch {} }

export function broadcastConfig(version) {
  broadcastAll({ type: 'config', version });
}

export function broadcastAll(payload) {
  const msg = JSON.stringify(payload);
  for (const ws of clients.keys()) send(ws, msg);
}

export function broadcastAdmins(frameFor) {
  for (const [ws, st] of clients.entries()) {
    if (!st.isAdmin) continue;
    const user = db.users.byId(st.userId);
    const frame = withView(user, st.session, () => frameFor(user));
    if (frame) send(ws, JSON.stringify(frame));
  }
}

export function killSessionSockets(sessionId) {
  if (!sessionId) return;
  const msg = JSON.stringify({ type: 'session_revoked' });
  for (const [ws, st] of clients.entries()) {
    if (st.sessionId === sessionId) {
      try { if (ws.readyState === 1) ws.send(msg); } catch {}
      try { ws.close(); } catch {}
    }
  }
}

export function setSocketRole(userId, isAdmin) {
  for (const st of clients.values()) if (st.userId === userId && !st.session?.view_as) st.isAdmin = !!isAdmin;
}

export function reloadSession(sessionId) {
  for (const [ws, st] of clients.entries()) {
    if (st.sessionId !== sessionId) continue;
    send(ws, JSON.stringify({ type: 'view_changed' }));
    ws.close();
  }
}

export function closeUserSockets(userId) {
  const sessions = new Set();
  for (const st of clients.values()) if (st.userId === userId) sessions.add(st.sessionId);
  for (const id of sessions) killSessionSockets(id);
}

export function broadcastToUser(userId, payload) {
  broadcastToUsers([userId], payload);
}

export function broadcastToUsers(userIds, payload, excludeUserId) {
  const ids = userIds instanceof Set ? userIds : new Set(userIds || []);
  if (!ids.size) return;
  const msg = JSON.stringify(payload);
  for (const [sock, st] of clients.entries()) {
    if (!ids.has(st.userId) || st.userId === excludeUserId) continue;
    send(sock, msg);
  }
}