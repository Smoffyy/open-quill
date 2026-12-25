import { db, getSetting, setSetting } from '../../db.js';
import { badgesOf } from '../shared/badges.js';
import { resolveProvider, providerSpec } from './providers.js';
import { publicKwargDefs } from './kwargs.js';
import { catalogCtx, listingFor } from './cloudmodels.js';
import { llamaContext } from './llamacpp.js';
import { anthropicModelInfo } from '../../llm/index.js';
import { can } from '../authz/effective.js';
import { modelAllowed, defaultModelFor } from '../authz/access.js';
import { LruMap } from '../core/lru.js';
import { positiveInt } from '../core/fetchjson.js';

let sunsetCheckedAt = 0;
let sunsetCheckedVersion = -1;
const SUNSET_INTERVAL_MS = 60000;

export function applySunsets() {
  if (db.models.version() === sunsetCheckedVersion && Date.now() - sunsetCheckedAt < SUNSET_INTERVAL_MS) return;
  sunsetCheckedAt = Date.now();
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  for (const m of db.models.all()) {
    if (!m.sunset_at) continue;
    const d = new Date(m.sunset_at + 'T00:00:00');
    if (isNaN(d.getTime()) || d.getTime() > today.getTime()) continue;
    const patch = m.sunset_action === 'unavailable'
      ? { unavailable: 1, unavailable_reason: m.unavailable_reason || 'This model has been retired.', sunset_at: '' }
      : { enabled: 0, sunset_at: '' };
    db.models.update(m.id, patch);
    const snap = getSetting('published_models', null);
    if (Array.isArray(snap)) {
      const i = snap.findIndex(x => x.id === m.id);
      if (i >= 0) {
        const next = snap.slice();
        next[i] = { ...next[i], ...patch };
        setSetting('published_models', next);
        invalidateModelShapes();
      }
    }
  }
  sunsetCheckedVersion = db.models.version();
}

