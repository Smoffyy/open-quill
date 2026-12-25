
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


function parseOrigin(value) {
  try {
    const u = new URL(String(value));
    return (u.protocol === 'http:' || u.protocol === 'https:') ? u : null;
  } catch { return null; }
}

export function sameOrigin(req) {
  const headers = req?.headers || {};

  const raw = headers.origin;
  const origin = parseOrigin(raw);
  if (origin && TRUSTED_ORIGINS.has(origin.origin.toLowerCase())) return true;

  const site = headers['sec-fetch-site'];
  if (typeof site === 'string' && site) return site === 'same-origin' || site === 'none';

  if (raw === undefined || raw === null || raw === '') return true;
  if (!origin) return false;

  const host = requestHost(req);
  return !!host && origin.host.toLowerCase() === host;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function sameOriginGuard(req, res, next) {
  if (SAFE_METHODS.has(req.method) || sameOrigin(req)) return next();
  res.status(403).json({ error: 'cross-origin request refused' });
}