import { getSetting } from '../../db.js';
import { keyHint } from '../core/secrets.js';
import { LOCAL_HOST, hostAddress } from '../core/localhost.js';
import { secretFor, secretMoved } from '../core/secretorigin.js';

export const PROVIDER_TYPES = {
  __proto__: null,
  llamacpp: {
    label: 'llama.cpp server', defaultBaseUrl: `http://${LOCAL_HOST}:9931`, local: true, protocol: 'openai', keyOptional: true,
    samplers: ['temperature', 'top_p', 'top_k', 'min_p', 'repetition_penalty', 'presence_penalty', 'frequency_penalty', 'seed', 'max_tokens', 'stop',
      'dry_multiplier', 'dry_base', 'dry_allowed_length', 'dry_penalty_last_n', 'xtc_probability', 'xtc_threshold', 'mirostat', 'mirostat_tau', 'mirostat_eta'],
    remap: { repetition_penalty: 'repeat_penalty' }, timingsPerToken: true, promptProgress: true, stopMax: 8, prefill: {}, sharedSlots: true
  },
  lmstudio: {
    label: 'LM Studio', defaultBaseUrl: `http://${LOCAL_HOST}:1234/v1`, local: true, protocol: 'openai', keyOptional: true,
    samplers: ['temperature', 'top_p', 'top_k', 'min_p', 'repetition_penalty', 'presence_penalty', 'frequency_penalty', 'seed', 'max_tokens', 'stop'],
    remap: { repetition_penalty: 'repeat_penalty' }
  },
  vllm: {
    label: 'vLLM', defaultBaseUrl: `http://${LOCAL_HOST}:8000/v1`, local: true, protocol: 'openai', keyOptional: true,
    samplers: ['temperature', 'top_p', 'top_k', 'min_p', 'repetition_penalty', 'presence_penalty', 'frequency_penalty', 'seed', 'max_tokens', 'stop'],
    remap: {}, prefill: { body: { continue_final_message: true, add_generation_prompt: false } }
  },
  ollama: {
    label: 'Ollama', defaultBaseUrl: `http://${LOCAL_HOST}:11434`, local: true, protocol: 'ollama', keyOptional: true,
    samplers: ['temperature', 'top_p', 'top_k', 'min_p', 'repetition_penalty', 'seed', 'max_tokens', 'stop'],
    remap: { repetition_penalty: 'repeat_penalty', max_tokens: 'num_predict' }, prefill: {}
  },
  openai: {
    label: 'OpenAI API', defaultBaseUrl: 'https://api.openai.com/v1', protocol: 'responses', keyOptional: false,
    samplers: ['temperature', 'top_p', 'max_tokens'],
    remap: { max_tokens: 'max_output_tokens' }
  },
  anthropic: {
    label: 'Anthropic API', defaultBaseUrl: 'https://api.anthropic.com', protocol: 'anthropic', keyOptional: false,
    samplers: ['temperature', 'top_p', 'top_k', 'max_tokens', 'stop'],
    remap: { stop: 'stop_sequences' }, stopMax: 8, prefill: {}
  },
  gemini: {
    label: 'Google Gemini', defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', protocol: 'openai', keyOptional: false,
    samplers: ['temperature', 'top_p', 'presence_penalty', 'frequency_penalty', 'seed', 'max_tokens', 'stop'],
    remap: {}, keepPath: true, modelPrefix: 'models/'
  },
  openrouter: {
    label: 'OpenRouter', defaultBaseUrl: 'https://openrouter.ai/api/v1', protocol: 'openai', keyOptional: false,
    samplers: ['temperature', 'top_p', 'top_k', 'min_p', 'repetition_penalty', 'presence_penalty', 'frequency_penalty', 'seed', 'max_tokens', 'stop'],
    remap: {}, prefill: {}
  },
  moonshot: {
    label: 'Moonshot AI (Kimi)', defaultBaseUrl: 'https://api.moonshot.ai/v1', protocol: 'openai', keyOptional: false,
    samplers: ['temperature', 'top_p', 'presence_penalty', 'frequency_penalty', 'max_tokens', 'stop'],
    remap: {}, prefill: { message: { partial: true } }, replay: 'reasoning_content'
  },
  mistral: {
    label: 'Mistral', defaultBaseUrl: 'https://api.mistral.ai/v1', protocol: 'openai', keyOptional: false,
    samplers: ['temperature', 'top_p', 'presence_penalty', 'frequency_penalty', 'seed', 'max_tokens', 'stop'],
    remap: { seed: 'random_seed' }, prefill: { message: { prefix: true } }
  },
  meta: {
    label: 'Meta (Llama API)', defaultBaseUrl: 'https://api.llama.com/compat/v1', protocol: 'openai', keyOptional: false,
    samplers: ['temperature', 'top_p', 'repetition_penalty', 'frequency_penalty', 'presence_penalty', 'max_tokens', 'stop'],
    remap: {}
  },
  xai: {
    label: 'xAI (Grok)', defaultBaseUrl: 'https://api.x.ai/v1', protocol: 'openai', keyOptional: false,
    samplers: ['temperature', 'top_p', 'seed', 'max_tokens'],
    remap: {}
  },
  deepseek: {
    label: 'DeepSeek', defaultBaseUrl: 'https://api.deepseek.com/v1', protocol: 'openai', keyOptional: false,
    samplers: ['temperature', 'top_p', 'presence_penalty', 'frequency_penalty', 'max_tokens', 'stop'],
    remap: {}, stopMax: 16, replay: 'reasoning_content'
  }
};

