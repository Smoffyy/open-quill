import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SERVER_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const NAME = 'oqbackuptest';
const DIR = path.join(SERVER_ROOT, 'data', 'databases', NAME);
const BACKUPS = path.join(DIR, 'backups');
const clean = () => fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });

process.env.OPEN_QUILL_DB = NAME;
delete process.env.OPEN_QUILL_BACKUP_DIR;
clean();
const { db, uid, closeDb } = await import('../db.js');
const { openDatabase, storedKey } = await import('../db/open.js');
const { LATEST_VERSION } = await import('../db/schema.js');
const { APP_VERSION } = await import('../lib/core/appversion.js');
const { isDue, cleanKeep } = await import('../lib/backups/schedule.js');

after(() => { closeDb(); clean(); });

const run = (args, env = {}) => spawnSync(process.execPath, args, { cwd: SERVER_ROOT, encoding: 'utf8', env: { ...process.env, ...env } });
const script = (...args) => run(['scripts/backup.js', ...args]);
const start = (env) => run(['--input-type=module', '-e', "const { closeDb, db } = await import('./db.js'); console.log('chats', db.chats.count()); closeDb();"], env);
const write = (rel, text) => { const file = path.join(DIR, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const text = (rel) => fs.readFileSync(path.join(DIR, rel), 'utf8');
const lastLine = (out) => JSON.parse(out.trim().split('\n').at(-1));
const backups = () => fs.readdirSync(BACKUPS).sort();
const addChat = (title) => db.chats.insert({ id: uid(), user_id: 'u', title, created_at: 1, updated_at: 1 });
const edit = (fn) => { const sdb = openDatabase(path.join(DIR, 'data.db'), storedKey()); try { return fn(sdb); } finally { sdb.close(); } };

test('a backup is complete, encrypted and made while the server is writing', async () => {
  db.users.insert({ id: 'u', email: 'u@example.com', role: 'user', created_at: 1 });
  for (let i = 0; i < 500; i++) addChat('secret title ' + i);
  write('uploads/photo.txt', 'photo');
  write('membank/guide.md', 'guide');
  write('sandbox/p-one/notes.md', 'project');
  write('sandbox/a-one/page.html', 'artifact');
  write('sandbox/session/code.js', 'session');
  write('sandbox/.meta/p-one.json', '{}');
  write('sandbox/.meta/session.json', '{}');
  write('sandbox/.meta/session.hist/x/1', 'old');
  const child = spawn(process.execPath, ['scripts/backup.js', '--json'], { cwd: SERVER_ROOT, env: process.env });
  let out = '';
  child.stdout.on('data', (b) => { out += b; });
  const ended = new Promise(r => { child.on('close', r); });
  let written = 0;
  while (child.exitCode === null) {
    for (let i = 0; i < 20; i++) { addChat('during ' + written); written++; }
    await new Promise(r => { setTimeout(r, 1); });
  }
  await ended;
  assert.ok(written > 20, 'the server kept writing');
  const made = lastLine(out);
  const dir = path.join(BACKUPS, made.name);
  const copy = openDatabase(path.join(dir, 'data.db'), storedKey(), { readonly: true });
  assert.ok(copy.prepare('SELECT count(*) n FROM chats').get().n >= 500);
  copy.close();
  assert.equal(fs.readFileSync(path.join(dir, 'data.db')).includes('secret title'), false, 'the copy is encrypted like the original');
  const files = fs.readdirSync(path.join(dir, 'files'), { recursive: true }).map(f => String(f).split(path.sep).join('/')).filter(f => fs.statSync(path.join(dir, 'files', f)).isFile()).sort();
  assert.deepEqual(files, ['membank/guide.md', 'sandbox/.meta/p-one.json', 'sandbox/a-one/page.html', 'sandbox/p-one/notes.md', 'uploads/photo.txt'], 'Code sessions are left out');
});

test('unchanged files take no space again, and a later change never reaches an older backup', async () => {
  await new Promise(r => { setTimeout(r, 1100); });
  const first = backups()[0];
  write('sandbox/p-one/notes.md', 'project, changed');
  const made = lastLine(script('--json').stdout);
  assert.equal(fs.statSync(path.join(BACKUPS, made.name, 'files/uploads/photo.txt')).nlink, 2, 'one copy on disk, listed twice');
  assert.equal(made.added - made.database, 'project, changed'.length);
  assert.equal(fs.readFileSync(path.join(BACKUPS, first, 'files/sandbox/p-one/notes.md'), 'utf8'), 'project');
  fs.appendFileSync(path.join(DIR, 'uploads/photo.txt'), '!');
  assert.equal(fs.readFileSync(path.join(BACKUPS, made.name, 'files/uploads/photo.txt'), 'utf8'), 'photo', 'backups never share a file with the live data');
});

test('backups made at the same moment do not disturb each other', async () => {
  const before = backups().length;
  const made = await Promise.all(Array.from({ length: 3 }, () => new Promise((resolve) => {
    const child = spawn(process.execPath, ['scripts/backup.js', '--json'], { cwd: SERVER_ROOT, env: process.env });
    let out = '';
    child.stdout.on('data', (b) => { out += b; });
    child.stderr.on('data', (b) => { out += b; });
    child.on('close', (code) => resolve({ code, out }));
  })));
  assert.deepEqual(made.map(m => m.code), [0, 0, 0], made.map(m => m.out).join('\n'));
  assert.equal(new Set(made.map(m => lastLine(m.out).name)).size, 3);
  assert.ok(backups().length > before && backups().every(n => !n.endsWith('.partial')));
});

test('restoring refuses while the server runs, then brings everything back and keeps what it replaced', () => {
  const [first] = backups();
  const refused = script('--restore', first);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /still running/);
  assert.ok(db.chats.count() > 500, 'nothing was touched');
  assert.equal(script('--restore', '../../etc').status, 1);
  assert.match(script('--list').stdout, new RegExp(first));

  db.chats.removeWhere('user_id', 'u');
  assert.equal(db.chats.count(), 0);
  closeDb();
  write('uploads/photo.txt', 'overwritten');
  const done = script('--restore', first);
  assert.equal(done.status, 0, done.stderr);
  assert.ok(edit(s => s.prepare('SELECT count(*) n FROM chats').get().n) >= 500);
  assert.equal(text('uploads/photo.txt'), 'photo');
  assert.equal(text('sandbox/p-one/notes.md'), 'project');
  assert.equal(text('sandbox/session/code.js'), 'session', 'Code sessions stay as they are');
  const aside = fs.readdirSync(DIR).find(f => f.startsWith('replaced-'));
  assert.equal(text(aside + '/uploads/photo.txt'), 'overwritten', 'the replaced data is still there');
  assert.ok(fs.existsSync(path.join(DIR, aside, 'data.db')));
});

test('an update saves the database before changing it, and changes nothing if it cannot', () => {
  const older = () => edit((s) => { s.prepare("UPDATE settings SET value = '\"28.3.0\"' WHERE key = 'app_version'").run(); s.pragma(`user_version = ${LATEST_VERSION - 1}`); });
  const schema = () => edit(s => s.pragma('user_version', { simple: true }));
  const count = () => backups().filter(n => n.endsWith('-update')).length;
  older();
  const blocked = path.join(DIR, 'blocked');
  fs.writeFileSync(blocked, 'a file where the backup folder should be');
  const failed = start({ OPEN_QUILL_BACKUP_DIR: blocked });
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /nothing was changed/);
  assert.equal(schema(), LATEST_VERSION - 1);
  assert.equal(count(), 0);

  edit(s => { s.pragma(`user_version = ${LATEST_VERSION}`); });
  const updated = start();
  assert.equal(updated.status, 0, updated.stderr);
  assert.match(updated.stdout, /saved .*-update before changing from 28\.3\.0/);
  assert.equal(count(), 1);
  assert.doesNotMatch(start().stdout, /saved/, 'and not again for the same version');
});

