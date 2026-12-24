import { db, uid, now, getSetting, setSetting } from '../../db.js';
import { cacheRates } from '../catalog/pricing.js';
import { resolveModel } from '../catalog/models.js';
import { isRouter } from '../catalog/router.js';
import { can } from '../authz/effective.js';

const HOUR_MS = 60 * 60 * 1000;
const WRAP_RESERVE = 400;
const WORTH_WRITING = 256;
export const DEFAULT_WINDOW_HOURS = 5;
export const LIMIT_REACHED = 'You have reached your usage limit. Pick a free model to keep going, or wait until it resets.';

const running = new Map();

const num = (key, def = 0) => Number(getSetting(key, def)) || def;

function monthAt(offset) {
  const d = new Date(now());
  return new Date(d.getFullYear(), d.getMonth() + offset, 1).getTime();
}

export function boost(at = now()) {
  const factor = num('usage_boost_factor', 1);
  const endsAt = num('usage_boost_ends_at');
  if (factor <= 1 || (endsAt && endsAt <= at)) return null;
  const covers = getSetting('usage_boost_covers', 'both');
  return {
    factor, endsAt, month: covers !== 'window', window: covers !== 'month',
    title: getSetting('usage_boost_title', ''), text: getSetting('usage_boost_text', '')
  };
}

export function isFree(model) {
  return !(Number(model?.cost_in) > 0 || Number(model?.cost_out) > 0);
}

function counted(cost, at) {
  const b = boost(at);
  return { cost, month: b?.month ? cost / b.factor : cost, window: b?.window ? cost / b.factor : cost };
}

export function budgetConfig() {
  return {
    user: num('budget_user'),
    admin: num('budget_admin'),
    windowUser: num('usage_window_user'),
    windowAdmin: num('usage_window_admin'),
    windowMs: num('usage_window_hours', DEFAULT_WINDOW_HOURS) * HOUR_MS,
    warnFraction: Math.min(0.99, Math.max(0.1, num('budget_warn_fraction', 0.8))),
    enforce: getSetting('budget_enforce', '0') === '1'
  };
}

export function budgetFor(user) {
  if (user.budget != null && Number(user.budget) >= 0) return Number(user.budget);
  const cfg = budgetConfig();
  return can(user, 'admin.panel') ? cfg.admin : cfg.user;
}

const resetAt = (user) => Math.max(num('usage_reset_at'), Number(user.usage_reset_at) || 0);

function openWindowAt(user, windowMs, at) {
  const start = Number(user.usage_window_at) || 0;
  return start && start >= resetAt(user) && at < start + windowMs ? start : 0;
}

function startWindow(userId, at = now()) {
  const user = db.users.byId(userId);
  if (user && !openWindowAt(user, budgetConfig().windowMs, at)) db.users.update(userId, { usage_window_at: at });
}

function usedSince(userId, since) {
  const sum = db.usage.countedSince(userId, since);
  for (const r of running.values()) {
    if (r.userId !== userId) continue;
    sum.cost += r.cost;
    sum.month += r.month;
    sum.window += r.window;
  }
  return sum;
}

function wasReached(user, kind, cap, factor, resetsAt) {
  const hit = user.usage_hit;
  return !!hit && hit.kind === kind && hit.cap === cap && hit.factor === factor && hit.resetsAt === resetsAt && hit.at >= resetAt(user);
}

function limitOf(user, kind, cap, used, times, warnFraction, factor) {
  const fraction = used / cap;
  const over = fraction >= 1 || wasReached(user, kind, cap, factor, times.resetsAt);
  const state = over ? 'over' : fraction >= warnFraction ? 'warn' : 'ok';
  return { kind, cap, used, left: Math.max(0, cap - used), fraction, state, factor, ...times };
}

function fallbackFor(user) {
  const model = resolveModel(getSetting('usage_fallback_model', ''), user);
  if (!model || !isFree(model) || isRouter(model)) return null;
  return model.unavailable && !can(user, 'models.unavailable') ? null : model;
}

function giftFor(user, at) {
  const gift = getSetting('usage_gift', null);
  return gift && gift.expiresAt > at && user.usage_gift_claimed !== gift.id ? gift : null;
}

const STATES = ['none', 'ok', 'warn', 'over'];

export function budgetStatus(account) {
  const user = db.users.byId(account.id) || account;
  const at = now();
  const cfg = budgetConfig();
  const admin = can(user, 'admin.panel');
  const active = boost(at);
  const reset = resetAt(user);
  const monthStart = monthAt(0);
  const monthSince = Math.max(monthStart, reset);
  const sum = usedSince(user.id, monthSince);
  const monthCap = budgetFor(user);
  const windowCap = admin ? cfg.windowAdmin : cfg.windowUser;
  const windowStart = openWindowAt(user, cfg.windowMs, at);
  const month = monthCap ? limitOf(user, 'month', monthCap, sum.month, {
    startsAt: monthStart, resetsAt: monthAt(1), since: Math.max(monthSince, Number(user.created_at) || 0)
  }, cfg.warnFraction, active?.month ? active.factor : 1) : null;
  const window = windowCap ? limitOf(user, 'window', windowCap, windowStart ? usedSince(user.id, windowStart).window : 0, {
    startsAt: windowStart || null, resetsAt: windowStart ? windowStart + cfg.windowMs : null, since: windowStart || null, lengthMs: cfg.windowMs
  }, cfg.warnFraction, active?.window ? active.factor : 1) : null;
  const limits = [window, month].filter(Boolean);
  const over = limits.filter(l => l.state === 'over');
  const enforce = cfg.enforce && !admin;
  const gift = limits.length ? giftFor(user, at) : null;
  return {
    at, enforce, month, window, spent: sum.cost,
    state: STATES[Math.max(0, ...limits.map(l => STATES.indexOf(l.state)))],
    resetsAt: over.length ? Math.max(...over.map(l => l.resetsAt)) : null,
    fallback: enforce && over.length ? fallbackFor(user)?.id || null : null,
    boost: active && limits.length ? { ...active, saved: Math.max(0, sum.cost - Math.min(sum.month, sum.window)) } : null,
    gift: gift ? { id: gift.id, expiresAt: gift.expiresAt } : null
  };
}

