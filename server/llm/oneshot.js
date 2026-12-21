import { modelProvider, endpoint, authHeaders } from './provider.js';
import { ollamaOptions } from './sampling.js';
import { oneShotKwargPayload, stripNestedKwargs } from '../lib/catalog/kwargs.js';
import { oneShotAnthropic } from './anthropic.js';
import { memoFor, postWithRecovery, upstreamMessage } from './compat.js';
import { queueKey, inLine } from './slots.js';
import { normalizeMessages } from './wire.js';
import { prefillWire, chunkText } from './stream.js';
import { buildResponsesBody, fixResponsesBody, responsesText, usageOf as responsesUsage } from './responses.js';

const ONESHOT_TIMEOUT = 120000;

function post(url, init, signal) {
  const timeout = AbortSignal.timeout(ONESHOT_TIMEOUT);
  return fetch(url, { ...init, signal: signal ? AbortSignal.any([timeout, signal]) : timeout });
}

const usageOf = (prompt, completion) => ({ prompt: prompt || 0, completion: completion || 0, total: (prompt || 0) + (completion || 0) });

async function oneShotDirect(model, messages, signal, maxTokens) {
  const { spec, base, key } = modelProvider(model);
  if (spec.protocol === 'anthropic') {
    return oneShotAnthropic({ model, spec, base, key, messages, kwargs: oneShotKwargPayload(model), signal });
  }
  if (spec.protocol === 'ollama') {
    const res = await post(endpoint(base, '/api/chat'), {
      method: 'POST', headers: authHeaders(key),
      body: JSON.stringify({ model: model.internal_name, messages: normalizeMessages(spec.protocol, messages), stream: false, think: false, options: { ...ollamaOptions(model, spec), ...(maxTokens > 0 ? { num_predict: maxTokens } : {}) }, ...stripNestedKwargs(oneShotKwargPayload(model)) })
    }, signal);
    if (!res.ok) throw new Error(upstreamMessage(res.status, await res.text().catch(() => '')));
    const json = await res.json();
    return { text: json.message?.content?.trim() || '', usage: usageOf(json.prompt_eval_count, json.eval_count) };
  }
  if (spec.protocol === 'responses') {
    const mem = memoFor(base, model.internal_name);
    const res = await postWithRecovery({
      url: endpoint(base, '/responses'), headers: authHeaders(key), mem, fix: fixResponsesBody,
      send: (url, init) => post(url, init, signal),
      body: buildResponsesBody(model, spec, { messages, kwargs: oneShotKwargPayload(model), mem, stream: false, maxTokens })
    });
    const json = await res.json().catch(() => ({}));
    return { text: responsesText(json), usage: json.usage ? responsesUsage(json.usage) : null };
  }
  const wire = normalizeMessages(spec.protocol, messages);
  const fill = prefillWire(spec, messages, wire);
  const res = await postWithRecovery({
    url: endpoint(base, '/chat/completions'), headers: authHeaders(key), mem: memoFor(base, model.internal_name),
    send: (url, init) => post(url, init, signal),
    body: { model: model.internal_name, stream: false, messages: wire, ...fill, ...oneShotKwargPayload(model), ...(maxTokens > 0 ? { max_tokens: maxTokens } : {}) }
  });
  const json = await res.json().catch(() => ({}));
  return { text: chunkText(json.choices?.[0]?.message?.content, 'text').trim(), usage: json.usage ? { ...usageOf(json.usage.prompt_tokens, json.usage.completion_tokens), cacheRead: json.usage.prompt_tokens_details?.cached_tokens || 0, cacheWrite: 0 } : null };
}

export async function oneShotFull(model, messages, { signal = null, maxTokens = 0 } = {}) {
  const { spec, base } = modelProvider(model);
  const sized = maxTokens > 0 ? { ...model, max_tokens: maxTokens } : model;
  try {
    return await inLine(queueKey(model, spec, base), signal, () => oneShotDirect(sized, messages, signal, maxTokens));
  } catch (e) {
    const error = String(e?.message || e);
    if (!signal?.aborted) console.warn('[oneshot]', model.internal_name || model.id || 'model', '-', error);
    return { text: '', usage: null, error };
  }
}

export async function oneShot(model, messages) {
  return (await oneShotFull(model, messages)).text;
}