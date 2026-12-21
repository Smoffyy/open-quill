import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

export const SRC = fileURLToPath(new URL('../src', import.meta.url));
export const LOCALES = path.join(SRC, 'locales');

export const SOURCE_LANG = 'en';

const CALL_RE = /\bt[k]?\(\s*("((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')/g;

const unescape = (s) => s.replace(/\\'/g, "'").replace(/\\"/g, '"');

const EXTRA_KEYS = [
  'Custom',
  'Ideas', 'Write', 'Code', 'Learn', 'Life stuff',
  'Give me ideas on what I should do today.',
  'Write a one paragraph summary about how Large Language Models (LLMs) work.',
  'Write a Python function that checks whether a string is a palindrome.',
  'How far away is the sun from Earth?',
  'Give me practical advice for a life problem.',
  'Greetings, whoever you are', 'No names, no traces', 'This one stays between us', 'Off the record',
  'How can I help you?', 'Assistants can make mistakes, double-check responses.',
  'Advanced', 'Tools', 'Effort', 'Context', 'Icons', 'Sandbox', 'Grouped', 'Vision', 'Reasoning', 'Appearance',
  'Low', 'Fair', 'Medium', 'High', 'Highest', 'Slow', 'Steady', 'Fast', 'Fastest',
  'Text', 'Image', 'Audio', 'Video', 'Docs',
  'toggle', 'slider', 'dropdown', 'Top level of the request',
  'Boolean', 'Number', 'String', 'On/off toggle', 'Slider', 'Dropdown',
  'Users get an on/off switch.', 'Users get a segmented slider through every value.',
  'Users get a dropdown of every value.',
  'Thinking switch', 'An on/off switch for models such as Qwen 3.',
  'Reasoning effort', 'Low, medium and high, for models such as gpt-oss.',
  'Thinking budget slider', 'A token slider that caps thinking, as llama.cpp reads it.',
  'Thinking budget levels', 'Off, Low, Medium and High, each sending a token count.',
  'Keep earlier thinking', 'Hidden. Follows the thinking switch and sends past thinking back.',
  'Keep earlier thinking (GLM)', 'Hidden. Sends false so past thinking is kept.',
  'Custom field', 'Start empty and set everything yourself.',
  'user', 'assistant', 'system',
  'Temperature', 'Top P', 'Top K', 'Min P', 'Repetition penalty', 'Presence penalty',
  'Frequency penalty', 'Max tokens', 'Context window', 'Seed', 'System prompt',
  'Extended-mode trigger', 'Standard-mode trigger',
  'Router', 'Unavailable',
  'This task is still running from last time.', 'No model is available to run this task.',
  'This router could not pick a model.', 'This model is currently unavailable.',
  'The monthly usage budget has been reached.', 'The task could not start.',
  'The task owner is not allowed to run scheduled tasks.',
];

const TABLE_SCANS = [
  { file: 'components/dialogs/ShortcutsModal.jsx', re: /title:\s*'((?:[^'\\]|\\.)*)'/g },
  { file: 'components/dialogs/ShortcutsModal.jsx', re: /\[\s*'((?:[^'\\]|\\.)*)'\s*,\s*\[/g },
  { file: 'lib/keybinds.js', re: /\b(?:label|group):\s*'((?:[^'\\]|\\.)*)'/g },
  { file: 'lib/playground.js', re: /\b(?:label|hint):\s*'((?:[^'\\]|\\.)*)'/g },
  { file: 'lib/presets.js', re: /\blabel:\s*'((?:[^'\\]|\\.)*)'/g },
  { file: 'lib/permissionlabels.js', re: /\b(?:label|note):\s*'((?:[^'\\]|\\.)*)'/g },
  { file: 'components/chat/ToolCard.jsx', re: /\bplural\([^,]+,\s*'((?:[^'\\]|\\.)*)'/g },
  { file: 'components/chat/ToolCard.jsx', re: /\bplural\([^,]+,\s*'(?:[^'\\]|\\.)*'\s*,\s*'((?:[^'\\]|\\.)*)'/g },
];

const PLURAL_RE = /\btp\(\s*[^,]+,\s*'((?:[^'\\]|\\.)*)'\s*,\s*'((?:[^'\\]|\\.)*)'/g;

export const SERVER = fileURLToPath(new URL('../../server', import.meta.url));

const SERVER_SOURCES = [
  'routes', 'auth.js',
  ...['evals/evals', 'evals/quality', 'evals/regression', 'evals/judge', 'evals/playground', 'evals/playrun',
    'skills/userskills', 'skills/skillfile', 'skills/workspaceskills', 'tasks/tasks', 'projects/projectfiles',
    'releases/releases', 'releases/changes', 'releases/draft', 'appearance/theme', 'members/budget',
    'catalog/providers', 'catalog/listing', 'core/httperrors'].map(n => `lib/${n}.js`),
  'lib/authz', 'lib/identity', 'lib/mcp'
];

const SERVER_RES = [
  /\berror:\s*'([^'$\\]+)'/g,
  /\breturn\s+'([A-Z][^'$\\]*[.?])'/g,
  /\bconst\s+[A-Z_]+\s*=\s*'([A-Z][^'$\\]*[.?])'/g,
  /\bnew\s+(?:Error|MemberTargetError)\('([A-Z][^'$\\]*[.?])'/g
];

function scanFile(p, keys) {
  const src = fs.readFileSync(p, 'utf8');
  for (const m of src.matchAll(CALL_RE)) keys.add(unescape(m[2] ?? m[3]));
  for (const m of src.matchAll(PLURAL_RE)) { keys.add(unescape(m[1])); keys.add(unescape(m[2])); }
}

function walk(dir, keys, visit) {
  for (const f of fs.readdirSync(dir).sort()) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) {
      if (f !== 'locales') walk(p, keys, visit);
    } else if (f.endsWith('.jsx') || f.endsWith('.js')) visit(p, keys);
  }
}

function scanServer(p, keys) {
  const src = fs.readFileSync(p, 'utf8');
  for (const re of SERVER_RES) {
    for (const m of src.matchAll(re)) {
      const s = m[1].trim();
      if (s && s.length <= 240 && /^[A-Z]/.test(s) && !/[(:]$/.test(s)) keys.add(s);
    }
  }
}

export function serverKeys() {
  const keys = new Set();
  for (const rel of SERVER_SOURCES) {
    const p = path.join(SERVER, rel);
    if (!fs.existsSync(p)) continue;
    if (fs.statSync(p).isDirectory()) walk(p, keys, scanServer);
    else scanServer(p, keys);
  }
  return keys;
}

export function collectKeys() {
  const keys = new Set();
  walk(SRC, keys, scanFile);
  for (const { file, re } of TABLE_SCANS) {
    const src = fs.readFileSync(path.join(SRC, file), 'utf8');
    for (const m of src.matchAll(re)) if (m[1]) keys.add(unescape(m[1]));
  }
  for (const k of serverKeys()) keys.add(k);
  for (const k of EXTRA_KEYS) keys.add(k);
  return keys;
}

export function packFiles() {
  return fs.readdirSync(LOCALES)
    .filter(f => f.endsWith('.json'))
    .sort()
    .map(f => ({ code: path.basename(f, '.json'), file: f, path: path.join(LOCALES, f) }));
}

export function readPack(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

export function writePack(p, obj) {
  fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n');
}

export function auditPack(dict, keys) {
  const missing = [...keys].filter(k => !(k in dict));
  const orphaned = Object.keys(dict).filter(k => k !== '_meta' && !keys.has(k));
  return { missing, orphaned };
}