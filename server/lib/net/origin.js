import net from 'net';

const TRUSTED_ORIGINS = new Set(
  String(process.env.TRUSTED_ORIGINS || '')
    .split(',')
    .map(s => s.trim().toLowerCase().replace(/\/+$/, ''))
    .filter(Boolean)
);

export function isHttps(req) {
  return !!req.socket?.encrypted || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

export function requestHost(req) {
  const forwarded = String(req?.headers?.['x-forwarded-host'] || '').split(',')[0].trim();
  return (forwarded || String(req?.headers?.host || '')).trim().toLowerCase();
}

function isLoopbackHost(hostname) {
  const h = String(hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (net.isIPv6(h)) return h === '::1';
  if (net.isIPv4(h)) return h.startsWith('127.');
  return false;
}

function parseOrigin(value) {
  try {
    const u = new URL(String(value));
    return (u.protocol === 'http:' || u.protocol === 'https:') ? u : null;
  } catch { return null; }
}

export function sameOrigin(req) {
  const headers = req?.headers || {};

  const site = headers['sec-fetch-site'];
  if (typeof site === 'string' && site) {
    return site === 'same-origin' || site === 'same-site' || site === 'none';
  }

  const raw = headers.origin;
  if (raw === undefined || raw === null || raw === '') return true;

  const origin = parseOrigin(raw);
  if (!origin) return false;

  if (TRUSTED_ORIGINS.has(origin.origin.toLowerCase())) return true;

  const host = requestHost(req);
  if (host && origin.host.toLowerCase() === host) return true;

  const local = req?.socket?.localAddress;
  if (local && isLoopbackHost(local) && isLoopbackHost(origin.hostname)) return true;

  return false;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function sameOriginGuard(req, res, next) {
  if (SAFE_METHODS.has(req.method) || sameOrigin(req)) return next();
  res.status(403).json({ error: 'cross-origin request refused' });
}