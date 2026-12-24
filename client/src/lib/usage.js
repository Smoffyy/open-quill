import { useSyncExternalStore } from 'react';
import { api } from './api.js';

const HOUR_MS = 60 * 60 * 1000;
const MAX_TIMER_MS = 2 ** 31 - 1;
const MIN_SHARE = 0.05;

let status = null;
let timer = null;
const subs = new Set();

export const isPriced = (model) => !!model && model.kind !== 'router' && (Number(model.priceIn) > 0 || Number(model.priceOut) > 0);
export const limitReached = (s) => !!s && s.enforce && s.state === 'over';
export const blocksModel = (s, model) => limitReached(s) && isPriced(model);
export const limitsOf = (s) => (s ? [s.window, s.month].filter(Boolean) : []);

export function tightestLimit(s) {
  return limitsOf(s).sort((a, b) => b.fraction - a.fraction)[0] || null;
}

export function elapsedShare(limit, now) {
  if (limit?.startsAt == null || limit.resetsAt == null) return null;
  return Math.min(1, Math.max(0, (now - limit.startsAt) / (limit.resetsAt - limit.startsAt)));
}

export function runsOutAt(limit, now) {
  if (limit?.since == null || limit.state === 'over' || limit.fraction < MIN_SHARE) return null;
  const elapsed = now - limit.since;
  if (elapsed < Math.min(HOUR_MS, (limit.resetsAt - limit.startsAt) * MIN_SHARE)) return null;
  const at = now + limit.left * (elapsed / limit.used);
  return at < limit.resetsAt ? at : null;
}

export function nextChange(s, now) {
  const times = [s?.window?.resetsAt, s?.month?.resetsAt, s?.boost?.endsAt, s?.gift?.expiresAt].filter(at => at > now);
  return times.length ? Math.min(...times) : null;
}

export function setUsage(next) {
  if (!next || (status && next.at < status.at)) return;
  status = next;
  clearTimeout(timer);
  const now = Date.now();
  const change = nextChange(next, now);
  if (change && change - now < MAX_TIMER_MS) timer = setTimeout(loadUsage, change - now + 1000);
  for (const fn of subs) fn();
}

export async function loadUsage() {
  try { setUsage(await api.get('/api/me/budget')); } catch {}
}

const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };

export function useUsage() {
  return useSyncExternalStore(subscribe, () => status, () => status);
}