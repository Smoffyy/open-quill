import { createHash } from 'node:crypto';
import { resolveProvider, providerSpec } from './providers.js';
import { normalizeMessages, requestKwargs } from '../../llm/wire.js';
import { replayFieldOf } from './kwargs.js';
import { LruMap } from '../core/lru.js';
import { fetchJson, positiveInt } from '../core/fetchjson.js';

const tokenCache = new LruMap(400);
const TOKENIZE_MS = 15000;

function endpointFor(model) {
  const prov = resolveProvider(model && model.provider_id);
  if (!prov || prov.type !== 'vllm') return null;
  const { base, key } = providerSpec(prov);
  return {
    root: String(base).replace(/\/+$/, '').replace(/\/v\d+$/, ''),
    headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
    name: String(model.internal_name || '')
  };
}

export function isVllm(model) {
  const prov = resolveProvider(model && model.provider_id);
  return !!prov && prov.type === 'vllm';
}

export async function vllmPromptTokens(model, messages, tools) {
  const ep = endpointFor(model);
  if (!ep) return 0;
  const prefill = !!(messages.length && messages[messages.length - 1].prefill);
  const kwargs = requestKwargs(model).chat_template_kwargs;
  const body = {
    model: ep.name, messages: normalizeMessages('openai', messages, replayFieldOf(model)),
    add_generation_prompt: !prefill, ...(prefill ? { continue_final_message: true } : {}),
    ...(Array.isArray(tools) && tools.length ? { tools } : {}),
    ...(kwargs ? { chat_template_kwargs: kwargs } : {})
  };
  const raw = JSON.stringify(body);
  const sig = createHash('sha1').update(ep.root + '|' + raw).digest('hex');
  const cached = tokenCache.get(sig);
  if (cached) return cached;
  const r = await fetchJson(ep.root + '/tokenize', { method: 'POST', headers: ep.headers, body: raw }, TOKENIZE_MS);
  const n = positiveInt(r?.count) || (Array.isArray(r?.tokens) ? r.tokens.length : 0);
  if (!n) return 0;
  tokenCache.set(sig, n);
  return n;
}

export async function vllmTextTokens(model, text) {
  const ep = endpointFor(model);
  if (!ep) return 0;
  const r = await fetchJson(ep.root + '/tokenize', { method: 'POST', headers: ep.headers, body: JSON.stringify({ model: ep.name, prompt: String(text || ''), add_special_tokens: false }) }, TOKENIZE_MS);
  return positiveInt(r?.count) || (Array.isArray(r?.tokens) ? r.tokens.length : 0);
}