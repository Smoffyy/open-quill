import fs from 'fs';
import path from 'path';
import { SANDBOX_ROOT, SESSION_ROOT, isSessionKey, dirFor, boxWorkspace } from './paths.js';
import { onStubbornFolder } from './files.js';
import { isolatedCommands, releaseInBox } from './boxes.js';

function moveSessions() {
  if (!fs.existsSync(SANDBOX_ROOT)) return;
  for (const e of fs.readdirSync(SANDBOX_ROOT, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name.startsWith('.') || !isSessionKey(e.name)) continue;
    const from = path.join(SANDBOX_ROOT, e.name);
    const to = dirFor(e.name);
    try {
      if (!fs.existsSync(to)) {
        fs.mkdirSync(to, { recursive: true, mode: 0o770 });
        fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true });
      }
      fs.rmSync(from, { recursive: true, force: true });
    } catch (err) { console.error('[sandbox] could not move', e.name, err.message); }
  }
}

function closeToOthers() {
  for (const e of fs.readdirSync(SESSION_ROOT, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const dir = path.join(SESSION_ROOT, e.name);
    if (fs.statSync(dir).mode & 0o007) fs.chmodSync(dir, 0o770);
  }
}

export function prepareWorkspaces() {
  if (SESSION_ROOT === SANDBOX_ROOT) return;
  process.umask(0o007);
  fs.mkdirSync(SESSION_ROOT, { recursive: true });
  fs.chmodSync(SESSION_ROOT, 0o711);
  moveSessions();
  closeToOthers();
  if (isolatedCommands) onStubbornFolder((key) => releaseInBox(boxWorkspace(key)));
}