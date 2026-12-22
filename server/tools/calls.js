import { canonicalTool, BASH_TOOLS } from './aliases.js';

const SAVED_TEXT_MAX = 6000;
const SAVED_TEXT = { __proto__: null, create_file: ['content'], insert_lines: ['content'], str_replace: ['old_str', 'new_str'] };

function saveText(o, call) {
  for (const key of SAVED_TEXT[o.tool] || []) {
    if (typeof call[key] !== 'string') continue;
    o[key] = call[key].slice(0, SAVED_TEXT_MAX);
    if (call[key].length > SAVED_TEXT_MAX) o.clipped = true;
  }
}

export function cleanCall(call) {
  const o = { tool: canonicalTool(call.tool) };
  if (call.path != null) o.path = call.path;
  saveText(o, call);
  if (BASH_TOOLS.has(o.tool)) { o.cmd = call.cmd ?? call.command ?? ''; if (call.workdir ?? call.cwd) o.workdir = call.workdir ?? call.cwd; if (call.description) o.description = String(call.description).replace(/\s+/g, ' ').trim().slice(0, 120); }
  if (call.new_path != null || call.to != null) o.new_path = call.new_path ?? call.to;
  if (call.query != null) o.query = call.query;
  if (call.pattern != null) o.pattern = call.pattern;
  if (call.name != null) o.name = call.name;
  if (call.dest != null) o.dest = call.dest;
  if (call.start != null) o.start = call.start;
  if (call.end != null) o.end = call.end;
  if (call.replace_all === true || call.replace_all === 'true') o.replace_all = true;
  if (call.regex === true || call.regex === 'true') o.regex = true;
  if (call.all === true || call.all === 'true') o.all = true;
  if (o.tool === 'memory') {
    if (call.action != null) o.action = String(call.action).toLowerCase();
    if (call.id != null) o.id = String(call.id).slice(0, 32);
    if (call.text != null) o.text = String(call.text).slice(0, 500);
  }
  if (o.tool === 'calculator' && call.expression != null) o.expression = String(call.expression).slice(0, 500);
  if (o.tool === 'project_notes') {
    if (call.action != null) o.action = String(call.action).toLowerCase();
    if (call.text != null) o.text = String(call.text).slice(0, 500);
  }
  if (o.tool === 'project_chats' && call.chat_id != null) o.chat_id = String(call.chat_id).slice(0, 64);
  if (o.tool === 'ask_user') {
    if (call.question != null) o.question = String(call.question).slice(0, 500);
    if (Array.isArray(call.options)) o.options = call.options.slice(0, 6).map(x => String(x ?? '').slice(0, 120));
    if (call.multiple === true || call.multiple === 'true') o.multiple = true;
  }
  if (o.tool === 'consult_model') {
    if (call.model != null) o.model = String(call.model).slice(0, 120);
    if (call.question != null) o.question = String(call.question).slice(0, 4000);
    if (call.include_images === true || call.include_images === 'true') o.include_images = true;
  }
  return o;
}

const BODY_TOOLS = new Set(['create_file', 'write_file', 'str_replace', 'edit_file', 'insert_lines']);

export function cutOffError(tool, cut, hitOutputLimit) {
  const name = canonicalTool(tool) || tool || 'the call';
  const parts = [
    `this call was cut off before it finished sending, so it was NOT run and nothing was changed. The "${cut.key}" argument was still open after ${cut.chars} characters.`
  ];
  if (hitOutputLimit) parts.push('The reply reached its maximum output length mid-call.');
  if (BODY_TOOLS.has(canonicalTool(tool))) {
    parts.push(`Do not resend the same call: it will be cut off in the same place. Write the file in pieces instead: create_file with roughly the first half, then insert_lines to append the rest, one call each.`);
  } else {
    parts.push(`Send ${name} again with shorter arguments.`);
  }
  return parts.join(' ');
}