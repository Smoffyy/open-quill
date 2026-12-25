const RECORD_OPEN = '[[OQR:';
const THINK_OPEN = '[[OQT:';
const RECORD_RE = /\[\[OQR:([A-Za-z0-9+/=]+)\]\]/g;
const THINK_RE = /\[\[OQT:\d+\]\]/g;
const PADDED_THINK_RE = /\n*\[\[OQT:\d+\]\]\n*/g;
const MARKER_RE = /\[\[OQ(?:R:[A-Za-z0-9+/=]+|T:\d+)\]\]/g;
const PARTIAL_RE = /\[\[OQ[RT]:[^\]]*(?:\]\]|$)/g;

export function encodeRecord(record) {
  return '\n\n' + RECORD_OPEN + Buffer.from(JSON.stringify(record), 'utf8').toString('base64') + ']]\n';
}

export function decodeRecord(b64) {
  try { return JSON.parse(Buffer.from(b64, 'base64').toString('utf8')); } catch { return null; }
}

export function hasRecords(text) {
  return String(text || '').includes(RECORD_OPEN);
}

export function recordMatches(text) {
  return [...String(text || '').matchAll(RECORD_RE)].map(m => ({ start: m.index, end: m.index + m[0].length, record: decodeRecord(m[1]) }));
}

export function readRecords(text) {
  return recordMatches(text).map(m => m.record).filter(Boolean);
}

export function replaceRecords(text, fn) {
  return String(text || '').replace(RECORD_RE, (_, b64) => fn(decodeRecord(b64)));
}

export function filterRecords(text, keep) {
  return String(text || '').replace(RECORD_RE, (mark, b64) => (keep(decodeRecord(b64)) ? mark : ''));
}

export function markersIn(text) {
  return String(text || '').match(MARKER_RE) || [];
}

export function recordIndexFrom(text, from) {
  return text.indexOf(RECORD_OPEN, from);
}

export function thinkMark(index) {
  return '\n\n' + THINK_OPEN + index + ']]\n';
}

export function afterLastThinkMark(text) {
  const at = text.lastIndexOf(THINK_OPEN);
  return at === -1 ? text : text.slice(text.indexOf(']]', at) + 2);
}

export function stripRecords(text) {
  return String(text || '').replace(RECORD_RE, '');
}

export function stripThinkMarks(text, padded = false) {
  return padded ? String(text || '').replace(PADDED_THINK_RE, '\n\n') : String(text || '').replace(THINK_RE, '');
}

export function stripMarkers(text) {
  return stripThinkMarks(stripRecords(text));
}

export function stripPartialMarkers(text) {
  return String(text || '').replace(PARTIAL_RE, '');
}