import net from 'net';

export function proxyCount(value) {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'true' || v === 'yes' || v === 'on') return 1;
  return /^\d{1,2}$/.test(v) ? Number(v) : 0;
}

const PROXIES = proxyCount(process.env.TRUST_PROXY);

function plain(address) {
  const text = String(address || '').trim();
  const inner = /^\[([^\]]+)\](?::\d+)?$/.exec(text) || /^(\d+(?:\.\d+){3}):\d+$/.exec(text);
  return (inner ? inner[1] : text).replace(/^::ffff:(?=\d+\.)/i, '').slice(0, 64);
}

export function clientIp(req, proxies = PROXIES) {
  const chain = proxies ? String(req?.headers?.['x-forwarded-for'] || '').split(',').map(plain).filter(Boolean) : [];
  return chain[Math.max(0, chain.length - proxies)] || plain(req?.socket?.remoteAddress);
}

export function networkOf(ip) {
  if (net.isIP(ip) !== 6) return ip;
  const [head, tail] = ip.split('%')[0].toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return groups.slice(0, 4).map(g => parseInt(g, 16).toString(16)).join(':') + '::/64';
}

export const clientNetwork = (req) => networkOf(clientIp(req));