export function shapePublic(m, ctx = badgeContext()) {
  return {
    id: m.id, displayName: m.display_name, description: m.description,
    kind: m.kind === 'router' ? 'router' : 'model',
    hasReasoning: !!m.has_reasoning, inMoreModels: !!m.in_more_models, moreModelsLabel: m.more_models_label,
    effortEnabled: !!m.effort_enabled, effortLevels: (Array.isArray(m.effort_levels) && m.effort_levels.length) ? m.effort_levels : ['low', 'medium', 'high'], effortDefault: m.effort_default || '', effortAdminOnly: !!m.effort_admin_only,
    kwargs: publicKwargDefs(m),
    reasoningCollapsible: m.reasoning_collapsible !== 0, hideThinking: !!m.hide_thinking,
    staticIcon: m.static_icon, generatingIcon: m.generating_icon, thinkingIcon: m.thinking_icon, generatingAnim: m.generating_anim || 'none', thinkingAnim: m.thinking_anim || 'none',
    iconPosition: m.icon_position || 'below', hasVision: !!m.has_vision, iconSize: m.icon_size || 0, showName: !!m.show_name,
    sandboxAuto: !!m.sandbox_auto, sandboxAllowed: m.sandbox_allowed !== 0, codeAllowed: m.code_allowed !== 0, dropdownIcon: m.dropdown_icon !== 0, showIcon: m.show_icon !== 0, isDefault: !!m.is_default, agentSteps: m.agent_steps || 0,
    webSearchAuto: !!m.web_search_auto, webSearchAllowed: m.web_search_allowed !== 0,
    numCtx: knownCtx(m), recentWindow: m.recent_window || 4,
    unavailable: !!m.unavailable, unavailableReason: m.unavailable_reason || '',
    sunsetAt: m.sunset_at || '',
    bgEnabled: !!m.bg_enabled, bgImage: m.bg_image || '',
    badges: badgesOf({ ...m, num_ctx: knownCtx(m) }, ctx),
    priced: Number(m.cost_in) > 0 || Number(m.cost_out) > 0, priceIn: m.cost_in ?? null, priceOut: m.cost_out ?? null,
    docsFeatured: !!m.docs_featured, docsIntelligence: m.docs_intelligence || 0, docsSpeed: m.docs_speed || 0,
    docsMaxOutput: m.docs_max_output || 0, docsCutoff: m.docs_cutoff || '', docsBody: m.docs_body || '', docsImage: m.docs_image || '', docsIcon: m.docs_icon || '',
    docsIn: { text: m.docs_in_text !== 0, image: !!m.docs_in_image || !!m.has_vision, audio: !!m.docs_in_audio, video: !!m.docs_in_video },
    docsOut: { text: m.docs_out_text !== 0, image: !!m.docs_out_image, audio: !!m.docs_out_audio, video: !!m.docs_out_video },
    docsHidden: !!m.docs_hidden, docsBadge: m.docs_badge || '', docsGroup: m.docs_group || '', docsSummary: m.docs_summary || '',
    docsLatency: m.docs_latency || '', docsThinking: m.docs_thinking || '', docsEffort: m.docs_effort || '',
    docsTrainCutoff: m.docs_train_cutoff || '', docsStatus: m.docs_status || '', docsReleased: m.docs_released || '', docsRetired: m.docs_retired || '',
    docsIds: Array.isArray(m.docs_ids) ? m.docs_ids : [], docsPlatforms: Array.isArray(m.docs_platforms) ? m.docs_platforms : [],
    docsPriceCacheWrite: m.docs_price_cache_write ?? null, docsPriceCacheRead: m.docs_price_cache_read ?? null, docsPriceBatch: m.docs_price_batch || '',
    docsNotes: m.docs_notes || '', docsLinks: Array.isArray(m.docs_links) ? m.docs_links : [],
    docsResources: Array.isArray(m.docs_resources) ? m.docs_resources : [], docsReference: Array.isArray(m.docs_reference) ? m.docs_reference : [],
    docsNotice: m.docs_notice || '', docsNoticeAction: m.docs_notice_action || '', docsNoticeUrl: m.docs_notice_url || '',
    docsActionLabel: m.docs_action_label || '',
    docsTotalParams: m.docs_total_params ?? null, docsActiveParams: m.docs_active_params ?? null, docsMoe: !!m.docs_moe
  };
}

const WINDOWS_KEY = 'detected_ctx';
let knownWindows = null;
let ctxVersion = 0;

function windows() {
  if (!knownWindows) knownWindows = new Map(Object.entries(getSetting(WINDOWS_KEY, null) || {}));
  return knownWindows;
}

function rememberCtx(model, ctx) {
  if (!model?.id || !(ctx > 0)) return;
  const internal = model.internal_name || '';
  const hit = windows().get(model.id);
  if (hit && hit.ctx === ctx && hit.internal === internal) return;
  windows().set(model.id, { ctx, internal });
  setSetting(WINDOWS_KEY, Object.fromEntries(windows()));
  ctxVersion++;
}

export function knownCtx(m) {
  const manual = parseInt(m.num_ctx);
  if (Number.isFinite(manual) && manual > 0) return manual;
  const hit = windows().get(m.id);
  return hit && hit.internal === (m.internal_name || '') ? hit.ctx : 0;
}

let ctxProbeChain = Promise.resolve();

export function probeCtx(model) {
  const run = ctxProbeChain.then(() => modelCtx(model)).catch(() => 0);
  ctxProbeChain = run;
  return run;
}

const shapeCache = { draft: null, published: null };

function badgeContext() {
  return { webSearch: getSetting('web_search_enabled', '0') === '1' };
}

function shapeList(rows, ctx) {
  return rows.filter(m => m.enabled).sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0)).map(m => shapePublic(m, ctx));
}

