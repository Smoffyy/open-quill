import { db, uid, now } from '../../db.js';
import { clientIp } from '../net/clientip.js';

const AUDIT_RETENTION_MS = 120 * 24 * 60 * 60 * 1000;

export const actingAs = (req, user) => ({ user, headers: req.headers, socket: req.socket });

export function logAudit(req, action, target = {}) {
  try {
    db.audit.insert({
      id: uid(), ts: now(), actor_id: req.user?.id || null,
      actor_email: req.user?.email || 'system', action,
      target_type: target.type || null, target_id: target.id || null,
      meta: target.meta || null, ip: clientIp(req)
    });
  } catch (e) { console.error('[audit] could not record', action, e.message); }
}

export function pruneAudit() {
  try { db.audit.prune(now() - AUDIT_RETENTION_MS); } catch (e) { console.error('[audit] could not prune', e.message); }
}