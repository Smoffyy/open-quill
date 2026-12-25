import { db } from '../../db.js';
import { toolFailure } from '../core/failures.js';
import { RAW_ARGS } from '../../tools/args.js';
import { byId, getEnabled, toolMode, patchServer, isMember } from './store.js';
import { rpc, disconnect, failureText, guessUrls, capabilitiesOf, CALL_TIMEOUT } from './transport.js';

const RESULT_CAP = 60000;
const IMAGE_CAP = 4;
const IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_MIME = /^image\/(png|jpeg|gif|webp)$/i;
const TOOL_CAP = 100;
const LIST_CAP = 50;
const RESOURCE_SUFFIX = '__resource';
const PAGE_CAP = 10;

async function discover(server, userId, err) {
  for (const url of guessUrls(server.url)) {
    const probe = { ...server, url, http_mode: '' };
    try {
      await refreshWith(probe, userId);
      disconnect(server.id);
      patchServer(server.id, { url, http_mode: '' }, userId);
      return true;
    } catch {
      disconnect(server.id);
    }
  }
  throw err;
}

async function refreshWith(server, userId) {
  const all = [];
  let cursor;
  for (let page = 0; page < PAGE_CAP; page++) {
    const result = await rpc(server, 'tools/list', cursor ? { cursor } : {}, CALL_TIMEOUT, userId);
    if (Array.isArray(result?.tools)) all.push(...result.tools);
    cursor = typeof result?.nextCursor === 'string' && result.nextCursor ? result.nextCursor : null;
    if (!cursor || all.length >= TOOL_CAP) break;
  }
  return all;
}

async function listOptional(server, method, key, userId) {
  const all = [];
  if (!capabilitiesOf(server.id)?.[key]) return all;
  let cursor;
  try {
    for (let page = 0; page < PAGE_CAP; page++) {
      const result = await rpc(server, method, cursor ? { cursor } : {}, CALL_TIMEOUT, userId);
      if (Array.isArray(result?.[key])) all.push(...result[key]);
      cursor = typeof result?.nextCursor === 'string' && result.nextCursor ? result.nextCursor : null;
      if (!cursor || all.length >= LIST_CAP) break;
    }
  } catch {}
  return all.slice(0, LIST_CAP);
}

const text = (v, cap) => String(v ?? '').slice(0, cap);

const HINTS = ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint'];

function shapeAnnotations(a) {
  const out = {};
  if (!a || typeof a !== 'object') return out;
  if (typeof a.title === 'string' && a.title.trim()) out.title = a.title.trim().slice(0, 120);
  for (const k of HINTS) if (typeof a[k] === 'boolean') out[k] = a[k];
  return out;
}

function shapeResources(list) {
  return list.map(r => ({ uri: text(r?.uri, 500), name: text(r?.name || r?.title || r?.uri, 120), description: text(r?.description, 300), mimeType: text(r?.mimeType, 80) })).filter(r => r.uri);
}

function shapePrompts(list) {
  return list.map(p => ({
    name: text(p?.name, 120), title: text(p?.title || p?.name, 120), description: text(p?.description, 400),
    arguments: (Array.isArray(p?.arguments) ? p.arguments : []).slice(0, 10).map(a => ({ name: text(a?.name, 60), description: text(a?.description, 200), required: !!a?.required })).filter(a => a.name)
  })).filter(p => p.name);
}

