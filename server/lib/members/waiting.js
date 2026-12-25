import crypto from 'crypto';
import { db } from '../../db.js';
import { can } from '../authz/effective.js';
import { clients, broadcastToUsers } from '../ws/broadcast.js';

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;

export function requestCode(user) {
  const digest = crypto.createHash('sha256').update('request:' + user.id).digest();
  const code = Array.from(digest.subarray(0, CODE_LENGTH), b => LETTERS[b % LETTERS.length]).join('');
  return code.slice(0, 3) + '-' + code.slice(3);
}

export function announceWaiting(user = null) {
  const online = new Set([...clients.values()].filter(c => !c.session?.view_as).map(c => c.userId));
  const approvers = [...online].filter(id => can(db.users.byId(id), 'admin.users'));
  broadcastToUsers(approvers, { type: 'waiting', count: db.users.waiting(), ...(user ? { email: user.email } : {}) });
}