import fs from 'fs';
import path from 'path';
import * as sandbox from '../../sandbox.js';
import { activePath } from '../chats/tree.js';
import { isTextLike, readUploadText } from '../files/uploads.js';

const PROJECT_MARKERS = [
  { file: 'package.json', deps: 'node_modules', how: 'npm install', what: 'Node.js' },
  { file: 'requirements.txt', deps: '.venv', how: 'pip install -r requirements.txt', what: 'Python' },
  { file: 'pyproject.toml', deps: '.venv', how: 'pip install -e .', what: 'Python' },
  { file: 'Cargo.toml', deps: 'target', how: 'cargo build', what: 'Rust' },
  { file: 'go.mod', deps: '', how: 'go build ./...', what: 'Go' },
  { file: 'pom.xml', deps: 'target', how: 'mvn package', what: 'Java' },
  { file: 'build.gradle', deps: 'build', how: 'gradle build', what: 'Java' },
  { file: 'Gemfile', deps: '', how: 'bundle install', what: 'Ruby' },
  { file: 'composer.json', deps: 'vendor', how: 'composer install', what: 'PHP' },
  { file: 'Makefile', deps: '', how: 'make', what: 'make' }
];

function workspaceStateSection(ws, files) {
  const at = (rel) => { try { return fs.existsSync(path.join(sandbox.dirFor(ws), ...rel.split('/'))); } catch { return false; } };
  const L = [];
  const roots = PROJECT_MARKERS.filter(m => files.some(f => f.path === m.file));
  for (const m of roots) {
    const installed = m.deps ? at(m.deps) : null;
    L.push(`- \`${m.file}\` at the root: this is a ${m.what} project.` + (m.deps
      ? (installed ? ` \`${m.deps}/\` exists, so its dependencies are already installed; do not reinstall them.` : ` \`${m.deps}/\` is missing, so nothing is installed yet; run \`${m.how}\` before running the code.`)
      : ` Build or run it with \`${m.how}\`.`));
  }
  if (at('.git')) L.push('- This workspace is a git repository. `git status`, `git diff` and `git log` work in `bash`; commit only when the user asks.');
  if (!L.length) return '';
  return '## What is already set up here\n' + L.join('\n');
}