export async function refreshTools(id, userId = null) {
  const server = byId(id, userId);
  if (!server) return { error: 'Server not found.' };
  try {
    let all;
    try { all = await refreshWith(server, userId); }
    catch (e) {
      if (server.transport !== 'http' || e?.status !== 404 || !guessUrls(server.url).length) throw e;
      await discover(server, userId, e);
      all = await refreshWith(byId(id, userId), userId);
    }
    const tools = all.slice(0, TOOL_CAP).map(t => ({
      name: String(t?.name || '').slice(0, 80),
      description: String(t?.description || t?.annotations?.title || '').slice(0, 800),
      inputSchema: t?.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : { type: 'object', properties: {} },
      annotations: shapeAnnotations(t?.annotations)
    })).filter(t => t.name);
    const live = byId(id, userId);
    const resources = shapeResources(await listOptional(live, 'resources/list', 'resources', userId));
    const prompts = shapePrompts(await listOptional(live, 'prompts/list', 'prompts', userId));
    patchServer(id, { tools, resources, prompts, status: 'connected', error: '', refreshed_at: Date.now() }, userId);
    return { server: byId(id, userId) };
  } catch (e) {
    patchServer(id, { status: 'error', error: failureText(e).slice(0, 400) }, userId);
    return { server: byId(id, userId), error: failureText(e) };
  }
}

const SCHEMA_KEEP = ['$defs', 'definitions', 'additionalProperties', 'description'];

function sanitizeSchema(schema) {
  const s = schema && typeof schema === 'object' ? schema : {};
  const out = {
    type: 'object',
    properties: s.properties && typeof s.properties === 'object' && !Array.isArray(s.properties) ? s.properties : {},
    required: Array.isArray(s.required) ? s.required.filter(r => typeof r === 'string') : []
  };
  for (const k of SCHEMA_KEEP) if (s[k] !== undefined) out[k] = s[k];
  return out;
}


export const MCP_NAME_MAX = 64;

function digest(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36).slice(0, 4).padStart(4, '0');
}

export function mcpToolName(slug, toolName) {
  const raw = String(toolName || '');
  const safe = raw.replace(/[^A-Za-z0-9_-]/g, '_');
  const full = `mcp_${slug}_${safe}`;
  if (safe === raw && full.length <= MCP_NAME_MAX) return full;
  return full.slice(0, MCP_NAME_MAX - 5) + '_' + digest(`mcp_${slug}_${raw}`);
}

export function resourceToolName(slug) {
  return `mcp_${slug}${RESOURCE_SUFFIX}`;
}

function resourceSchema(server) {
  const list = (server.resources || []).map(r => `- ${r.name} (${r.uri})${r.description ? ': ' + r.description : ''}`).join('\n');
  return {
    type: 'function',
    function: {
      name: resourceToolName(server.slug),
      description: `[MCP: ${server.name}] Read one of this server's resources by its URI. Available resources:\n${list}`.slice(0, 2000),
      parameters: { type: 'object', properties: { uri: { type: 'string', description: 'The URI of the resource to read.' } }, required: ['uri'] }
    }
  };
}

export function toolSchemas(userId = null, scope = {}) {
  const out = [];
  for (const server of getEnabled(userId, scope)) {
    if ((server.resources || []).length) out.push(resourceSchema(server));
    for (const t of (server.tools || [])) {
      if (toolMode(server, t) === 'off') continue;
      out.push({
        type: 'function',
        function: {
          name: mcpToolName(server.slug, t.name),
          description: `[MCP: ${server.name}] ${t.description || ''}`.slice(0, 1000),
          parameters: sanitizeSchema(t.inputSchema)
        }
      });
    }
  }
  return out;
}

export function isMcpTool(name, userId = null, scope = {}) { return typeof name === 'string' && name.startsWith('mcp_') && !!resolveTool(name, userId, scope); }

export function toolInfo(name, userId = null, scope = {}) {
  const r = resolveTool(name, userId, scope);
  if (!r) return null;
  return { server: r.server, tool: r.tool || null, mode: r.resource ? 'on' : toolMode(r.server, r.tool) };
}

function resolveTool(name, userId = null, scope = {}) {
  for (const server of getEnabled(userId, scope)) {
    if (name === resourceToolName(server.slug) && (server.resources || []).length) return { server, resource: true };
    const prefix = `mcp_${server.slug}_`;
    if (name.startsWith(prefix)) {
      const toolName = name.slice(prefix.length);
      const t = (server.tools || []).find(x => mcpToolName(server.slug, x.name) === name || x.name === toolName);
      if (t && toolMode(server, t) !== 'off') return { server, tool: t };
    }
  }
  return null;
}

