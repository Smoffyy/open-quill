import * as sandbox from '../../sandbox.js';
import { canonicalTool } from '../../tools/aliases.js';
import { readRecords } from '../context/records.js';

const WRITES = new Set(['create_file', 'str_replace', 'insert_lines']);
const NOT_REVERSIBLE = new Set(['delete_file', 'move_file', 'copy_file', 'extract_zip', 'bundle_zip', 'clear_sandbox']);

export function turnChanges(content) {
  const files = new Map();
  for (const { call, result } of readRecords(content)) {
    if (!call || !result?.ok) continue;
    const tool = canonicalTool(call.tool);
    if (NOT_REVERSIBLE.has(tool)) return { files: [], reversible: false };
    if (!WRITES.has(tool) || result.unchanged || !result.v) continue;
    const path = result.path || call.path;
    const seen = files.get(path);
    if (seen) seen.after = result.v;
    else files.set(path, { path, created: !!result.created, before: result.created ? 0 : result.v - 1, after: result.v });
  }
  const list = [...files.values()];
  return { files: list, reversible: list.length > 0 && list.every(f => f.created || f.before > 0) };
}

export function undoChanges(ws, files) {
  const present = new Set(sandbox.list(ws, { all: true }).map(f => f.path));
  const plan = [];
  for (const f of files) {
    if (f.created && !present.has(f.path)) continue;
    if (sandbox.versionOf(ws, f.path) !== f.after) return 'changed';
    const text = f.created ? null : sandbox.readVersion(ws, f.path, f.before);
    if (!f.created && text == null) return 'missing';
    plan.push({ ...f, text });
  }
  for (const f of plan) {
    if (f.created) sandbox.deleteFile(ws, f.path);
    else sandbox.createFile(ws, f.path, f.text);
  }
  return 'undone';
}