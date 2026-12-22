import { getSetting } from '../../db.js';
import { can } from '../authz/effective.js';
import { rateLimiter, throttle } from '../net/ratelimit.js';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const MAX_MEMBERS = 100000;

export const DEFAULT_PER_MINUTE = 30;

const inMinute = rateLimiter({ windowMs: MINUTE_MS, maxKeys: MAX_MEMBERS });
const inDay = rateLimiter({ windowMs: DAY_MS, maxKeys: MAX_MEMBERS });

export function messageRefusal(user) {
  if (can(user, 'admin.panel')) return '';
  const perMinute = Number(getSetting('messages_per_minute', DEFAULT_PER_MINUTE)) || 0;
  const perDay = Number(getSetting('messages_per_day', 0)) || 0;
  if (perMinute && !inMinute(user.id, perMinute)) return 'You are sending messages too quickly. Wait a minute and try again.';
  if (perDay && !inDay(user.id, perDay)) return 'You have reached the number of messages you can send in a day. Try again tomorrow.';
  return '';
}

const TOO_MANY = 'Too many requests. Wait a minute and try again.';

export const modelCalls = throttle(rateLimiter({ windowMs: MINUTE_MS, max: 60, maxKeys: MAX_MEMBERS }), TOO_MANY);
export const voiceCalls = throttle(rateLimiter({ windowMs: MINUTE_MS, max: 180, maxKeys: MAX_MEMBERS }), TOO_MANY);