test('a database from a newer version is left alone', () => {
  edit((s) => { s.prepare("UPDATE settings SET value = '\"99.1.0\"' WHERE key = 'app_version'").run(); s.pragma(`user_version = ${LATEST_VERSION + 1}`); });
  const before = fs.readFileSync(path.join(DIR, 'data.db'));
  const refused = start();
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /newer version of Open Quill \(99\.1\.0\)/);
  assert.ok(before.equals(fs.readFileSync(path.join(DIR, 'data.db'))), 'not a byte changed');
  edit((s) => { s.prepare('UPDATE settings SET value = ? WHERE key = ?').run(JSON.stringify(APP_VERSION), 'app_version'); s.pragma(`user_version = ${LATEST_VERSION}`); });
});

test('daily backups run at night, or as soon as they are overdue', () => {
  const at = (h) => new Date(2026, 11, 22, h, 30);
  const ago = (hours, from) => from.getTime() - hours * 3600000;
  assert.equal(isDue(0, at(14)), true, 'the first one does not wait');
  assert.equal(isDue(ago(24, at(3)), at(3)), true);
  assert.equal(isDue(ago(24, at(14)), at(14)), false, 'not in the middle of the day');
  assert.equal(isDue(ago(40, at(14)), at(14)), true, 'unless the machine was off');
  assert.equal(isDue(ago(5, at(3)), at(3)), false);
  assert.deepEqual([0, 3.9, 500, 'x', -2].map(cleanKeep), [7, 3, 60, 7, 1]);
});