export function draftModels() {
  applySunsets();
  const version = db.models.version();
  const rows = db.models.all();
  const ctx = badgeContext();
  const hit = shapeCache.draft;
  if (hit && hit.version === version && hit.web === ctx.webSearch && hit.ctxVersion === ctxVersion) return hit.list;
  const list = shapeList(rows, ctx);
  shapeCache.draft = { version, web: ctx.webSearch, ctxVersion, list };
  return list;
}

export function publicModels() {
  applySunsets();
  const snap = getSetting('published_models', null);
  if (!Array.isArray(snap)) return draftModels();
  const ctx = badgeContext();
  const hit = shapeCache.published;
  if (hit && hit.snap === snap && hit.web === ctx.webSearch && hit.ctxVersion === ctxVersion) return hit.list;
  const list = shapeList(snap, ctx);
  shapeCache.published = { snap, web: ctx.webSearch, ctxVersion, list };
  return list;
}

export function invalidateModelShapes() {
  shapeCache.draft = null;
  shapeCache.published = null;
  snapIndex.snap = null;
  snapIndex.byId = null;
}

const snapIndex = { snap: null, byId: null };

function publishedById(snap, modelId) {
  if (snapIndex.snap !== snap) {
    snapIndex.snap = snap;
    snapIndex.byId = new Map(snap.map(m => [m.id, m]));
  }
  return snapIndex.byId.get(modelId) || null;
}

const draftView = (viewer) => (typeof viewer === 'boolean' ? viewer : can(viewer, 'admin.panel'));

export function modelRow(modelId, viewer) {
  const snap = getSetting('published_models', null);
  return draftView(viewer) || !Array.isArray(snap) ? db.models.byId(modelId) : publishedById(snap, modelId);
}

export function resolveModel(modelId, viewer) {
  applySunsets();
  const m = modelRow(modelId, viewer);
  if (!m || !m.enabled) return null;
  return typeof viewer === 'object' && viewer && !modelAllowed(viewer, m) ? null : m;
}

export function resolveModelOrDefault(modelId, viewer) {
  const m = resolveModel(modelId, viewer);
  if (m) return m;
  const snap = getSetting('published_models', null);
  const pool = (!draftView(viewer) && Array.isArray(snap)) ? snap : db.models.all();
  const live = pool.filter(x => x.enabled).sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  if (typeof viewer === 'object' && viewer) return defaultModelFor(viewer, live.filter(x => modelAllowed(viewer, x)));
  return live.find(x => x.is_default) || live[0] || null;
}

const DOCS_FIELD = /^(docs[A-Z]|priceIn$|priceOut$)/;

function withoutDocs(m) {
  return { ...Object.fromEntries(Object.entries(m).filter(([name]) => !DOCS_FIELD.test(name))), docsHidden: true };
}

export function modelsFor(user) {
  const draft = can(user, 'admin.panel');
  const snap = getSetting('published_models', null);
  const rows = draft || !Array.isArray(snap) ? db.models.all() : snap;
  const byId = new Map(rows.map(m => [m.id, m]));
  const list = (draft ? draftModels() : publicModels()).filter(m => modelAllowed(user, byId.get(m.id)));
  const pick = defaultModelFor(user, list.map(m => byId.get(m.id)));
  const everything = can(user, 'admin.models') || can(user, 'admin.interface');
  const docsOn = getSetting('model_docs_enabled', '1') === '1';
  return list.map(m => {
    const shown = everything || (docsOn && !m.docsHidden) ? m : withoutDocs(m);
    return shown.isDefault === (m.id === pick?.id) ? shown : { ...shown, isDefault: m.id === pick?.id };
  });
}

export function roleLimit(key, isAdmin, fallback) {
  const scoped = Number(getSetting(key + (isAdmin ? '_admin' : '_user')));
  if (Number.isFinite(scoped) && scoped >= 0) return scoped;
  const shared = Number(getSetting(key));
  return Number.isFinite(shared) && shared >= 0 ? shared : Number(fallback) || 0;
}

export const PROBE_TIMEOUT = 8000;

