import { getSetting, setSetting } from '../../db.js';
import { keyedHash } from '../identity/seal.js';
import { hostAddress } from './localhost.js';

const STORE = 'secret_origins';
const MAX_SECRETS = 500;
const MAX_ORIGINS = 20;

function originOf(url) {
  try { return new URL(hostAddress(String(url || '').trim())).origin; } catch { return ''; }
}

const idOf = (secret) => keyedHash('secret origin', secret);

export function bindSecret(secret, url) {
  const origin = originOf(url);
  if (!secret || !origin) return;
  const known = getSetting(STORE, {});
  const id = idOf(secret);
  const list = known[id] || [];
  if (list.includes(origin)) return;
  const others = Object.entries(known).filter(([key]) => key !== id).slice(1 - MAX_SECRETS);
  setSetting(STORE, Object.fromEntries([...others, [id, [...list, origin].slice(-MAX_ORIGINS)]]));
}

export function secretMoved(secret, url) {
  if (!secret) return false;
  const list = getSetting(STORE, {})[idOf(secret)];
  return !!list && !list.includes(originOf(url));
}

export function secretFor(secret, url) {
  if (!secret || secretMoved(secret, url)) return '';
  bindSecret(secret, url);
  return secret;
}

function bindStored() {
  setSetting(STORE, {});
  for (const p of getSetting('providers', [])) bindSecret(p.api_key, p.base_url);
  bindSecret(getSetting('api_key'), getSetting('api_base_url'));
  for (const s of getSetting('mcp_servers', [])) bindSecret(String(s.headers || '').trim(), s.url);
  for (const voice of ['voice_stt', 'voice_tts']) {
    const [key, url] = [getSetting(voice + '_key'), getSetting(voice + '_url')];
    bindSecret(key, url);
    bindSecret(getSetting(`draft:${voice}_key`) || key, getSetting(`draft:${voice}_url`) || url);
  }
}

if (!getSetting(STORE)) bindStored();