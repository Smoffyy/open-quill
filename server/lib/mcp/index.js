import * as store from './store.js';
import { disconnect, shutdownTransports, onListChanged } from './transport.js';
import { refreshTools } from './tools.js';

export { USER_SERVER_LIMIT, slugify, list, getEnabled, scopeFor, TOOL_MODES, defaultMode, toolMode, setToolModes, byId, changesCommand, create, publicServer, publicTools } from './store.js';
export { failureText, parseEnv, splitArgs, resolveCommand, shellQuote, parseSse, pickResponse, guessUrls } from './transport.js';
export {
  refreshTools, MCP_NAME_MAX, mcpToolName, resourceToolName, toolSchemas, isMcpTool, toolInfo, toolsText, imagesOf,
  callArguments, execTool, tryTool, listPrompts, getPrompt, formatResult, resultPayload, imageMessage
} from './tools.js';

const HEALTH_MS = 60000;
const BACKOFF_MAX = 30 * 60000;
const retries = new Map();

onListChanged((id, userId) => { refreshTools(id, userId).catch(() => {}); });

export function update(id, body, userId = null) {
  const r = store.update(id, body, userId);
  if (r.server) disconnect(id);
  return r;
}

export function remove(id, userId = null) {
  const r = store.remove(id, userId);
  if (r.ok) disconnect(id);
  return r;
}

export function retryDelay(failures) {
  return Math.min(BACKOFF_MAX, HEALTH_MS * 2 ** Math.max(0, failures - 1));
}

export async function checkHealth(at = Date.now()) {
  for (const server of store.list().filter(s => s.enabled && s.status === 'error')) {
    const r = retries.get(server.id) || { failures: 0, next: 0 };
    if (at < r.next) continue;
    const refreshed = await refreshTools(server.id).catch(() => ({ error: true }));
    if (refreshed.error) {
      const failures = r.failures + 1;
      retries.set(server.id, { failures, next: at + retryDelay(failures) });
    } else retries.delete(server.id);
  }
}

export function startHealthChecks(intervalMs = HEALTH_MS) {
  const timer = setInterval(() => { checkHealth().catch(() => {}); }, intervalMs);
  timer.unref();
  return timer;
}

export function shutdown() {
  shutdownTransports();
}