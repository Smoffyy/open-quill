const GEN_KEYS = ['temperature', 'top_p', 'top_k', 'min_p', 'max_tokens', 'frequency_penalty', 'presence_penalty', 'repeat_penalty'];

export function cleanGenParams(input) {
  const g = input && typeof input === 'object' ? input : {};
  const out = {};
  for (const k of GEN_KEYS) {
    const n = Number(g[k]);
    if (g[k] !== '' && g[k] != null && Number.isFinite(n)) out[k] = n;
  }
  return Object.keys(out).length ? out : null;
}

export function cleanSystemOverride(text) {
  return String(text || '').slice(0, 24000);
}

export function cleanMcpOff(list) {
  return (Array.isArray(list) ? list : []).filter(id => typeof id === 'string' && /^[\w-]{1,64}$/.test(id)).slice(0, 100);
}