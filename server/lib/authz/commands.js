import { db } from '../../db.js';
import { can, isOwner } from './effective.js';
import { isolatedCommands, boxesReady } from '../../sandbox/boxes.js';

export function commandMode(value) {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'trusted') return 'trusted';
  return /^(off|0|false|no)$/.test(v) ? 'off' : 'owner';
}

const MODE = commandMode(process.env.CODE_COMMANDS);

export function mayRunDirectly(user, mode = MODE) {
  if (mode === 'off') return false;
  return isOwner(user) || (mode === 'trusted' && user?.run_commands === 1);
}

export function commandAccess(user) {
  if (!can(user, 'code.use')) return 'off';
  if (isolatedCommands) return boxesReady() ? 'isolated' : 'off';
  return mayRunDirectly(user) ? 'direct' : 'off';
}

export const commandPolicy = () => (isolatedCommands ? 'isolated' : MODE);

export function trustedPeople() {
  if (commandPolicy() !== 'trusted') return 0;
  return db.users.all().filter(u => !isOwner(u) && commandAccess(u) === 'direct').length;
}