export const DEFAULT_STOP_MAX = 4;

export function isProviderType(type) {
  return typeof type === 'string' && Object.hasOwn(PROVIDER_TYPES, type);
}

export function typesForClient() {
  const out = {};
  for (const [k, v] of Object.entries(PROVIDER_TYPES)) out[k] = { label: v.label, defaultBaseUrl: v.defaultBaseUrl, keyOptional: v.keyOptional, local: !!v.local, samplers: v.samplers, stopMax: v.stopMax || DEFAULT_STOP_MAX };
  return out;
}

export const isLocalType = (type) => !!PROVIDER_TYPES[type]?.local;

export function publicProvider(p) {
  const key = String(p?.api_key || '');
  return { id: p.id, name: p.name, type: p.type, base_url: p.base_url, has_key: !!key, key_hint: keyHint(key), key_moved: secretMoved(key, p.base_url) };
}

export function getProviders() {
  const list = getSetting('providers', null);
  if (Array.isArray(list) && list.length) return list.map(p => ({ ...p, base_url: hostAddress(p.base_url) }));
  const base = hostAddress(getSetting('api_base_url') || PROVIDER_TYPES.lmstudio.defaultBaseUrl);
  const key = getSetting('api_key') || '';
  return [{ id: 'legacy', name: 'Default', type: 'lmstudio', base_url: base, api_key: key }];
}

export function resolveProvider(providerId) {
  const list = getProviders();
  return list.find(p => p.id === providerId) || list[0];
}

export function providerSpec(provider) {
  const spec = (isProviderType(provider?.type) && PROVIDER_TYPES[provider.type]) || PROVIDER_TYPES.llamacpp;
  let base = (provider?.base_url || spec.defaultBaseUrl).replace(/\/+$/, '');
  if ((spec.protocol === 'openai' || spec.protocol === 'responses') && !spec.keepPath && !/\/v\d+$/.test(base)) base += '/v1';
  if (spec.protocol === 'anthropic') base = base.replace(/\/v1$/, '');
  return { spec, base, key: secretFor(provider?.api_key, base) };
}

export function allProvidersLocal() {
  const list = getProviders();
  return list.length > 0 && list.every(p => isLocalType(p.type));
}