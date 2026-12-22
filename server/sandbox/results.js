import { canonicalTool, BASH_TOOLS } from '../tools/aliases.js';

export function resultPayload(rawCall, r) {
  const call = { ...rawCall, tool: canonicalTool(rawCall.tool) };
  const o = { ok: !!r.ok };
  if (r.error) o.error = r.error;
  if (r.v != null) o.v = r.v;
  if (r.adds != null) o.adds = r.adds;
  if (r.dels != null) o.dels = r.dels;
  if (r.bytes != null) o.bytes = r.bytes;
  if (r.created) o.created = true;
  if (r.unchanged) o.unchanged = true;
  if (r.lines != null) o.lines = r.lines;
  if (r.count != null) o.count = r.count;
  if (r.replaced != null) o.replaced = r.replaced;
  if (r.cleared != null) o.cleared = r.cleared;
  if (r.hidden != null) o.hidden = r.hidden;
  if (r.deps != null) o.deps = r.deps;
  if (r.note) o.note = r.note;
  if (r.path != null) o.path = r.path;
  if (r.from != null) o.from = r.from;
  if (r.cwd != null) o.cwd = r.cwd || '.';
  if (BASH_TOOLS.has(call.tool)) { o.output = (r.output || '').slice(0, 8000); o.exit = r.exit ?? null; }
  if ((call.tool === 'list_files' || call.tool === 'ls' || call.tool === 'tree') && Array.isArray(r.files)) o.files = r.files.slice(0, 100).map(f => ({ path: f.path, size: f.size }));
  if ((call.tool === 'find' || call.tool === 'glob') && Array.isArray(r.matches)) o.matches = r.matches.slice(0, 60);
  if (call.tool === 'extract_zip' && Array.isArray(r.files)) o.files = r.files.slice(0, 60);
  if ((call.tool === 'search' || call.tool === 'grep') && Array.isArray(r.matches)) o.matches = r.matches.slice(0, 40);
  return o;
}

export function formatToolResult(rawCall, r) {
  const call = { ...rawCall, tool: canonicalTool(rawCall.tool) };
  const head = `${call.tool}${call.path ? ' ' + call.path : ''}`;
  if (!r.ok) {
    const where = BASH_TOOLS.has(call.tool) && r.cwd != null
      ? `\n(the shell is in "${r.cwd || '.'}", so paths in the command are resolved from there, not from the workspace root)`
      : '';
    return `${head} → ERROR: ${r.error}` + (r.output ? `\n${r.output}` : '') + where;
  }
  switch (call.tool) {
    case 'bash': case 'run': case 'shell': {
      const body = r.output || '(no output)';
      const err = (r.stderr && !body.includes(r.stderr)) ? `\n--- stderr ---\n${r.stderr}` : '';
      return `$ ${call.cmd ?? call.command ?? ''}\n${body}${err}\n(exit ${r.exit ?? 0}${r.cwd != null ? `, cwd: ${r.cwd || '.'}` : ''})` + (r.note ? `\nNOTE: ${r.note}` : '');
    }
    case 'create_file': case 'write_file': return (r.unchanged ? `${head} → unchanged (already v${r.v}, identical content, no write needed)` : `${head} → created (v${r.v}, ${r.bytes} bytes, +${r.adds ?? 0}/-${r.dels ?? 0})`) + (r.note ? `\nNOTE: ${r.note}` : '');
    case 'str_replace': case 'edit_file': return `${head} → edited (now v${r.v}, +${r.adds ?? 0}/-${r.dels ?? 0}${r.replaced > 1 ? `, ${r.replaced} occurrences` : ''})` + (r.note ? `\nNOTE: ${r.note}` : '');
    case 'insert_lines': return `${head} → inserted ${r.adds} line(s) (now v${r.v})`;
    case 'view': case 'read_file': case 'cat': return `${head} →\n${r.content}`;
    case 'list_files': case 'ls': case 'tree': return `${head} →\n${r.tree || '(empty)'}` + (r.hidden ? `\n(${r.hidden} item(s) in ignored dependency/build folders hidden; pass all:true to include them)` : '');
    case 'find': case 'glob': return `find "${call.pattern ?? call.query}" → ${r.count} file(s)` + (r.matches && r.matches.length ? '\n' + r.matches.map(m => m.path).join('\n') : '');
    case 'delete_file': case 'rm': return `${head} → deleted`;
    case 'clear_sandbox': case 'delete_all': case 'reset': return `clear_sandbox → removed ${r.cleared} item(s); the directory is now empty`;
    case 'rename_file': case 'move_file': case 'mv': return `${head} → moved to ${r.path}`;
    case 'copy_file': case 'cp': return `${head} → copied to ${r.path}${r.count > 1 ? ` (${r.count} files)` : ''}`;
    case 'make_dir': case 'mkdir': return `${head} → directory ready`;
    case 'search': case 'grep': return `search "${call.query ?? call.pattern}" → ${r.count} match(es)` + (r.matches && r.matches.length ? '\n' + r.matches.map(m => `${m.path}:${m.line}: ${m.text}`).join('\n') : '');
    case 'extract_zip': case 'unzip': return `extract_zip ${call.path} → ${r.count} file(s)` + (r.note ? ` (${r.note})` : '') + (r.files && r.files.length ? ':\n' + r.files.join('\n') : '');
    case 'bundle_zip': case 'zip': return `bundle_zip ${r.path} → created (${r.count} files)`;
    default: return `${head} → ok`;
  }
}