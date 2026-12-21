import { providerSpec } from './providers.js';
import { rememberListing } from './cloudmodels.js';
import { timedFetch, PROBE_TIMEOUT } from './models.js';
import { listAnthropicModels } from '../../llm/index.js';

export async function fetchListing(prov, timeoutMs = PROBE_TIMEOUT) {
  const { spec, base, key } = providerSpec(prov);
  const headers = key ? { Authorization: `Bearer ${key}` } : {};
  let ids;
  let entries = null;
  if (spec.protocol === 'anthropic') {
    if (!key) return { status: 400, error: 'Add an API key to this connection first.' };
    ids = (await listAnthropicModels({ base, key })).map(m => m.id);
  } else if (spec.protocol === 'ollama') {
    const r = await timedFetch(base.replace(/\/v1$/, '') + '/api/tags', { headers }, timeoutMs);
    if (!r.ok) return { status: 502, error: `Backend returned ${r.status}.` };
    const j = await r.json().catch(() => ({}));
    ids = (Array.isArray(j?.models) ? j.models : []).map(x => x?.name || x?.model).filter(Boolean);
  } else {
    const r = await timedFetch(base + '/models', { headers }, timeoutMs);
    if (!r.ok) return { status: 502, error: `Backend returned ${r.status}.` };
    const j = await r.json().catch(() => ({}));
    const raw = Array.isArray(j?.data) ? j.data : (Array.isArray(j?.models) ? j.models : []);
    ids = raw.map(x => (typeof x === 'string' ? x : (x?.id || x?.name))).filter(Boolean);
    entries = raw.filter(x => x && typeof x === 'object');
  }
  if (spec.modelPrefix) ids = ids.map(id => (String(id).startsWith(spec.modelPrefix) ? String(id).slice(spec.modelPrefix.length) : id));
  if (entries) rememberListing(prov.id, entries);
  return { ids: [...new Set(ids)] };
}