export async function timedFetch(url, opts, ms = PROBE_TIMEOUT) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ctl.signal }); }
  finally { clearTimeout(timer); }
}

export async function detectContextLength(prov, internal) {
  const { spec, base, key } = providerSpec(prov);
  const headers = { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) };
  const root = base.replace(/\/v1$/, '');
  const getJson = async (url, init) => {
    const r = await timedFetch(url, init || { headers });
    return r.ok ? r.json() : null;
  };
  try {
    if (spec.protocol === 'anthropic') return internal ? positiveInt((await anthropicModelInfo({ base, key }, internal)).context) : 0;
    if (spec.protocol === 'ollama') {
      const json = await getJson(root + '/api/ps');
      const list = Array.isArray(json?.models) ? json.models : [];
      const hit = list.find(m => m.name === internal || m.model === internal);
      return positiveInt(hit?.context_length);
    }
    if (prov?.type === 'llamacpp') {
      const propsUrls = internal
        ? [root + '/props?model=' + encodeURIComponent(internal), root + '/props']
        : [root + '/props'];
      for (const url of propsUrls) {
        try {
          const json = await getJson(url);
          const ctx = positiveInt(json?.default_generation_settings?.n_ctx)
            || positiveInt(json?.default_generation_settings?.params?.n_ctx)
            || positiveInt(json?.n_ctx);
          if (ctx) return ctx;
        } catch {}
      }
      const json = await getJson(base + '/models');
      const list = Array.isArray(json?.data) ? json.data : [];
      const hit = list.find(m => m.id === internal) || (list.length === 1 ? list[0] : null);
      return positiveInt(hit?.meta?.n_ctx) || positiveInt(hit?.n_ctx);
    }
    if (prov?.type === 'vllm') {
      const json = await getJson(base + '/models');
      const list = Array.isArray(json?.data) ? json.data : [];
      const hit = list.find(m => m.id === internal) || (list.length === 1 ? list[0] : null);
      return positiveInt(hit?.max_model_len);
    }
    const json = await getJson(root + '/api/v0/models', { headers: { 'Content-Type': 'application/json' } });
    const list = Array.isArray(json?.data) ? json.data : (Array.isArray(json) ? json : []);
    const hit = list.find(m => (m.id || m.key) === internal);
    return positiveInt(hit?.loaded_context_length);
  } catch { return 0; }
}

const CTX_CACHE_MAX = 200;
const ctxDetectCache = new LruMap(CTX_CACHE_MAX);
const CTX_CACHE_MS = 5 * 60 * 1000;
const CTX_LOADED_MS = 15 * 1000;
const CTX_AUTO_TYPES = new Set(['llamacpp', 'ollama', 'lmstudio', 'vllm', 'anthropic']);
const CTX_LOADED_TYPES = new Set(['ollama', 'lmstudio']);

export async function modelCtx(model) {
  const manual = parseInt(model.num_ctx);
  if (Number.isFinite(manual) && manual > 0) return manual;
  const llama = await llamaContext(model);
  if (llama > 0) { rememberCtx(model, llama); return llama; }
  const prov = resolveProvider(model.provider_id);
  if (!prov) return 0;
  if (!CTX_AUTO_TYPES.has(prov.type)) {
    const known = catalogCtx(prov.type, model.internal_name, listingFor(prov.id));
    rememberCtx(model, known);
    return known;
  }
  const cacheKey = prov.id + ':' + (model.internal_name || '');
  const ttl = CTX_LOADED_TYPES.has(prov.type) ? CTX_LOADED_MS : CTX_CACHE_MS;
  const hit = ctxDetectCache.get(cacheKey);
  if (hit && Date.now() - hit.at < (hit.ctx ? ttl : CTX_LOADED_MS)) return hit.ctx;
  const ctx = await detectContextLength(prov, model.internal_name || '');
  ctxDetectCache.set(cacheKey, { ctx, at: Date.now() });
  rememberCtx(model, ctx);
  return ctx;
}