const limited = (status) => status.enforce && status.state === 'over';

export function usageRefusal(user, model) {
  return !isFree(model) && limited(budgetStatus(user)) ? LIMIT_REACHED : '';
}

export function modelWithinLimit(account, model) {
  const user = db.users.byId(account.id) || account;
  return usageRefusal(user, model) ? fallbackFor(user) : model;
}

export function monthUsedByUser() {
  const global = Math.max(monthAt(0), num('usage_reset_at'));
  const out = db.usage.countedByUser(global);
  for (const u of db.users.all()) {
    if (Number(u.usage_reset_at) > global) out.set(u.id, db.usage.countedSince(u.id, u.usage_reset_at).month);
  }
  return out;
}

export function usageCost(model, usage) {
  const prompt = usage?.prompt || 0, completion = usage?.completion || 0;
  const read = Math.min(prompt, usage?.cacheRead || 0);
  const write = Math.min(prompt - read, usage?.cacheWrite || 0);
  const costIn = Number(model?.cost_in) || 0, costOut = Number(model?.cost_out) || 0;
  const rates = cacheRates(model?.internal_name);
  const input = (prompt - read - write) + read * rates.read + write * rates.write;
  return (input / 1e6) * costIn + (completion / 1e6) * costOut;
}

export function recordUsage(userId, model, usage, name = model.display_name || '') {
  if (!usage || !(usage.prompt || usage.completion)) return null;
  const prompt = usage.prompt || 0, completion = usage.completion || 0;
  const costIn = Number(model.cost_in) || 0, costOut = Number(model.cost_out) || 0;
  const at = now();
  const cost = usageCost(model, usage);
  const rec = {
    prompt, completion, total: usage.total || prompt + completion,
    cache_read: usage.cacheRead || 0, cache_write: usage.cacheWrite || 0, cost
  };
  if (cost) startWindow(userId, at);
  const share = counted(cost, at);
  const boosted = share.month !== cost || share.window !== cost ? { count_month: share.month, count_window: share.window } : {};
  db.usage.insert({ id: uid(), user_id: userId, model_id: model.id, model_name: name, ...rec, ...boosted, cost_in: costIn, cost_out: costOut, created_at: at });
  return rec;
}

export function usageGuard(userId, key, model) {
  const user = db.users.byId(userId);
  if (!user || isFree(model)) return null;
  startWindow(userId);
  const costIn = (Number(model.cost_in) || 0) / 1e6;
  const costOut = (Number(model.cost_out) || 0) / 1e6;
  const tightest = () => {
    const status = budgetStatus(user);
    if (!status.enforce) return null;
    return [status.window, status.month].filter(Boolean).map(l => ({ ...l, room: l.left * l.factor })).sort((a, b) => a.room - b.room)[0] || null;
  };
  const beforeWrapUp = (room, promptCost, resend) => Math.floor((room - promptCost - WRAP_RESERVE * costOut) / (costOut + (resend ? costIn : 0)));
  return {
    track(usage) { running.set(key, { userId, ...counted(usageCost(model, usage), now()) }); },
    settle() { running.delete(key); },
    worthWriting(promptTokens) {
      const limit = tightest();
      const promptCost = promptTokens * costIn;
      return !limit || (costOut > 0 && beforeWrapUp(limit.room - promptCost, promptCost, true) >= WORTH_WRITING);
    },
    outputRoom(promptTokens, { resend, started, again = promptTokens }) {
      const limit = tightest();
      if (!limit) return Infinity;
      const promptCost = promptTokens * costIn;
      const room = limit.room - promptCost;
      if (!costOut) return room > 0 ? Infinity : 0;
      const kept = beforeWrapUp(room, again * costIn, resend);
      return started || kept >= WORTH_WRITING ? kept : Math.floor(room / costOut);
    },
    reached() {
      const limit = tightest();
      if (!limit) return null;
      const { kind, cap, factor, resetsAt, lengthMs } = limit;
      db.users.update(userId, { usage_hit: { kind, cap, factor, resetsAt, at: now() } });
      return { kind, resetsAt, hours: lengthMs ? lengthMs / HOUR_MS : null };
    }
  };
}

export function resetUsage() {
  setSetting('usage_reset_at', now());
}

export function giftReset(expiresAt) {
  const gift = expiresAt ? { id: uid(), expiresAt, createdAt: now() } : null;
  setSetting('usage_gift', gift);
  return gift;
}

export function currentGift() {
  const gift = getSetting('usage_gift', null);
  return gift && gift.expiresAt > now() ? gift : null;
}

export function claimGift(user) {
  const gift = giftFor(db.users.byId(user.id) || user, now());
  if (!gift) return false;
  db.users.update(user.id, { usage_reset_at: now(), usage_gift_claimed: gift.id });
  return true;
}