export function toolsText(userId = null, scope = {}) {
  return getEnabled(userId, scope)
    .filter(s => (s.tools || []).some(t => toolMode(s, t) !== 'off'))
    .map(s => `- ${s.name}: ${[...(s.tools || []).filter(t => toolMode(s, t) !== 'off').map(t => mcpToolName(s.slug, t.name)), ...((s.resources || []).length ? [resourceToolName(s.slug)] : [])].join(', ')}`)
    .join('\n');
}

function contentText(c) {
  if (!c || typeof c !== 'object') return '';
  if (c.type === 'text') return String(c.text || '');
  if (c.type === 'resource') return c.resource?.text ? String(c.resource.text) : `[resource ${c.resource?.uri || ''}]`.trim();
  if (c.type === 'resource_link') return `[${c.name || 'link'}: ${c.uri || ''}]`;
  if (c.type === 'image' || c.type === 'audio') return `[${c.type} content${c.mimeType ? ', ' + c.mimeType : ''}]`;
  return c.type ? `[${c.type} content]` : '';
}

export function imagesOf(content) {
  const out = [];
  for (const c of Array.isArray(content) ? content : []) {
    const mime = c?.type === 'image' ? c.mimeType : c?.type === 'resource' && c.resource?.blob ? c.resource.mimeType : '';
    const data = c?.type === 'image' ? c.data : c?.resource?.blob;
    if (!IMAGE_MIME.test(String(mime || '')) || typeof data !== 'string' || !data || data.length > IMAGE_BYTES) continue;
    out.push({ mime: String(mime).toLowerCase(), data });
    if (out.length >= IMAGE_CAP) break;
  }
  return out;
}

export function callArguments(call) {
  if (call && call[RAW_ARGS] && typeof call[RAW_ARGS] === 'object') return { ...call[RAW_ARGS] };
  const args = { ...call };
  delete args.tool;
  return args;
}

export async function execTool(call, userId = null, scope = {}) {
  const resolved = resolveTool(call.tool, userId, scope);
  if (!resolved) return { ok: false, tool: call.tool, error: 'Unknown MCP tool.' };
  const { server, tool } = resolved;
  if (resolved.resource) return readResource(server, callArguments(call).uri, call.tool, userId);
  return callTool(server, tool, callArguments(call), call.tool, userId);
}

export async function tryTool(id, name, args, userId = null) {
  const server = byId(id, userId);
  if (!server) return { error: 'Server not found.' };
  const tool = (server.tools || []).find(t => t.name === name);
  if (!tool) return { error: 'That tool is not on this server.' };
  const given = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  return callTool(server, tool, given, mcpToolName(server.slug, name), userId);
}

const UNAVAILABLE = 'This connector is not available right now.';

function failureFor(server, e, userId) {
  if (e?.rpc || !userId || isMember(server)) return failureText(e).slice(0, 500);
  return toolFailure(new Error(failureText(e).slice(0, 500)), db.users.byId(userId), UNAVAILABLE);
}

const timeoutOf = (server) => (Number(server.timeout_s) > 0 ? Number(server.timeout_s) * 1000 : CALL_TIMEOUT);

