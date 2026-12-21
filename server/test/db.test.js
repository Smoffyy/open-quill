import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3-multiple-ciphers';
import { SCHEMA, MIGRATIONS, LATEST_VERSION, migrate } from '../db/schema.js';

const SERVER_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DB_DIR = path.join(SERVER_ROOT, 'data', 'databases', 'oqusagetest');

process.env.OPEN_QUILL_DB = 'oqusagetest';
fs.rmSync(DB_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
const { db, uid, closeDb } = await import('../db.js');

after(() => {
  closeDb();
  fs.rmSync(DB_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

const fresh = () => new Database(':memory:');
const tables = (sdb) =>
  new Set(sdb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name));
const indexes = (sdb) =>
  new Set(sdb.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'").all().map(r => r.name));

const EXPECTED_TABLES = [
  'users', 'folders', 'chats', 'messages', 'models', 'usage', 'settings',
  'sessions', 'audit', 'projects', 'feedback',
  'toolstats', 'tasks', 'skills', 'releases', 'draft_edits'
];

test('an empty database migrates all the way to the current version', () => {
  const sdb = fresh();
  assert.equal(sdb.pragma('user_version', { simple: true }), 0);
  assert.equal(migrate(sdb), LATEST_VERSION);
  assert.equal(LATEST_VERSION, MIGRATIONS.length + 1, 'SCHEMA is version 1 and each migration adds one');
  for (const t of EXPECTED_TABLES) assert.ok(tables(sdb).has(t), `table ${t} exists`);
  sdb.close();
});

test('migrating is idempotent and never re-runs a step', () => {
  const sdb = fresh();
  migrate(sdb);
  const before = { tables: tables(sdb), indexes: indexes(sdb) };
  assert.equal(migrate(sdb), LATEST_VERSION, 'a second pass is a no-op');
  assert.deepEqual([...tables(sdb)].sort(), [...before.tables].sort());
  assert.deepEqual([...indexes(sdb)].sort(), [...before.indexes].sort());
  sdb.close();
});

test('a database part-way through the migrations catches up from where it is', () => {
  const sdb = fresh();
  sdb.exec(SCHEMA);
  sdb.pragma('user_version = 1');
  assert.equal(tables(sdb).has('skills'), false, 'skills arrives in a later migration');
  assert.equal(migrate(sdb), LATEST_VERSION);
  assert.ok(tables(sdb).has('skills'));
  sdb.close();
});

test('the removed spaces feature leaves its tables dropped at the current version', () => {
  const sdb = fresh();
  sdb.exec(SCHEMA);
  sdb.pragma('user_version = 1');
  sdb.exec(MIGRATIONS[0]);
  sdb.exec(MIGRATIONS[1]);
  assert.ok(tables(sdb).has('spaces'), 'spaces existed once, mid-migration');
  assert.equal(migrate(sdb), LATEST_VERSION);
  assert.equal(tables(sdb).has('spaces'), false);
  assert.equal(tables(sdb).has('space_messages'), false);
  sdb.close();
});

test('every migration is valid SQL on its own', () => {
  for (let i = 0; i < MIGRATIONS.length; i++) {
    const sdb = fresh();
    sdb.exec(SCHEMA);
    sdb.pragma('user_version = 1');
    for (let j = 0; j <= i; j++) sdb.exec(MIGRATIONS[j]);
    assert.ok(tables(sdb).size > 0, `migrations 1..${i + 2} apply cleanly`);
    sdb.close();
  }
});

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 0, 15, 12, 0, 0);

const add = (o) => db.usage.insert({
  id: uid(), user_id: null, model_id: null, model_name: '',
  prompt: 0, completion: 0, total: 0, cost: 0, created_at: T0, ...o
});

const sum = (rows, k) => rows.reduce((a, r) => a + (r[k] || 0), 0);

const SEED = [
  { user_id: 'u1', model_id: 'm1', model_name: 'Alpha', prompt: 100, completion: 50, cost: 0.5, created_at: T0 },
  { user_id: 'u1', model_id: 'm1', model_name: 'Alpha', prompt: 200, completion: 60, cost: 1.25, created_at: T0 + 1000 },
  { user_id: 'u1', model_id: 'm2', model_name: 'Beta', prompt: 10, completion: 5, cost: 0.01, created_at: T0 + DAY },
  { user_id: 'u2', model_id: 'm1', model_name: 'Alpha', prompt: 7, completion: 3, cost: 0, created_at: T0 + DAY },
  { user_id: null, model_id: null, model_name: '', prompt: 1, completion: 1, cost: 0.02, created_at: T0 + 2 * DAY }
];
for (const row of SEED) add(row);

test('the usage report totals every row in the window', () => {
  const r = db.usage.report(0);
  assert.equal(r.totals.count, SEED.length);
  assert.equal(r.totals.prompt, sum(SEED, 'prompt'));
  assert.equal(r.totals.completion, sum(SEED, 'completion'));
  assert.ok(Math.abs(r.totals.cost - sum(SEED, 'cost')) < 1e-9);
  assert.equal(r.totals.users, 3, 'a null user_id is still one distinct bucket');
});

test('the usage report groups by member', () => {
  const byUser = new Map(db.usage.report(0).byUser.map(r => [r.userId, r]));
  assert.equal(byUser.get('u1').count, 3);
  assert.equal(byUser.get('u1').prompt, 310);
  assert.equal(byUser.get('u1').completion, 115);
  assert.ok(Math.abs(byUser.get('u1').cost - 1.76) < 1e-9);
  assert.equal(byUser.get('u2').count, 1);
  assert.ok(byUser.has('unknown'), 'a row with no member is reported, not dropped');
});

test('the usage report groups by model and keeps a readable name', () => {
  const byModel = new Map(db.usage.report(0).byModel.map(r => [r.modelId, r]));
  assert.equal(byModel.get('m1').count, 3);
  assert.equal(byModel.get('m1').prompt, 307);
  assert.equal(byModel.get('m1').name, 'Alpha');
  assert.equal(byModel.get('m2').name, 'Beta');
  assert.ok(byModel.has('unknown'));
});

test('the usage report groups by calendar day, oldest first', () => {
  const days = db.usage.report(0).byDay;
  assert.deepEqual(days.map(d => d.day), ['2026-01-15', '2026-01-16', '2026-01-17']);
  assert.equal(days[0].prompt, 300, 'two rows on the same day are one bucket');
  assert.equal(days[1].prompt, 17);
});

test('the usage report honours its window', () => {
  const recent = db.usage.report(T0 + DAY);
  assert.equal(recent.totals.count, 3, 'only rows at or after the cutoff');
  assert.equal(recent.totals.prompt, 18);
  assert.equal(recent.byDay.length, 2);
});

test('the usage report is empty rather than broken with nothing in range', () => {
  const none = db.usage.report(T0 + 400 * DAY);
  assert.deepEqual(none.totals, { count: 0, prompt: 0, completion: 0, cached: 0, cost: 0, users: 0 });
  assert.deepEqual(none.byUser, []);
  assert.deepEqual(none.byModel, []);
  assert.deepEqual(none.byDay, []);
});

test('the prompt block migration moves chat models off the sandbox and onto projects and artifacts', async () => {
  const { setSetting, getSetting } = await import('../db.js');
  const { migratePromptBlocks } = await import('../lib/prompt/systemprompt.js');
  const { blockId, setBlockBody } = await import('../lib/shared/promptblocks.js');
  const old = 'Be kind.\n\n<context>\n<section name="user_instructions">\n{{userInstructions}}\n</section>\n</context>\n\n<tools>\n<tool name="sandbox">\nWorkspace text\n</tool>\n\n<tool name="calculator">\nMy own calculator words.\n</tool>\n</tools>';
  const m = db.models.insert({ id: uid(), display_name: 'Old', enabled: 1, sort_order: 0, calculator_allowed: 1, system_prompt: old });
  const off = db.models.insert({ id: uid(), display_name: 'No artifacts', enabled: 1, sort_order: 1, artifacts_allowed: 0, system_prompt: old });
  setSetting('prompt_blocks_version', 1);
  migratePromptBlocks();
  const text = db.models.byId(m.id).system_prompt;
  assert.doesNotMatch(text, /name="sandbox"/, 'chats no longer carry the workspace block');
  assert.match(text, /<tool name="project">[\s\S]*<tool name="artifacts">[\s\S]*<tool name="calculator">\nMy own calculator words\.\n<\/tool>/, 'new blocks arrive in registry order and edits are kept');
  assert.match(text, /<section name="project_notes">/);
  assert.doesNotMatch(db.models.byId(off.id).system_prompt, /name="artifacts"/, 'a model with artifacts off does not get the block');
  assert.equal(getSetting('prompt_blocks_version', 0), 2);
  const removed = setBlockBody(text, blockId('tool', 'project'), 'x').replace(/<tool name="project">[\s\S]*?<\/tool>\n*/, '');
  db.models.update(m.id, { system_prompt: removed });
  migratePromptBlocks();
  assert.equal(db.models.byId(m.id).system_prompt, removed, 'it runs once, so a block the admin deletes stays deleted');
  for (const x of [m, off]) db.models.removeById(x.id);
});

test('resolveModelOrDefault falls back to the default model, never to a disabled one', async () => {
  const { resolveModelOrDefault } = await import('../lib/catalog/models.js');
  const first = db.models.insert({ id: uid(), display_name: 'First', enabled: 1, sort_order: 0, is_default: 0 });
  const chosen = db.models.insert({ id: uid(), display_name: 'Chosen default', enabled: 1, sort_order: 1, is_default: 1 });
  const off = db.models.insert({ id: uid(), display_name: 'Switched off', enabled: 0, sort_order: 2, is_default: 0 });

  assert.equal(resolveModelOrDefault('', true).id, chosen.id, 'no model picks the default, not the first in the list');
  assert.equal(resolveModelOrDefault('gone', true).id, chosen.id, 'a deleted model falls back to the default');
  assert.equal(resolveModelOrDefault(off.id, true).id, chosen.id, 'a disabled model is not used');
  assert.equal(resolveModelOrDefault(first.id, true).id, first.id, 'an enabled model is used as asked');

  db.models.update(chosen.id, { is_default: 0 });
  assert.equal(resolveModelOrDefault('', true).id, first.id, 'with no default the first enabled model is used');
  for (const m of [first, chosen, off]) db.models.removeById(m.id);
});