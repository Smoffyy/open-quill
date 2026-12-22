import { extractPartial } from './partial.js';
import { resolveToolName } from './aliases.js';
import { artifactName } from '../lib/files/artifactname.js';

const PREVIEW_TOOLS = new Set(['create_file', 'str_replace']);

export function livePreview(name, argsText) {
  const raw = String(name || '').trim();
  if (!raw) return null;
  const tool = resolveToolName(raw, false) || raw;
  const p = extractPartial(String(argsText || ''));
  const get = (k) => (p[k] ? p[k].value : undefined);
  const partial = (v) => (v ? { partialPath: String(v).slice(0, 300) } : {});
  if (tool === 'artifact' || tool === 'artifact_edit') {
    const name = get('name');
    if (!p.name || !p.name.closed || !name) return { tool, ...partial(name) };
    const clean = artifactName(name);
    const shown = clean.ok ? clean.name : String(name);
    if (tool === 'artifact') return { tool, path: shown, content: String(get('content') ?? ''), oldStr: null };
    return { tool, path: shown, content: String(get('new_str') ?? ''), oldStr: p.old_str && p.old_str.closed ? String(get('old_str')) : null };
  }
  if (!PREVIEW_TOOLS.has(tool)) {
    const live = { tool };
    const path = get('path');
    if (p.path && p.path.closed && path) live.path = String(path).slice(0, 300);
    else Object.assign(live, partial(path));
    const query = get('query'); if (p.query && p.query.closed && query) live.query = String(query).slice(0, 300);
    const cmd = get('cmd'); if (cmd != null) live.cmd = String(cmd).slice(0, 300);
    const about = get('description'); if (tool === 'bash' && p.description && p.description.closed && about) live.description = String(about).slice(0, 120);
    const nm = get('name'); if (p.name && p.name.closed && nm) live.name = String(nm).slice(0, 120);
    return live;
  }
  const path = get('path');
  if (!p.path || !p.path.closed || !path) {
    const body = get('content') ?? get('new_str');
    const live = { tool, ...partial(path) };
    if (body != null) {
      const text = String(body);
      live.bytes = text.length;
      live.lines = text ? text.split('\n').length : 0;
    }
    return live;
  }
  if (tool === 'create_file') return { tool, path: String(path), content: String(get('content') ?? ''), oldStr: null };
  return { tool, path: String(path), content: String(get('new_str') ?? ''), oldStr: p.old_str && p.old_str.closed ? String(get('old_str')) : null };
}