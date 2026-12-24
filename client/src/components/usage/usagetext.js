import { t, fmtDate, fmtDateTime, fmtNumber, fmtUnit } from '../../i18n.jsx';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const TIME = { hour: 'numeric', minute: '2-digit' };

const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

export function whenText(at, now = Date.now()) {
  if (sameDay(at, now)) return fmtDateTime(at, TIME);
  if (Math.abs(at - now) < 6 * DAY_MS) return fmtDateTime(at, { weekday: 'long', ...TIME });
  return fmtDate(at, { month: 'short', day: 'numeric' });
}

export function resetText(at, now = Date.now()) {
  return sameDay(at, now) ? t('Resets at {time}', { time: whenText(at, now) }) : t('Resets {when}', { when: whenText(at, now) });
}

export function durationText(ms) {
  const minutes = Math.max(0, Math.floor(ms / MINUTE_MS));
  const hours = Math.floor(minutes / 60);
  const parts = [];
  if (hours) parts.push(fmtUnit(hours, 'hour', 'short'));
  if (minutes % 60 || !hours) parts.push(fmtUnit(minutes % 60, 'minute', 'short'));
  return parts.join(' ');
}

export function nowText(limit, now) {
  if (limit.kind === 'window') return t('Now: {elapsed} of {total}', { elapsed: durationText(now - limit.startsAt), total: durationText(limit.lengthMs) });
  const day = new Date(now).getDate();
  const days = Math.round((limit.resetsAt - limit.startsAt) / DAY_MS);
  return t('Now: day {day} of {days}', { day: fmtNumber(day), days: fmtNumber(days) });
}

export const factorText = (factor) => fmtNumber(factor, { maximumFractionDigits: 2 }) + 'x';

export const percentText = (limit) => fmtNumber(limit.state === 'over' ? 100 : Math.floor(limit.fraction * 100)) + '%';