export function sandboxHostText() {
  const env = sandbox.commandEnv();
  const L = [];
  L.push(`- Operating system: **${env.osName}** (${env.arch}). Shell used by \`bash\`: \`${env.shellName}\`.`);
  if (env.probed) {
    if (env.interpreters.length) {
      L.push('- Programs installed on this host. These are the ONLY ones you may invoke:');
      for (const i of env.interpreters) L.push(`  - \`${i.name}\`: ${i.label}, ${i.version}${i.run ? ` (e.g. \`${i.run}\`)` : ''}`);
    } else {
      L.push('- **No language runtimes were detected on this host.** Do not assume `node`, `python`, `npm` or a compiler exist. Do everything with the file tools, and tell the user if a task genuinely needs a runtime that is missing.');
    }
    if (env.utils.length) L.push(`- Extra utilities on PATH, safe to call: ${env.utils.map(u => '`' + u + '`').join(', ')}.`);
    if (env.missingUtils.length) L.push(`- **NOT installed on this host.** Calling any of these fails, so never try, not even to check: ${env.missingUtils.map(u => '`' + u + '`').join(', ')}.`);
    if (env.pythonCmd && env.pythonCmd !== 'python3') L.push(`- The Python command here is \`${env.pythonCmd}\`. \`python3\` does NOT exist on this host.`);
    if (!env.pythonCmd) L.push('- Python is NOT installed here. Do not write `python`, `python3` or `pip` commands.');
    if (!env.runtimes.node) L.push('- Node.js is NOT installed here. Do not write `node` or `npm` commands.');
  }
  if (env.isolated) {
    L.push(env.internet
      ? '- Commands run in an isolated box that can reach the public internet but not private networks, this server or other machines near it.'
      : '- **Commands run in an isolated box with no network access.** Package installs, downloads and `git clone` cannot work, so do not try them. Use what is installed and the standard library, and tell the user if a task needs a package that is missing.');
    L.push('- Every process ends when its command ends, background processes included. To try a server, start it, call it and stop it in one command.');
    L.push('- Programs and packages can only be installed inside the workspace. There is no root access.');
  }
  if (!env.unix) {
    L.push('- This is **cmd.exe on Windows, not a Unix shell.** `find`, `sort` and `more` exist but are the Windows commands with different syntax, not the Unix ones.');
    L.push('- Unix FLAGS fail, even on commands that do exist: `mkdir -p`, `rm -rf`, `cp -r`, `ls -la`. Plain `mkdir a\\b` already creates parent folders.');
    L.push('- **In a `bash` command, cmd.exe\'s own builtins (`mkdir`, `del`, `copy`, `move`, `ren`, `rmdir`, `dir`, `type`) do NOT accept forward slashes as path separators; they read `/` as the start of a switch.** `mkdir src/main/java` fails with "The syntax of the command is incorrect." even though forward slashes work fine in `cd`, in every real interpreter, and in this app\'s own file tools. In `bash`, write these paths with backslashes: `mkdir src\\main\\java`. This is auto-corrected for you when it can be, but do not rely on that; write backslashes for these commands the first time. This does NOT apply to the `path` argument of `create_file`, `make_dir`, `view` and the other file tools, which always take forward slashes on every OS.');
    L.push('- cmd.exe mangles quotes and newlines in long one-liners. To run real logic, write a script file with `create_file` and then run that file, instead of a `-c "..."` one-liner.');
  } else {
    L.push('- Standard Unix utilities are available, but the file tools are still preferred for file work because their results are structured, versioned, and shown to the user.');
  }
  return L.join('\n');
}

export function sandboxWorkspaceText(ws, projectName = '') {
  const out = [];
  if (projectName) out.push(`## This workspace belongs to a project\nIt is the shared workspace of the project "${String(projectName).slice(0, 80)}". Every chat in that project opens this same directory: files another conversation left are here, and anything you write stays for the next one. Documents the user attached to the project are ordinary files in it, so \`view\`, \`search\` and \`bash\` reach them like any other file.`);
  const { files, hidden } = sandbox.list(ws, { withHidden: true });
  if (!files.length && !hidden) {
    out.push('## Current workspace\nThe workspace is empty. Create what you need with `create_file`. There is nothing to read yet, so do not call `view` on files that do not exist.');
    return out.join('\n\n');
  }
  const state = workspaceStateSection(ws, files);
  if (state) out.push(state);
  const LIST_CAP = 200, INLINE_CAP = 12;
  let p = '## Current workspace files\nThis is what is on disk RIGHT NOW, after every edit made so far. It is the truth: edit these, never an older version you remember. `vN` is the version number and increases on every change.\n';
  for (const f of files.slice(0, LIST_CAP)) p += `- ${f.path} (v${f.v}, ${f.size} bytes)\n`;
  if (files.length > LIST_CAP) p += `- ... and ${files.length - LIST_CAP} more file(s). The list is truncated to protect context; use \`list_files\`, \`find\` or \`search\` to reach anything not shown here.\n`;
  if (hidden) p += `\n(${hidden} file(s) inside dependency or build folders (node_modules, .venv, target, dist, and similar) and anything matched by .gitignore are hidden from this listing to keep context clean. They still exist on disk and your commands use them normally; pass \`all: true\` to \`list_files\`/\`find\` to see them, or reference them by exact path.)\n`;
  p += '\n## Latest file contents (a sample; use `view` for anything not shown)\n';
  let budget = 40000, inlined = 0;
  for (const f of files) {
    if (inlined >= INLINE_CAP || budget <= 0) break;
    if (f.ext === 'zip' || !sandbox.isText(f.path)) continue;
    const txt = sandbox.readText(ws, f.path) || '';
    if (txt.length > 8000 || txt.length > budget) {
      p += `\n### ${f.path} (v${f.v}), ${f.size} bytes, too large to inline; use the \`view\` tool to read it.\n`;
      continue;
    }
    p += `\n### ${f.path} (v${f.v})\n\`\`\`${f.ext || ''}\n${txt}\n\`\`\`\n`;
    budget -= txt.length; inlined++;
  }
  out.push(p.trimEnd());
  return out.join('\n\n');
}

export function fmtDuration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return 'under a minute';
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'}`;
  const h = Math.floor(m / 60), rm = m % 60;
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'}${rm ? ` ${rm} min` : ''}`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? '' : 's'}${h % 24 ? ` ${h % 24} h` : ''}`;
}

export function conversationTiming(chatId) {
  const msgs = activePath(chatId).filter(m => m.role === 'user' || m.role === 'assistant');
  if (!msgs.length) return '';
  const first = msgs[0].created_at || Date.now();
  const last = msgs[msgs.length - 1].created_at || Date.now();
  const nowTs = Date.now();
  const gap = nowTs - last;
  let p = `This conversation started ${fmtDuration(nowTs - first)} ago (${new Date(first).toLocaleString()}). `;
  p += `It contains ${msgs.length} messages. The previous message was ${fmtDuration(gap)} ago (${new Date(last).toLocaleString()}). Current time: ${new Date(nowTs).toLocaleString()}.`;
  if (gap < 3 * 60 * 60 * 1000 && msgs.length >= 20) {
    p += '\nThis has been a long continuous session. If the moment is natural (a task just finished, a stopping point was reached), you may gently suggest the user take a short break, without being pushy or repeating the suggestion every message.';
  }
  return p;
}

export function pinnedFilesText(chat) {
  const pins = Array.isArray(chat?.pinned_files) ? chat.pinned_files : [];
  return pins.map(a => (isTextLike(a)
    ? `--- Pinned file: ${a.name} ---\n${readUploadText(a.url)}`
    : `[Pinned file: ${a.name} (not readable as text)]`)).join('\n\n');
}