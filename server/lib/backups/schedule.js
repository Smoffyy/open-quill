import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { getSetting } from '../../db.js';
import { SERVER_ROOT } from '../core/dataroot.js';
import { INSTALL } from '../core/appversion.js';
import { listBackups, BACKUP_ROOT, DEFAULT_KEEP } from './backups.js';

const SCRIPT = path.join(SERVER_ROOT, 'scripts', 'backup.js');
const HOUR_MS = 60 * 60 * 1000;
const CHECK_MS = 15 * 60 * 1000;
const FIRST_CHECK_MS = 60 * 1000;
const NIGHT = { from: 1, to: 5 };
const MAX_KEEP = 60;

let running = null;
let failure = null;

export const dailyOn = () => getSetting('backup_daily', '1') === '1';
export const cleanKeep = (value) => Math.min(MAX_KEEP, Math.max(1, Math.floor(Number(value)) || DEFAULT_KEEP));
export const keepDaily = () => cleanKeep(getSetting('backup_keep', DEFAULT_KEEP));

export function isDue(last, at = new Date()) {
  if (!last) return true;
  const age = at.getTime() - last;
  const night = at.getHours() >= NIGHT.from && at.getHours() < NIGHT.to;
  return age >= 36 * HOUR_MS || (night && age >= 20 * HOUR_MS);
}

export function runBackup(kind) {
  if (running) return running;
  running = new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT, '--json', '--kind', kind, ...(kind === 'daily' ? ['--keep', String(keepDaily())] : [])], { cwd: SERVER_ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    try { os.setPriority(child.pid, os.constants.priority.PRIORITY_LOW); } catch {}
    const stop = () => child.kill();
    process.once('exit', stop);
    let out = '';
    let err = '';
    child.stdout.on('data', (b) => { out += b; });
    child.stderr.on('data', (b) => { err += b; });
    const done = (error) => {
      process.off('exit', stop);
      failure = error ? { at: Date.now(), error: error.trim().slice(-500) } : null;
      if (error) console.error('[backup]', kind, 'backup failed:', failure.error);
      resolve(error ? { error: failure.error } : { backup: JSON.parse(out.trim().split('\n').at(-1)) });
    };
    child.on('error', (e) => done(e.message));
    child.on('close', (code) => done(code === 0 ? '' : err || `The backup stopped with code ${code}.`));
  }).finally(() => { running = null; });
  return running;
}

function checkDaily() {
  if (!dailyOn() || running || (failure && Date.now() - failure.at < HOUR_MS)) return;
  if (isDue(listBackups().find(b => b.kind !== 'update')?.at)) runBackup('daily');
}

export function startBackups() {
  setTimeout(checkDaily, FIRST_CHECK_MS).unref();
  setInterval(checkDaily, CHECK_MS).unref();
}

export function backupStatus() {
  const backups = listBackups();
  return { daily: dailyOn(), keep: keepDaily(), running: !!running, error: failure?.error || '', last: backups.find(b => b.kind !== 'update')?.at || 0 };
}

export function backupOverview() {
  return {
    ...backupStatus(), folder: BACKUP_ROOT, backups: listBackups(),
    restore: INSTALL === 'Docker' ? 'docker compose run --rm app node server/scripts/backup.js --restore' : 'npm run backup:restore --'
  };
}