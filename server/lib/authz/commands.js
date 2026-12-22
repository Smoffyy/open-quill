import { can, isOwner } from './effective.js';
import { isolatedCommands, boxesReady } from '../../sandbox/boxes.js';

const SWITCHED_OFF = /^(off|0|false|no)$/i.test(String(process.env.CODE_COMMANDS || ''));

export function commandAccess(user) {
  if (!can(user, 'code.use')) return 'off';
  if (isolatedCommands) return boxesReady() ? 'isolated' : 'off';
  return !SWITCHED_OFF && isOwner(user) ? 'direct' : 'off';
}

export function commandPolicy() {
  if (isolatedCommands) return 'isolated';
  return SWITCHED_OFF ? 'off' : 'owner';
}