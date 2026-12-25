import { b64decode } from './oqr.js';
import { transformTools } from './toolfences.js';

const FENCE = /```toolcall\n([A-Za-z0-9+/=]*)\n```/g;

const CANON = {
  __proto__: null,
  run: 'bash', shell: 'bash', write_file: 'create_file', edit_file: 'str_replace', read_file: 'view', cat: 'view',
  ls: 'list_files', tree: 'list_files', glob: 'find', grep: 'search', mv: 'move_file', rename_file: 'move_file',
  cp: 'copy_file', rm: 'delete_file', mkdir: 'make_dir', unzip: 'extract_zip', zip: 'bundle_zip',
  reset: 'clear_sandbox', delete_all: 'clear_sandbox'
};

export function canonTool(tool) {
  return CANON[tool] || tool;
}

const KIND = {
  __proto__: null,
  bash: 'command', create_file: 'create', make_dir: 'create', str_replace: 'edit', insert_lines: 'edit',
  view: 'read', list_files: 'search', find: 'search', search: 'search', delete_file: 'delete', clear_sandbox: 'delete',
  move_file: 'move', copy_file: 'move', extract_zip: 'zip', bundle_zip: 'zip', web_search: 'web', todo: 'todo', ask_user: 'ask'
};

export const KIND_ORDER = ['command', 'create', 'edit', 'read', 'search', 'delete', 'move', 'zip', 'web', 'todo', 'ask', 'tool'];

export function kindOf(tool) {
  return KIND[canonTool(tool)] || 'tool';
}

export function splitTurn(content) {
  const text = transformTools(String(content || ''));
  const parts = [];
  let last = 0;
  const pushText = (s) => { if (s.trim()) parts.push({ kind: 'text', text: s }); };
  for (const m of text.matchAll(FENCE)) {
    pushText(text.slice(last, m.index));
    last = m.index + m[0].length;
    let data = null;
    try { data = JSON.parse(b64decode(m[1])); } catch {}
    if (!data || !data.call || !data.call.tool) continue;
    const item = { call: { ...data.call, tool: canonTool(data.call.tool) }, result: data.result || null, ...(data.hidden ? { hidden: true } : {}) };
    const prev = parts[parts.length - 1];
    if (prev && prev.kind === 'tools') prev.items.push(item);
    else parts.push({ kind: 'tools', items: [item] });
  }
  pushText(text.slice(last));
  return parts;
}

export function withLive(parts, liveCalls) {
  if (!liveCalls || !liveCalls.length) return parts;
  const live = liveCalls.filter(r => r && r.call && r.call.tool)
    .map(r => ({ call: { ...r.call, tool: canonTool(r.call.tool) }, result: null, live: true }));
  if (!live.length) return parts;
  const out = parts.slice();
  const prev = out[out.length - 1];
  if (prev && prev.kind === 'tools') out[out.length - 1] = { ...prev, items: [...prev.items, ...live] };
  else out.push({ kind: 'tools', items: live });
  return out;
}

const PER_FILE = new Set(['create', 'edit', 'read']);

export function groupCounts(items) {
  const counts = {};
  const seen = new Set();
  let failed = 0;
  for (const it of items) {
    if (it.result && it.result.ok === false) failed++;
    const k = kindOf(it.call.tool);
    if (PER_FILE.has(k) && it.call.path) {
      const key = k + ':' + it.call.path;
      if (seen.has(key)) continue;
      seen.add(key);
    }
    counts[k] = (counts[k] || 0) + 1;
  }
  return { list: KIND_ORDER.filter(k => counts[k]).map(k => ({ kind: k, n: counts[k] })), failed };
}

const WRITES = new Set(['create_file', 'str_replace', 'insert_lines']);
const NOT_REVERSIBLE = new Set(['delete_file', 'move_file', 'copy_file', 'extract_zip', 'bundle_zip', 'clear_sandbox']);

function startOf(path, call, result) {
  const v = Number(result.v) || 0;
  const created = result.created ?? (call.tool === 'create_file' && v <= 1);
  return { path, adds: 0, dels: 0, created: !!created, from: created ? 0 : Math.max(0, v - 1), v: 0 };
}

export function fileChanges(parts) {
  const map = new Map();
  for (const p of parts) {
    if (p.kind !== 'tools') continue;
    for (const { call, result } of p.items) {
      if (!result || result.ok === false || !call.path) continue;
      if (WRITES.has(call.tool)) {
        const path = result.path || call.path;
        const cur = map.get(path) || startOf(path, call, result);
        cur.adds += Number(result.adds) || 0;
        cur.dels += Number(result.dels) || 0;
        if (result.v) cur.v = result.v;
        map.set(path, cur);
      } else if (call.tool === 'move_file' && call.new_path && map.has(call.path)) {
        const cur = map.get(call.path);
        map.delete(call.path);
        map.set(call.new_path, { ...cur, path: call.new_path });
      } else if (call.tool === 'delete_file') {
        map.delete(call.path);
      }
    }
  }
  return [...map.values()];
}

export function reversible(parts, changes) {
  return changes.length > 0 && changes.every(c => c.created || c.from > 0)
    && !parts.some(p => p.kind === 'tools' && p.items.some(it => it.result?.ok && NOT_REVERSIBLE.has(it.call.tool)));
}

export function sessionChanges(messages, liveContent = '') {
  const parts = [];
  for (const m of messages || []) {
    if (m.role === 'assistant' && !m.filesUndone) parts.push(...splitTurn(m.content));
  }
  if (liveContent) parts.push(...splitTurn(liveContent));
  return fileChanges(parts);
}

export function groupTotals(items) {
  return totals(items.filter(it => it.result && it.result.ok !== false).map(it => ({ adds: Number(it.result.adds) || 0, dels: Number(it.result.dels) || 0 })));
}

export function changeBar(change, most) {
  const lines = change.adds + change.dels;
  if (!lines || !most) return { add: 0, del: 0 };
  const width = Math.max(4, Math.round(64 * lines / most));
  const del = change.dels ? Math.max(2, Math.round(width * change.dels / lines)) : 0;
  return { add: change.adds ? Math.max(2, width - del) : 0, del };
}

export function fileRefMatcher(paths) {
  const known = new Set(paths);
  const byName = new Map();
  for (const p of paths) {
    const name = p.split('/').pop();
    byName.set(name, byName.has(name) ? null : p);
  }
  return (text) => {
    const ref = String(text || '').trim().replace(/^\.\//, '').replace(/:\d+(?::\d+)?$/, '');
    if (known.has(ref)) return ref;
    return byName.get(ref) || null;
  };
}

export function totals(changes) {
  let adds = 0, dels = 0;
  for (const c of changes) { adds += c.adds; dels += c.dels; }
  return { adds, dels };
}

export function stepTarget(call) {
  switch (call.tool) {
    case 'bash': return call.description || String(call.cmd || '').split('\n')[0];
    case 'view': return (call.path || call.partialPath || '') + (call.start ? ':' + call.start + (call.end ? '-' + call.end : '') : '');
    case 'move_file': case 'copy_file': return call.path && call.new_path ? call.path + ' → ' + call.new_path : call.path || call.new_path || '';
    case 'search': return call.query ? '"' + call.query + '"' : '';
    case 'find': return call.pattern || '';
    case 'web_search': return call.query ? '"' + call.query + '"' : '';
    case 'bundle_zip': return (call.name || 'bundle') + '.zip';
    case 'ask_user': return call.question || '';
    default: return call.path || call.partialPath || '';
  }
}