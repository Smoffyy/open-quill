import { getSetting } from '../db.js';
import dns from 'dns';
import net from 'net';
import { unguardedFetch, webSearchEgressAllowed, isPrivateAddress } from '../lib/net/egress.js';
import { safeUrl } from '../lib/shared/safeurl.js';
import { hostAddress } from '../lib/core/localhost.js';
import { toolFailure } from '../lib/core/failures.js';

export function webSearchConfig() {
  let domains = [];
  try { const d = JSON.parse(getSetting('web_search_domains', '[]')); if (Array.isArray(d)) domains = d; } catch {}
  return {
    enabled: getSetting('web_search_enabled', '0') === '1',
    engine: getSetting('web_search_engine', 'searxng'),
    url: hostAddress(getSetting('searxng_url', '')).trim().replace(/\/$/, ''),
    count: Math.max(1, Math.min(20, parseInt(getSetting('web_search_count', '5')) || 5)),
    domains
  };
}

export function webSearchAvailable() {
  const c = webSearchConfig();
  return c.enabled && !!c.url;
}

function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } }

function htmlToText(html) {
  let s = String(html || '');
  s = s.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ');
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)\s*>/gi, '\n');
  s = s.replace(/<[^>]+>/g, ' ');
  s = s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  s = s.replace(/&#(\d+);/g, (_, n) => { try { return String.fromCharCode(parseInt(n)); } catch { return ' '; } });
  s = s.replace(/[ \t\f\v]+/g, ' ').replace(/\n{3,}/g, '\n\n').replace(/^[ \t]+/gm, '').trim();
  return s;
}

function fetchTimeout(url, opts = {}, ms = 12000, signal = null) {
  const timeout = AbortSignal.timeout(ms);
  const call = webSearchEgressAllowed() ? unguardedFetch : fetch;
  return call(url, { ...opts, signal: signal ? AbortSignal.any([timeout, signal]) : timeout });
}

const MAX_PAGE_CHARS = 100000;
const MAX_PAGE_BYTES = 3 * 1024 * 1024;
const MAX_REDIRECTS = 5;

export async function isPublicUrl(url) {
  let p;
  try { p = new URL(url); } catch { return false; }
  if (p.protocol !== 'http:' && p.protocol !== 'https:') return false;
  const host = p.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) return !isPrivateAddress(host);
  try {
    const addrs = await dns.promises.lookup(host, { all: true });
    return addrs.length > 0 && !addrs.some(a => isPrivateAddress(a.address));
  } catch { return false; }
}

async function fetchPublic(url, opts, ms, signal) {
  let target = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!(await isPublicUrl(target))) return null;
    const r = await fetchTimeout(target, { ...opts, redirect: 'manual' }, ms, signal);
    const next = r.status >= 300 && r.status < 400 ? r.headers.get('location') : null;
    if (!next) return r;
    try { target = new URL(next, target).href; } catch { return null; }
  }
  return null;
}

async function readCapped(res, max) {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks = [];
  let n = 0;
  while (n < max) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    n += value.length;
  }
  try { await reader.cancel(); } catch {}
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, max));
}

async function ingestPage(url, signal) {
  try {
    const r = await fetchPublic(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; OpenQuillBot/1.0)', 'Accept': 'text/html,application/xhtml+xml' } }, 15000, signal);
    if (!r) return { text: '', chars: 0, truncated: false };
    const ct = r.headers.get('content-type') || '';
    if (!r.ok || !/text\/html|text\/plain|application\/xhtml/.test(ct)) { try { await r.body?.cancel(); } catch {} return { text: '', chars: 0, truncated: false }; }
    const html = await readCapped(r, MAX_PAGE_BYTES);
    const full = ct.includes('html') ? htmlToText(html) : html.trim();
    const truncated = full.length > MAX_PAGE_CHARS;
    return { text: truncated ? full.slice(0, MAX_PAGE_CHARS) : full, chars: full.length, truncated };
  } catch { return { text: '', chars: 0, truncated: false }; }
}

export async function runWebSearch(call, signal = null, user = null) {
  const cfg = webSearchConfig();
  if (!cfg.enabled) return { ok: false, error: 'Web search is disabled.' };
  if (!cfg.url) return { ok: false, error: 'No search engine URL configured.' };
  const query = String(call.query || '').trim();
  if (!query) return { ok: false, error: 'Empty query.' };
  const want = Math.max(1, Math.min(cfg.count, parseInt(call.count) || cfg.count));
  try {
    const sUrl = `${cfg.url}/search?q=${encodeURIComponent(query)}&format=json`;
    const r = await fetchTimeout(sUrl, { headers: { 'Accept': 'application/json', 'User-Agent': 'OpenQuillBot/1.0' } }, 12000, signal);
    if (!r.ok) return { ok: false, error: `Search engine returned ${r.status}.` };
    const data = await r.json().catch(() => ({}));
    let hits = Array.isArray(data.results) ? data.results : [];
    if (cfg.domains.length) hits = hits.filter(h => { const host = hostOf(h.url); return cfg.domains.some(d => host === d || host.endsWith('.' + d)); });
    hits = hits.slice(0, want);
    const results = await Promise.all(hits.map(async (h) => {
      const page = await ingestPage(h.url, signal);
      return { title: h.title || h.url, url: h.url, snippet: (h.content || '').slice(0, 400), content: page.text, chars: page.chars, truncated: page.truncated };
    }));
    return { ok: true, query, count: results.length, results };
  } catch (e) {
    console.warn('[web search]', e);
    return { ok: false, error: toolFailure(new Error('Search failed: ' + String(e.message || e).slice(0, 200)), user, 'Web search is not available right now.') };
  }
}

export function webSearchResultPayload(call, r) {
  if (!r || !r.ok) return { ok: false, error: r?.error || 'Search failed' };
  return { ok: true, count: r.count, results: (r.results || []).map(x => ({ title: x.title, url: safeUrl(x.url), chars: x.chars || 0 })) };
}

export function formatWebSearchResult(call, r) {
  if (!r || !r.ok) return `web_search "${call.query}" → ERROR: ${r?.error || 'failed'}`;
  if (!r.results.length) return `web_search "${call.query}" → no results found.`;
  const blocks = r.results.map((x, i) => `[${i + 1}] ${x.title}\nURL: ${x.url}\nPage text (${x.chars} chars${x.truncated ? ', truncated' : ', full page'}):\n${x.content || x.snippet || '(no extractable content)'}`);
  return `web_search "${call.query}" → ${r.count} result(s):\n\n${blocks.join('\n\n---\n\n')}`;
}