async function callTool(server, tool, args, label, userId) {
  const call = { tool: label };
  const started = Date.now();
  try {
    const result = await rpc(server, 'tools/call', { name: tool.name, arguments: args }, timeoutOf(server), userId);
    let text = '';
    if (Array.isArray(result?.content)) text = result.content.map(contentText).filter(Boolean).join('\n');
    if (!text && result?.structuredContent !== undefined) text = JSON.stringify(result.structuredContent, null, 2);
    else if (!text && result != null && !Array.isArray(result?.content)) text = JSON.stringify(result);
    if (text.length > RESULT_CAP) text = text.slice(0, RESULT_CAP) + '\n... [truncated]';
    const ms = Date.now() - started;
    if (server.status === 'error') patchServer(server.id, { status: 'connected', error: '' }, isMember(server) ? userId : null);
    if (result?.isError) return { ok: false, tool: call.tool, server: server.name, ms, error: text || 'The MCP tool reported an error.' };
    const images = imagesOf(result?.content);
    return { ok: true, tool: call.tool, server: server.name, ms, content: text || '(empty result)', ...(images.length ? { images } : {}) };
  } catch (e) {
    const error = failureText(e).slice(0, 500);
    if (!e?.rpc && !/timed out/.test(error)) patchServer(server.id, { status: 'error', error: error.slice(0, 400) }, isMember(server) ? userId : null);
    return { ok: false, tool: call.tool, server: server.name, ms: Date.now() - started, error: failureFor(server, e, userId) };
  }
}

async function readResource(server, uri, toolName, userId) {
  if (typeof uri !== 'string' || !uri) return { ok: false, tool: toolName, server: server.name, error: 'A resource uri is required.' };
  try {
    const result = await rpc(server, 'resources/read', { uri }, CALL_TIMEOUT, userId);
    const contents = Array.isArray(result?.contents) ? result.contents : [];
    let body = contents.map(c => (typeof c?.text === 'string' ? c.text : c?.blob ? `[${c.mimeType || 'binary'} content]` : '')).filter(Boolean).join('\n');
    if (body.length > RESULT_CAP) body = body.slice(0, RESULT_CAP) + '\n... [truncated]';
    const images = imagesOf(contents.map(c => ({ type: 'resource', resource: c })));
    return { ok: true, tool: toolName, server: server.name, content: body || '(empty resource)', ...(images.length ? { images } : {}) };
  } catch (e) {
    return { ok: false, tool: toolName, server: server.name, error: failureFor(server, e, userId) };
  }
}

export function listPrompts(userId = null, scope = {}) {
  return getEnabled(userId, scope).flatMap(s => (s.prompts || []).map(p => ({ serverId: s.id, server: s.name, ...p })));
}

export async function getPrompt(serverId, name, args, userId = null, scope = {}) {
  const server = getEnabled(userId, scope).find(s => s.id === serverId);
  const prompt = server && (server.prompts || []).find(p => p.name === name);
  if (!prompt) return { error: 'Prompt not found.' };
  const values = {};
  for (const a of prompt.arguments) {
    const v = typeof args?.[a.name] === 'string' ? args[a.name].slice(0, 4000) : '';
    if (a.required && !v.trim()) return { error: `"${a.name}" is required.` };
    if (v) values[a.name] = v;
  }
  try {
    const result = await rpc(server, 'prompts/get', { name, arguments: values }, CALL_TIMEOUT, userId);
    const parts = (Array.isArray(result?.messages) ? result.messages : []).map(m => {
      const c = m?.content;
      if (Array.isArray(c)) return c.map(contentText).filter(Boolean).join('\n');
      return contentText(c);
    }).filter(Boolean);
    return { text: parts.join('\n\n').slice(0, 40000) };
  } catch (e) {
    return { error: failureFor(server, e, userId) };
  }
}

export function formatResult(call, r) {
  if (!r.ok) return `${call.tool} → ERROR: ${r.error}`;
  return `${call.tool} →\n${r.content}`;
}

export function resultPayload(call, r) {
  const o = { ok: !!r.ok, server: r.server || '' };
  if (r.error) o.error = r.error;
  if (r.ok) o.chars = (r.content || '').length;
  if (r.images?.length) o.images = r.images.length;
  return o;
}

export function imageMessage(found, vision) {
  if (!vision || !found.length) return null;
  return {
    role: 'user',
    content: [
      { type: 'text', text: 'Images returned by the tool calls above, in order: ' + found.map(f => f.tool).join(', ') + '.' },
      ...found.map(f => ({ type: 'image_url', image_url: { url: `data:${f.mime};base64,${f.data}` } }))
    ]
  };
}