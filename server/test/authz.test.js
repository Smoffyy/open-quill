import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3-multiple-ciphers';
import { SCHEMA, MIGRATIONS, migrate } from '../db/schema.js';
import { parseFilter, matches, simpleEquality } from '../lib/scim/filter.js';
import { applyPatch, parsePath, PATCH_SCHEMA } from '../lib/scim/patch.js';
import { auditCategory, AUDIT_CATEGORIES } from '../lib/audit/auditcategory.js';

const SERVER_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DB_DIR = path.join(SERVER_ROOT, 'data', 'databases', 'oqauthztest');

process.env.OPEN_QUILL_DB = 'oqauthztest';
fs.rmSync(DB_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
const { db, uid, closeDb, setSetting, delSetting } = await import('../db.js');
const { PERMISSIONS, PERMISSION_IDS, ADMIN_PERMISSIONS, MEMBER_PERMISSIONS, DEFAULT_USER_BASELINE, cleanPermissions } = await import('../lib/authz/permissions.js');
const { permissionsOfRole, rankOfRole, roleExists, roleList, userBaseline } = await import('../lib/authz/roles.js');
const { can, permissionsOf, rankOf, isOwner, gateOf, explain, groupIdsOf } = await import('../lib/authz/effective.js');
const { createGroup, updateGroup, deleteGroup, setMembers, nestGroup, unnestGroup, closure, MAX_DEPTH } = await import('../lib/authz/groups.js');
const { modelAllowed, defaultModelFor, allowedFor } = await import('../lib/authz/access.js');
const { canActOn, canAssign, isLastOwner } = await import('../lib/authz/rules.js');
const { levelOf, access, grant, revoke, accessList, sharedWith, usersReached, canReadUpload, ownsUpload } = await import('../lib/authz/acl.js');

after(() => {
  closeDb();
  fs.rmSync(DB_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

const person = (role, extra = {}) => db.users.insert({ id: uid(), email: `${uid()}@authz.test`, role, status: 'active', source: 'local', prefs: {}, created_at: Date.now(), ...extra });

beforeEach(() => {
  for (const g of db.groups.all()) deleteGroup(g.id);
  for (const u of db.users.all()) db.users.removeById(u.id);
  for (const r of db.roles.all()) db.roles.removeById(r.id);
  db.acl.prune();
  delSetting('auth_user_baseline');
});

test('the permission registry is unique, tiered and gives users nothing administrative', () => {
  assert.equal(new Set(PERMISSION_IDS).size, PERMISSION_IDS.length, 'ids are unique');
  for (const p of PERMISSIONS) {
    assert.ok(p.tier === 'member' || p.tier === 'admin', `${p.id} has a tier`);
    assert.equal(p.id.startsWith('admin.'), p.tier === 'admin', `${p.id} is named for its tier`);
  }
  assert.equal(MEMBER_PERMISSIONS.length + ADMIN_PERMISSIONS.length, PERMISSION_IDS.length);
  assert.ok(DEFAULT_USER_BASELINE.every(id => MEMBER_PERMISSIONS.includes(id)));
  assert.ok(!DEFAULT_USER_BASELINE.includes('chats.advanced') && !DEFAULT_USER_BASELINE.includes('models.unavailable'));
  assert.deepEqual(cleanPermissions(['tools.memory', 'nope', 'admin.users', 'chats.create', 'chats.create', 7], 'member'), ['chats.create', 'tools.memory'], 'unknown, duplicate and out-of-tier ids are dropped, registry order kept');
  assert.deepEqual(cleanPermissions('chats.create'), [], 'a non-list grants nothing');
});

test('built-in roles carry their baselines and unknown roles carry nothing', () => {
  assert.equal(permissionsOfRole('pending').size, 0);
  assert.deepEqual([...permissionsOfRole('user')], DEFAULT_USER_BASELINE);
  assert.deepEqual([...permissionsOfRole('admin')].sort(), [...PERMISSION_IDS].sort());
  assert.deepEqual([...permissionsOfRole('owner')].sort(), [...PERMISSION_IDS].sort());
  assert.equal(permissionsOfRole('ghost').size, 0);
  assert.equal(rankOfRole('ghost'), -1);
  assert.ok(rankOfRole('pending') < rankOfRole('user') && rankOfRole('user') < rankOfRole('admin') && rankOfRole('admin') < rankOfRole('owner'));
  assert.equal(roleExists('__proto__'), false, 'lookup tables do not leak prototype keys');
});

test('a custom role is the user baseline plus its extras, and presets follow the registry', () => {
  db.roles.insert({ id: 'auditor', rank: 40, name: 'Auditor', permissions: ['admin.panel', 'admin.audit', 'bogus'] });
  db.roles.insert({ id: 'editor', rank: 50, name: 'Editor', permissions: [], preset: 'legacy-editor' });
  const auditor = permissionsOfRole('auditor');
  assert.ok(auditor.has('admin.audit') && auditor.has('chats.create') && !auditor.has('admin.users') && !auditor.has('bogus'));
  const editor = permissionsOfRole('editor');
  assert.ok(!editor.has('admin.publish'), 'the legacy editor cannot publish');
  assert.ok(ADMIN_PERMISSIONS.filter(id => id !== 'admin.publish').every(id => editor.has(id)), 'but holds every other admin permission');
  assert.deepEqual(roleList().map(r => r.id), ['owner', 'admin', 'editor', 'auditor', 'user', 'pending'], 'listed by rank');
});

test('narrowing the user baseline changes users and custom roles at once, and never admits admin permissions', () => {
  db.roles.insert({ id: 'helper', rank: 20, name: 'Helper', permissions: ['admin.panel'] });
  const u = person('user');
  const h = person('helper');
  assert.ok(can(u, 'code.use') && can(h, 'code.use'));
  setSetting('auth_user_baseline', ['chats.create', 'admin.users']);
  assert.deepEqual(userBaseline(), ['chats.create']);
  assert.equal(can(u, 'code.use'), false);
  assert.equal(can(h, 'code.use'), false, 'custom roles build on the baseline');
  assert.equal(can(u, 'admin.users'), false);
  assert.ok(can(h, 'admin.panel'));
});

test('disabled accounts, pending accounts and missing roles hold no permissions', () => {
  const off = person('admin', { status: 'disabled' });
  assert.equal(permissionsOf(off).size, 0);
  assert.equal(isOwner(person('owner', { status: 'disabled' })), false);
  const pending = person('pending');
  assert.equal(gateOf(pending), 'pending');
  assert.equal(permissionsOf(pending).size, 0);
  const legacy = person(undefined);
  assert.equal(gateOf(legacy), 'pending', 'an account with no role fails closed');
  assert.equal(can(null, 'chats.create'), false);
});

test('nobody acts on an equal or higher rank, except owners on owners', () => {
  db.roles.insert({ id: 'editor', rank: 50, name: 'Editor', permissions: [], preset: 'legacy-editor' });
  db.roles.insert({ id: 'viewer', rank: 30, name: 'Viewer', permissions: ['admin.panel'] });
  const owner = person('owner');
  const owner2 = person('owner');
  const admin = person('admin');
  const admin2 = person('admin');
  const editor = person('editor');
  const viewer = person('viewer');
  const user = person('user');
  const pending = person('pending');

  assert.ok(canActOn(owner, owner2) && canActOn(owner, admin) && canActOn(owner, pending));
  assert.equal(canActOn(owner, owner), false, 'not on yourself');
  assert.ok(canActOn(admin, editor) && canActOn(admin, user) && canActOn(admin, pending));
  assert.equal(canActOn(admin, admin2), false);
  assert.equal(canActOn(admin, owner), false);
  assert.ok(canActOn(editor, user) && canActOn(editor, viewer));
  assert.equal(canActOn(editor, admin), false);
  assert.equal(canActOn(viewer, user), false, 'rank alone is not enough without user management');
  assert.equal(canActOn(user, pending), false);

  assert.ok(canAssign(owner, admin, 'owner'), 'owners make owners');
  assert.ok(canAssign(owner, user, 'admin'));
  assert.equal(canAssign(admin, user, 'admin'), false, 'admins do not make admins');
  assert.ok(canAssign(admin, user, 'editor'));
  assert.ok(canAssign(admin, pending, 'user'));
  assert.equal(canAssign(admin, user, 'owner'), false);
  assert.equal(canAssign(editor, user, 'editor'), false, 'never a role at your own rank');
  assert.ok(canAssign(editor, pending, 'viewer'));
  assert.equal(canAssign(admin, user, 'ghost'), false);
  assert.equal(rankOf(editor), 50);
});

test('the last active owner is protected, and a disabled owner does not count', () => {
  const a = person('owner');
  assert.equal(isLastOwner(a), true);
  const b = person('owner', { status: 'disabled' });
  assert.equal(isLastOwner(a), true, 'a disabled owner cannot take over');
  db.users.update(b.id, { status: 'active' });
  assert.equal(isLastOwner(a), false);
  assert.equal(isLastOwner(person('admin')), false);
});

test('the role migration maps the old tiers and the sign-up switch', () => {
  const sdb = new Database(':memory:');
  const roleMigration = MIGRATIONS.findIndex(m => m.includes('CREATE TABLE IF NOT EXISTS roles'));
  sdb.exec(SCHEMA);
  for (let i = 0; i < roleMigration; i++) sdb.exec(MIGRATIONS[i]);
  sdb.pragma(`user_version = ${roleMigration + 1}`);
  const add = (id, data) => sdb.prepare('INSERT INTO users (id, email, created_at, data) VALUES (?, ?, 0, ?)').run(id, id + '@x.test', JSON.stringify({ id, email: id + '@x.test', ...data }));
  add('own', { is_admin: 1, is_owner: 1, can_publish: 1 });
  add('pub', { is_admin: 1, can_publish: 1 });
  add('old', { is_admin: 1 });
  add('ed', { is_admin: 1, can_publish: 0 });
  add('mem', { is_admin: 0 });
  sdb.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('allow_signups', JSON.stringify('0'));
  migrate(sdb);
  const user = (id) => JSON.parse(sdb.prepare('SELECT data FROM users WHERE id=?').get(id).data);
  assert.equal(user('own').role, 'owner');
  assert.equal(user('pub').role, 'admin');
  assert.equal(user('old').role, 'admin', 'admins from before publishing existed keep publishing');
  assert.equal(user('ed').role, 'editor');
  assert.equal(user('mem').role, 'user');
  for (const id of ['own', 'pub', 'ed', 'mem']) {
    const u = user(id);
    assert.equal(u.status, 'active');
    assert.ok(!('is_admin' in u) && !('is_owner' in u) && !('can_publish' in u), 'the old flags are removed');
  }
  const editor = JSON.parse(sdb.prepare("SELECT data FROM roles WHERE id='editor'").get().data);
  assert.equal(editor.preset, 'legacy-editor');
  assert.equal(JSON.parse(sdb.prepare("SELECT value FROM settings WHERE key='auth_signup_policy'").get().value), 'closed');
  assert.equal(sdb.prepare("SELECT 1 FROM settings WHERE key='allow_signups'").get(), undefined);
  sdb.close();
});

test('the editor role is only created when someone was an editor', () => {
  const sdb = new Database(':memory:');
  migrate(sdb);
  assert.equal(sdb.prepare('SELECT count(*) AS n FROM roles').get().n, 0);
  assert.equal(sdb.prepare("SELECT 1 FROM settings WHERE key='auth_signup_policy'").get(), undefined, 'a fresh install keeps the default');
  sdb.close();
});

const group = (name, permissions = []) => {
  const { group: g } = createGroup({ name }, null);
  if (permissions.length) updateGroup(g.id, { permissions });
  return g.id;
};
const join = (groupId, user) => assert.ok(setMembers(groupId, { add: [user.id] }, null).ok);

test('a nested group passes its permissions down, and unlinking takes them back on the next check', () => {
  setSetting('auth_user_baseline', ['chats.create']);
  const u = person('user');
  const team = group('Team');
  const search = group('Search users', ['tools.web_search']);
  join(team, u);
  assert.equal(can(u, 'tools.web_search'), false);
  assert.ok(nestGroup(search, team, null).ok, 'Team goes inside Search users');
  assert.equal(can(u, 'tools.web_search'), true, 'members of the child inherit the parent');
  assert.deepEqual(explain(u).permissions.find(p => p.id === 'tools.web_search').sources[0].path.map(x => x.name), ['Team', 'Search users']);
  unnestGroup(search, team);
  assert.equal(can(u, 'tools.web_search'), false);
  nestGroup(search, team, null);
  setMembers(team, { remove: [u.id] }, null);
  assert.equal(can(u, 'tools.web_search'), false, 'leaving the direct group drops everything inherited through it');
});

test('overlapping grants survive the loss of one of them', () => {
  setSetting('auth_user_baseline', []);
  const u = person('user');
  const a = group('A', ['code.use']);
  const b = group('B', ['code.use', 'tools.memory']);
  join(a, u);
  join(b, u);
  updateGroup(b, { permissions: ['tools.memory'] });
  assert.ok(can(u, 'code.use'), 'still granted by A');
  deleteGroup(a);
  assert.equal(can(u, 'code.use'), false);
  assert.ok(can(u, 'tools.memory'));
});

test('groups never grant admin permissions, even when the stored data claims so', () => {
  const u = person('user');
  const g = group('Sneaky');
  assert.equal(updateGroup(g, { permissions: ['admin.users'] }).status, 400);
  db.groups.update(g, { permissions: ['admin.users', 'admin.panel', 'code.use'] });
  join(g, u);
  assert.equal(can(u, 'admin.users'), false);
  assert.equal(can(u, 'admin.panel'), false);
  assert.ok(can(u, 'code.use'));
});

test('pending and disabled accounts get nothing from their groups', () => {
  const g = group('Everyone', ['tools.web_search', 'chats.create']);
  const pending = person('pending');
  const off = person('user', { status: 'disabled' });
  join(g, pending);
  join(g, off);
  assert.equal(permissionsOf(pending).size, 0);
  assert.equal(permissionsOf(off).size, 0);
  assert.equal(groupIdsOf(pending).size, 0);
});

test('cycles are refused, depth is capped, and diamonds count each group once', () => {
  const a = group('A');
  const b = group('B');
  assert.ok(nestGroup(a, b, null).ok);
  assert.equal(nestGroup(b, a, null).status, 409, 'B already sits inside A');
  assert.equal(nestGroup(a, a, null).status, 409, 'nor inside itself');

  const chain = Array.from({ length: MAX_DEPTH }, (_, i) => group('Level ' + i));
  for (let i = 1; i < chain.length; i++) assert.ok(nestGroup(chain[i - 1], chain[i], null).ok, `level ${i}`);
  const extra = group('Too deep');
  assert.equal(nestGroup(chain[chain.length - 1], extra, null).status, 409, 'a ninth level is refused');
  assert.equal(nestGroup(extra, chain[0], null).status, 409, 'from either end');

  const leaf = group('Leaf');
  const left = group('Left');
  const right = group('Right');
  const top = group('Top', ['tools.consult']);
  nestGroup(left, leaf, null);
  nestGroup(right, leaf, null);
  nestGroup(top, left, null);
  nestGroup(top, right, null);
  const seen = closure([leaf]);
  assert.deepEqual([...seen.keys()].sort(), [leaf, left, right, top].sort());
  assert.equal(seen.get(top).depth, 2);
  const u = person('user');
  join(leaf, u);
  assert.equal(explain(u).permissions.find(p => p.id === 'tools.consult').sources.filter(s => s.type === 'group').length, 1, 'one grant, not one per path');
});

test('hand-made cycles in the stored links cannot loop the closure', () => {
  const a = group('Loop A');
  const b = group('Loop B', ['tools.memory']);
  db.groupMembers.insert({ id: uid(), group_id: a, member_type: 'group', member_id: b, source: 'manual' });
  db.groupMembers.insert({ id: uid(), group_id: b, member_type: 'group', member_id: a, source: 'manual' });
  const u = person('user');
  join(a, u);
  assert.ok(can(u, 'tools.memory'));
  assert.equal(closure([a]).size, 2);
});

test('the default model follows the personal choice, then group priority and distance, then the workspace', () => {
  const m = (id, extra = {}) => ({ id, enabled: 1, ...extra });
  const pool = [m('ws', { is_default: 1 }), m('near'), m('far'), m('first'), m('locked', { access_groups: ['nobody'] })];
  const u = person('user');
  assert.equal(defaultModelFor(u, pool).id, 'ws', 'no groups: the workspace default');
  const close = group('Close');
  const parent = group('Parent');
  updateGroup(parent, { defaultModelId: 'far' });
  join(close, u);
  nestGroup(parent, close, null);
  assert.equal(defaultModelFor(u, pool).id, 'far');
  updateGroup(close, { defaultModelId: 'near' });
  db.groups.update(close, { priority: 5 });
  db.groups.update(parent, { priority: 5 });
  assert.equal(defaultModelFor(u, pool).id, 'near', 'at equal priority the nearer group wins');
  db.groups.update(parent, { priority: 1 });
  assert.equal(defaultModelFor(u, pool).id, 'far', 'priority beats distance');
  updateGroup(parent, { defaultModelId: 'gone' });
  assert.equal(defaultModelFor(u, pool).id, 'near', 'a default that is not usable is skipped');
  const chooser = person('user', { prefs: { defaultModel: 'first' } });
  join(close, chooser);
  assert.equal(defaultModelFor(chooser, pool).id, 'first', 'a personal choice wins');
  assert.equal(defaultModelFor(person('pending'), pool).id, 'ws');
});

test('restricted models and servers are open to their groups, nested members and the matching admins', () => {
  const u = person('user');
  const outsider = person('user');
  const team = group('Model team');
  const inner = group('Inner team');
  nestGroup(team, inner, null);
  join(inner, u);
  const model = { id: 'm', enabled: 1, access_groups: [team] };
  assert.ok(modelAllowed(u, model), 'through the nested group');
  assert.equal(modelAllowed(outsider, model), false);
  assert.ok(modelAllowed(outsider, { id: 'open', enabled: 1 }), 'no list means everyone');
  assert.ok(modelAllowed(person('admin'), model), 'model admins see everything');
  assert.equal(allowedFor(outsider, [team], 'admin.tools'), false);
  assert.ok(allowedFor(person('admin'), [team], 'admin.tools'));
});

const project = (owner) => db.projects.insert({ id: uid(), user_id: owner.id, name: 'Plans', created_at: Date.now(), updated_at: Date.now() });
const chatOf = (owner, mode = 'chat') => db.chats.insert({ id: uid(), user_id: owner.id, title: 'Notes', mode, created_at: Date.now(), updated_at: Date.now() });

test('a shared project gives exactly the granted level, through nested groups, and revoking takes it back', () => {
  const owner = person('user');
  const viewer = person('user');
  const member = person('user');
  const p = project(owner);
  assert.equal(levelOf(owner, 'project', p), 'owner');
  assert.equal(levelOf(viewer, 'project', p), null);
  assert.ok(grant(owner, 'project', p, 'user', viewer.id, 'view').ok);
  assert.equal(levelOf(viewer, 'project', p), 'view');
  assert.equal(access(viewer, 'project', p.id, 'edit').status, 403, 'seen but not editable');
  assert.equal(access(member, 'project', p.id).status, 404, 'no access looks exactly like no project');
  assert.equal(access(member, 'project', 'missing').status, 404);
  assert.equal(access(member, 'project', { id: p.id }).status, 404, 'a non-string id matches nothing');

  const team = group('Team');
  const inner = group('Inner');
  nestGroup(team, inner, null);
  join(inner, member);
  assert.ok(grant(owner, 'project', p, 'group', team, 'edit').ok);
  assert.equal(levelOf(member, 'project', p), 'edit', 'members of a nested group get the group grant');
  assert.deepEqual(usersReached('group', team), [member.id]);
  assert.ok(grant(owner, 'project', p, 'user', member.id, 'view').ok);
  assert.equal(levelOf(member, 'project', p), 'edit', 'the highest grant wins');
  const why = accessList('project', p).people.find(x => x.id === member.id);
  assert.deepEqual(why.reasons.map(r => r.type).sort(), ['direct', 'group']);
  assert.deepEqual(why.reasons.find(r => r.type === 'group').path.map(g => g.name), ['Team', 'Inner']);
  assert.ok(revoke(owner, 'project', p, 'group', team).ok);
  assert.equal(levelOf(member, 'project', p), 'view', 'the direct grant is all that is left');
  deleteGroup(inner);
  assert.ok(grant(owner, 'project', p, 'group', team, 'manage').ok);
  deleteGroup(team);
  assert.equal(db.acl.forResource('project', p.id).some(e => e.principal_type === 'group'), false, 'deleting a group removes what was shared with it');
});

test('only managers share, never above their own level, and only with the share permission', () => {
  const owner = person('user');
  const editor = person('user');
  const manager = person('user');
  const other = person('user');
  const p = project(owner);
  assert.ok(grant(owner, 'project', p, 'user', editor.id, 'edit').ok);
  assert.ok(grant(owner, 'project', p, 'user', manager.id, 'manage').ok);
  assert.equal(grant(editor, 'project', p, 'user', other.id, 'view').status, 403, 'an editor cannot share');
  assert.ok(grant(manager, 'project', p, 'user', other.id, 'manage').ok, 'a manager shares up to manage');
  assert.equal(grant(owner, 'project', p, 'user', other.id, 'owner').status, 400, 'ownership is not a grant');
  assert.equal(grant(owner, 'project', p, 'user', owner.id, 'view').status, 400, 'the owner needs no grant');
  assert.equal(grant(owner, 'project', p, 'user', person('pending').id, 'view').status, 400, 'pending accounts cannot be picked');
  assert.equal(grant(owner, 'project', p, 'user', 'ghost', 'view').status, 400);
  assert.equal(grant(owner, 'project', p, 'user', '__proto__', 'view').status, 400);
  assert.equal(grant(owner, 'project', p, 'user', other.id, '__proto__').status, 400);
  const stranger = person('user');
  assert.equal(grant(stranger, 'project', p, 'user', stranger.id, 'view').status, 404, 'a stranger learns nothing');
  assert.equal(revoke(stranger, 'project', p, 'user', editor.id).status, 404);
  setSetting('auth_user_baseline', DEFAULT_USER_BASELINE.filter(id => id !== 'projects.share'));
  assert.equal(grant(owner, 'project', p, 'user', stranger.id, 'view').status, 403, 'without the share permission nobody shares');
  assert.equal(revoke(editor, 'project', p, 'user', manager.id).status, 403, 'an editor cannot take access away');
  assert.ok(revoke(editor, 'project', p, 'user', editor.id).ok, 'anyone can leave');
  assert.equal(levelOf(editor, 'project', p), null);
});

test('chats share read-only, Code sessions never, and inactive accounts lose what was shared', () => {
  const owner = person('user');
  const reader = person('user');
  const chat = chatOf(owner);
  assert.equal(grant(owner, 'chat', chat, 'user', reader.id, 'edit').status, 400, 'chats are read-only shares');
  assert.ok(grant(owner, 'chat', chat, 'user', reader.id, 'view').ok);
  assert.equal(grant(owner, 'chat', chatOf(owner, 'code'), 'user', reader.id, 'view').status, 400);
  assert.deepEqual([...sharedWith(reader, 'chat').keys()], [chat.id]);
  db.users.update(reader.id, { status: 'disabled' });
  const off = db.users.byId(reader.id);
  assert.equal(levelOf(off, 'chat', chat), null);
  assert.equal(sharedWith(off, 'chat').size, 0);
  assert.equal(accessList('chat', chat).people.length, 0, 'and they drop out of the access list');
});

test('an upload is read by its owner, by readers of a shared chat that shows it, and workspace files by everyone', () => {
  const owner = person('user');
  const reader = person('user');
  const stranger = person('user');
  const file = `${uid()}.png`;
  db.uploads.insert({ id: file, file, user_id: owner.id, workspace: false, created_at: Date.now() });
  const icon = `${uid()}.svg`;
  db.uploads.insert({ id: icon, file: icon, user_id: null, workspace: true, created_at: Date.now() });
  const chat = chatOf(owner);
  db.messages.insert({ id: uid(), chat_id: chat.id, role: 'user', content: 'look', attachments: [{ url: '/uploads/' + file, name: 'a.png' }], parent_id: null, created_at: Date.now() });
  const url = '/uploads/' + file;
  assert.ok(canReadUpload(owner, url));
  assert.ok(ownsUpload(owner, url));
  assert.equal(canReadUpload(stranger, url), false);
  assert.ok(grant(owner, 'chat', chat, 'user', reader.id, 'view').ok);
  assert.ok(canReadUpload(reader, url), 'shown in a chat shared with them');
  assert.equal(ownsUpload(reader, url), false, 'reading is not owning, so it cannot be attached anywhere else');
  assert.equal(canReadUpload(stranger, url), false);
  assert.ok(canReadUpload(stranger, '/' + icon), 'workspace files are open to members');
  assert.equal(canReadUpload(person('pending'), '/' + icon), false);
  assert.ok(canReadUpload(owner, '/' + file.toUpperCase()), 'case does not hide a file from its owner');
  assert.equal(canReadUpload(stranger, '/' + file.toUpperCase()), false, 'nor open it to anyone else');
  assert.equal(canReadUpload(stranger, '/' + file + '.'), false, 'a trailing dot is not a way round the owner');
  assert.equal(canReadUpload(stranger, '/' + file + '::$DATA'), false);
  assert.equal(canReadUpload(owner, '/' + file + '.txt'), false, 'extracted text is never served');
  assert.equal(canReadUpload(stranger, '/%2e%2e%2f' + file), false);
  assert.equal(canReadUpload(owner, '/%E0%A4%A'), false, 'a malformed escape is refused');
  assert.ok(revoke(owner, 'chat', chat, 'user', reader.id).ok);
  assert.equal(canReadUpload(reader, url), false, 'revoking the chat revokes what it showed');
});

test('sealed values round-trip, and a tampered or foreign value opens to nothing', async () => {
  const { seal, unseal } = await import('../lib/identity/seal.js');
  const sealed = seal('JBSWY3DPEHPK3PXP');
  assert.notEqual(sealed, seal('JBSWY3DPEHPK3PXP'), 'every seal uses a fresh nonce');
  assert.equal(unseal(sealed), 'JBSWY3DPEHPK3PXP');
  const flipped = sealed.slice(0, -2) + (sealed.at(-2) === 'A' ? 'B' : 'A') + sealed.at(-1);
  assert.equal(unseal(flipped), null);
  assert.equal(unseal('JBSWY3DPEHPK3PXP'), null);
  assert.equal(unseal(null), null);
});

test('a TOTP code works once, a later code works, and recovery codes are single use', async () => {
  const { startEnrollment, confirmEnrollment, verifySecondFactor, hasTotp, recoveryLeft, removeFactors } = await import('../lib/identity/mfa.js');
  const { totpCode } = await import('../lib/identity/totp.js');
  const u = person('user');
  const { secret, qr } = await startEnrollment(u);
  assert.match(qr, /^<svg/, 'the QR code is rendered on the server');
  assert.ok(!JSON.stringify(db.users.byId(u.id)).includes(secret), 'the pending key is stored sealed');
  assert.equal(confirmEnrollment(u.id, '000000').status, 401);
  const enrolled = confirmEnrollment(u.id, totpCode(secret));
  assert.equal(enrolled.recoveryCodes.length, 10);
  assert.ok(hasTotp(u.id));
  assert.ok(!JSON.stringify(db.mfaFactors.where('user_id', u.id)).includes(secret), 'the key is stored sealed');
  assert.equal(verifySecondFactor(u.id, { code: totpCode(secret) }), null, 'the code used to enroll cannot be replayed');
  assert.equal(verifySecondFactor(u.id, { code: totpCode(secret, Date.now() + 30000) }), 'totp');
  assert.equal(verifySecondFactor(u.id, { code: totpCode(secret, Date.now() + 30000) }), null, 'nor can any code twice');
  const [first] = enrolled.recoveryCodes;
  assert.equal(verifySecondFactor(u.id, { recovery: first.toUpperCase().replace('-', ' ') }), 'recovery', 'spacing and case do not matter');
  assert.equal(verifySecondFactor(u.id, { recovery: first }), null, 'a recovery code works once');
  assert.equal(recoveryLeft(u.id), 9);
  assert.equal(verifySecondFactor(u.id, {}), null);
  removeFactors(u.id);
  assert.equal(hasTotp(u.id), false);
});

test('a sign-in challenge opens once, expires, and cannot be forged', async () => {
  const { issueChallenge, readChallenge, spendChallenge } = await import('../lib/identity/mfa.js');
  const { seal } = await import('../lib/identity/seal.js');
  const u = person('user');
  const value = issueChallenge(u, 'password');
  const found = readChallenge(value);
  assert.equal(found.user.id, u.id);
  spendChallenge(found.challenge);
  assert.equal(readChallenge(value), null, 'a spent challenge is refused');
  assert.equal(readChallenge(seal(JSON.stringify({ uid: u.id, nonce: 'x', exp: Date.now() - 1 }))), null, 'an expired one too');
  assert.equal(readChallenge(Buffer.from(JSON.stringify({ uid: u.id, nonce: 'y', exp: Date.now() + 60000 })).toString('base64url')), null, 'and an unsealed one');
  assert.equal(readChallenge(undefined), null);
});

test('the two-factor policy gates admins or everyone until they enroll', async () => {
  const { startEnrollment, confirmEnrollment } = await import('../lib/identity/mfa.js');
  const { totpCode } = await import('../lib/identity/totp.js');
  const admin = person('admin');
  const u = person('user');
  const waiting = person('pending');
  assert.equal(gateOf(admin), null, 'optional by default');
  setSetting('auth_mfa_policy', 'admins');
  assert.equal(gateOf(admin), 'mfa');
  assert.equal(gateOf(u), null);
  assert.equal(gateOf(waiting), 'pending', 'pending stays pending');
  setSetting('auth_mfa_policy', 'everyone');
  assert.equal(gateOf(u), 'mfa');
  const { secret } = await startEnrollment(u);
  confirmEnrollment(u.id, totpCode(secret));
  assert.equal(gateOf(u), null, 'enrolling lifts the gate');
  setSetting('auth_mfa_policy', 'nonsense');
  assert.equal(gateOf(admin), null, 'an unknown policy falls back to optional');
  delSetting('auth_mfa_policy');
});

test('the identity provider fetch only reaches configured hosts, and only over https off loopback', async () => {
  const { identityFetch } = await import('../lib/identity/idpfetch.js');
  const fetchIdp = identityFetch(new Set(['login.example.com']));
  const blocked = (e) => e.code === 'EGRESS_BLOCKED';
  await assert.rejects(fetchIdp('https://elsewhere.example.com/token'), blocked);
  await assert.rejects(fetchIdp('http://login.example.com/token'), blocked);
  await assert.rejects(fetchIdp('https://login.example.com.evil.test/token'), blocked);
});

test('return paths stay on this origin and provider settings are validated', async () => {
  const { safeReturn } = await import('../lib/identity/sso.js');
  const { newProvider, updateProvider, cleanPublicUrl } = await import('../lib/identity/providers.js');
  for (const bad of ['//evil.test', '/\\evil.test', 'https://evil.test', 'javascript:alert(1)', '', '/a b']) assert.equal(safeReturn(bad), '/', bad);
  assert.equal(safeReturn('/project/abc?x=1'), '/project/abc?x=1');
  assert.equal(safeReturn('/chat/abc#settings/security'), '/chat/abc#settings/security');
  const { withQuery } = await import('../lib/identity/sso.js');
  assert.equal(withQuery('/', 'sso=linked'), '/?sso=linked');
  assert.equal(withQuery('/chat/a?x=1', 'mfa=1'), '/chat/a?x=1&mfa=1');
  assert.equal(withQuery('/chat/a#settings/security', 'sso=linked'), '/chat/a?sso=linked#settings/security');
  assert.equal(withQuery('/chat/a?x=1#changelog', 'mfa=1'), '/chat/a?x=1&mfa=1#changelog');
  assert.equal(cleanPublicUrl('https://chat.example.com/'), 'https://chat.example.com');
  assert.equal(cleanPublicUrl('https://chat.example.com/sub'), '');
  assert.equal(cleanPublicUrl('ftp://chat.example.com'), '');
  const ms = newProvider('microsoft');
  assert.ok(updateProvider(ms, { tenant: 'common' }).error, 'a multi-tenant alias is refused');
  assert.equal(updateProvider(ms, { tenant: '72F988BF-86F1-41AF-91AB-2D7CD011DB47' }).provider.tenant, '72f988bf-86f1-41af-91ab-2d7cd011db47');
  const generic = newProvider('oidc');
  assert.ok(updateProvider(generic, { issuer: 'http://idp.example.com' }).error);
  assert.equal(updateProvider(generic, { issuer: 'http://127.0.0.1:9000/' }).provider.issuer, 'http://127.0.0.1:9000');
  assert.ok(updateProvider(generic, { enabled: true }).error, 'cannot turn on without a client');
  assert.equal(updateProvider(generic, { provision: 'owner' }).provider.provision, 'off', 'unknown provisioning falls back to off');
  assert.ok(updateProvider(newProvider('github'), { githubOrg: 'bad org!' }).error);
});

test('an email from a provider never links to an admin, a password account or an account with another sign-in', async () => {
  const { resolveAccount } = await import('../lib/identity/sso.js');
  const { newProvider } = await import('../lib/identity/providers.js');
  const p = { ...newProvider('oidc'), link_by_email: true, provision: 'user' };
  const identity = (sub, email, emailVerified = true) => ({ subject: sub, email, emailVerified, name: 'N', groups: [] });
  const admin = person('admin', { email: 'boss@corp.test' });
  assert.equal(resolveAccount(p, identity('s1', admin.email), 'login', null).error, 'account_exists');
  const withPassword = person('user', { email: 'pw@corp.test', password_hash: 'x' });
  assert.equal(resolveAccount(p, identity('s2', withPassword.email), 'login', null).error, 'account_exists');
  const plain = person('user', { email: 'plain@corp.test' });
  assert.equal(resolveAccount(p, identity('s3', plain.email, false), 'login', null).error, 'account_exists', 'an unverified email never links');
  assert.equal(resolveAccount(p, identity('s3', plain.email), 'login', null).user.id, plain.id, 'a verified email links a plain account');
  assert.equal(resolveAccount(p, identity('s4', plain.email), 'login', null).error, 'account_exists', 'but only once');
  assert.equal(resolveAccount({ ...p, link_by_email: false }, identity('s5', 'other@corp.test'), 'login', null).created, true);
  assert.equal(resolveAccount({ ...p, domains: ['corp.test'] }, identity('s6', 'x@elsewhere.test'), 'login', null).error, 'domain');
  assert.equal(resolveAccount({ ...p, provision: 'off' }, identity('s7', 'new@corp.test'), 'login', null).error, 'no_account');
  db.identities.removeWhere('provider_id', p.id);
});

test('trusted header settings fail closed and only trust the listed proxies', async () => {
  const { parseHeaderConfig, trustedPeer, readHeaderIdentity } = await import('../lib/identity/header.js');
  const secret = 's'.repeat(40);
  const base = { TRUSTED_HEADER_AUTH: 'on', TRUSTED_HEADER_PROXIES: '10.0.0.5, 10.1.0.0/16, fd00::/8', TRUSTED_HEADER_SECRET: secret, TRUSTED_HEADER_EMAIL: 'X-Forwarded-Email' };
  assert.deepEqual(parseHeaderConfig({}), { enabled: false, error: '' }, 'off unless switched on');
  const cfg = parseHeaderConfig(base);
  assert.equal(cfg.enabled, true);
  assert.equal(cfg.provision, 'pending', 'new people wait for approval by default');
  for (const [key, value] of [
    ['TRUSTED_HEADER_PROXIES', ''], ['TRUSTED_HEADER_PROXIES', '0.0.0.0/0'], ['TRUSTED_HEADER_PROXIES', '::/0'], ['TRUSTED_HEADER_PROXIES', 'proxy.local'],
    ['TRUSTED_HEADER_PROXIES', '10.0.0.0/33'], ['TRUSTED_HEADER_SECRET', 'short'], ['TRUSTED_HEADER_EMAIL', ''], ['TRUSTED_HEADER_EMAIL', 'X Email'],
    ['TRUSTED_HEADER_PROVISION', 'owner']
  ]) {
    const broken = parseHeaderConfig({ ...base, [key]: value });
    assert.equal(broken.enabled, false, `${key}=${value} turns the feature off`);
    assert.ok(broken.error);
  }
  assert.ok(trustedPeer(cfg, '10.0.0.5'));
  assert.ok(trustedPeer(cfg, '::ffff:10.1.2.3'), 'an IPv4-mapped address is matched as IPv4');
  assert.ok(trustedPeer(cfg, 'fd12::1'));
  assert.equal(trustedPeer(cfg, '10.0.0.6'), false);
  assert.equal(trustedPeer(cfg, ''), false);
  const req = (headers, remoteAddress = '10.0.0.5') => ({ headers, socket: { remoteAddress } });
  assert.equal(readHeaderIdentity(cfg, req({})), null, 'no header, no identity');
  assert.deepEqual(readHeaderIdentity(cfg, req({ 'x-forwarded-email': 'a@b.test' })), { refused: true }, 'no secret is refused');
  assert.deepEqual(readHeaderIdentity(cfg, req({ 'x-forwarded-email': 'a@b.test', 'x-openquill-proxy-secret': secret }, '10.9.9.9')), { refused: true });
  assert.equal(readHeaderIdentity(cfg, req({ 'x-forwarded-email': 'A@B.test', 'x-openquill-proxy-secret': secret })).email, 'a@b.test');
  assert.equal(readHeaderIdentity(cfg, req({ 'x-forwarded-email': 'not an email', 'x-openquill-proxy-secret': secret })), null);
});

test('directory filters escape user input and settings refuse unsafe connections', async () => {
  const { escapeFilter, firstRdnValue, updateLdap, PRESETS } = await import('../lib/identity/ldap.js');
  assert.equal(escapeFilter('a*b'), 'a\\2ab');
  assert.equal(escapeFilter('x)(uid=*'), 'x\\29\\28uid=\\2a');
  assert.equal(escapeFilter('back\\slash\0'), 'back\\5cslash\\00');
  assert.equal(firstRdnValue('cn=Engineering,ou=groups,dc=x'), 'Engineering');
  assert.equal(firstRdnValue('CN=R\\2cD,OU=Groups,DC=x'), 'R,D');
  assert.equal(firstRdnValue('cn=Smith\\, Ann,ou=x'), 'Smith, Ann');
  assert.equal(firstRdnValue(''), '');

  const base = { url: 'ldaps://ldap.corp.test', security: 'ldaps', userBase: 'ou=people,dc=corp', enabled: true };
  assert.ok(updateLdap(base).config);
  assert.ok(updateLdap({ ...base, url: 'ldap://ldap.corp.test', security: 'none' }).error, 'no plain text to another machine');
  assert.ok(updateLdap({ ...base, url: 'ldap://127.0.0.1:389', security: 'none' }).config, 'plain text only on loopback');
  assert.ok(updateLdap({ ...base, url: 'ldap://ldap.corp.test', security: 'starttls' }).config);
  assert.ok(updateLdap({ ...base, url: 'ldap://ldap.corp.test' }).error, 'LDAPS needs an ldaps address');
  assert.ok(updateLdap({ ...base, url: 'https://ldap.corp.test' }).error);
  assert.ok(updateLdap({ ...base, userFilter: '(uid=*)' }).error, 'the filter must take the username');
  assert.ok(updateLdap({ ...base, groupMode: 'search', groupFilter: '(member=x)' }).error, 'a group search must take the dn');
  assert.ok(updateLdap({ ...base, attrs: { email: 'mail)(x' } }).error);
  assert.ok(updateLdap({ ...base, userBase: '' }).error, 'cannot turn on without a base');
  assert.equal(updateLdap({ ...base, security: 'bogus' }).config.security, 'ldaps', 'unknown security falls back to LDAPS');
  assert.equal(PRESETS.openldap.attrs.email, 'mail', 'editing settings never changes the presets');
  const ad = updateLdap({ ...base, preset: 'activedirectory' }).config;
  assert.equal(ad.attrs.id, PRESETS.activedirectory.attrs.id);
  assert.equal(ad.group_mode, 'memberOf');
  const sealed = updateLdap({ ...base, bindPassword: 'svc-secret' }).config;
  assert.ok(sealed.bind_password && !sealed.bind_password.includes('svc-secret'), 'the bind password is sealed');
  assert.equal(updateLdap({ ...base, timeoutMs: 999999, syncMaxDisablePct: -5, syncHours: 1000 }).config.timeout_ms, 30000);
});

const USER = 'urn:ietf:params:scim:schemas:core:2.0:User';
const ENTERPRISE = 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User';
const SCHEMAS = [USER, ENTERPRISE];
const GROUP_SCHEMAS = ['urn:ietf:params:scim:schemas:core:2.0:Group'];

const ana = {
  schemas: SCHEMAS, id: 'u1', externalId: 'Ext-1', userName: 'Ana.Lima@Corp.test', displayName: 'Ana Lima', active: true,
  name: { givenName: 'Ana', familyName: 'Lima' },
  emails: [{ value: 'ana@corp.test', type: 'work', primary: true }, { value: 'ana@home.test', type: 'home' }],
  [ENTERPRISE]: { department: 'Research', manager: { value: 'u9' } },
  meta: { created: '2026-01-02T03:04:05.000Z', lastModified: '2026-03-04T05:06:07.000Z' }
};
const hit = (filter) => matches(parseFilter(filter), ana, SCHEMAS);
const patch = (resource, ops, schemas = SCHEMAS) => applyPatch(resource, { schemas: [PATCH_SCHEMA], Operations: ops }, schemas);

test('filters cover the operators, grouping and paths identity providers send', () => {
  assert.ok(hit('userName eq "ana.lima@corp.test"'), 'userName compares without case');
  assert.ok(!hit('externalId eq "ext-1"'), 'externalId compares exactly');
  assert.ok(hit('externalId eq "Ext-1"'));
  assert.ok(hit('id eq "u1"'));
  assert.ok(hit('name.givenName sw "an"'));
  assert.ok(hit('displayName co "lim"'));
  assert.ok(hit('displayName ew "lima"'));
  assert.ok(hit('displayName ne "Bo"'));
  assert.ok(hit('active eq true'));
  assert.ok(!hit('active eq false'));
  assert.ok(hit('title pr') === false);
  assert.ok(hit('emails pr'));
  assert.ok(hit('emails.value eq "ana@home.test"'), 'a multi-valued attribute matches if any value does');
  assert.ok(hit('emails eq "ana@corp.test"'), 'a complex multi-valued attribute compares its value');
  assert.ok(hit('emails[type eq "work" and value co "corp"]'));
  assert.ok(!hit('emails[type eq "home" and value co "corp"]'), 'both conditions apply to the same element');
  assert.ok(hit(`${USER}:userName eq "ana.lima@corp.test"`), 'the core schema prefix is accepted');
  assert.ok(hit(`${ENTERPRISE}:department eq "research"`), 'enterprise extension attributes are reachable');
  assert.ok(hit(`${ENTERPRISE}:manager.value eq "u9"`));
  assert.ok(hit('meta.lastModified gt "2026-03-01T00:00:00Z"'), 'times compare as times');
  assert.ok(!hit('meta.created ge "2026-01-02T03:04:06Z"'));
  assert.ok(hit('userName eq "nobody" or (displayName sw "Ana" and not (active eq false))'));
  assert.ok(!hit('userName eq "nobody" or displayName sw "Bo" and active eq true'), 'and binds tighter than or');
  assert.ok(hit('USERNAME EQ "ana.lima@corp.test"'), 'operators and attribute names ignore case');
  assert.ok(hit('displayName eq "Ana \\"Lima\\""') === false, 'escaped quotes are read as part of the value');
});

test('filters that are malformed or abusive are refused, never guessed at', () => {
  for (const bad of ['', 'userName', 'userName eq', 'userName xx "a"', '(userName eq "a"', 'userName eq "a" junk', 'emails[type eq "work"', 'userName eq "unterminated', 'not userName eq "a"', 'userName eq bare']) {
    assert.throws(() => parseFilter(bad), e => e.status === 400 && e.scimType === 'invalidFilter', bad);
  }
  assert.throws(() => parseFilter('a eq "b" or '.repeat(150) + 'a eq "b"'), e => e.scimType === 'invalidFilter');
  assert.throws(() => parseFilter('x'.repeat(2001)), e => e.scimType === 'invalidFilter');
  assert.throws(() => hit('active gt true'), e => e.scimType === 'invalidFilter');
  assert.deepEqual(simpleEquality(parseFilter('userName eq "A@b.c"')), { path: 'username', value: 'A@b.c' });
  assert.equal(simpleEquality(parseFilter('userName sw "A"')), null);
  assert.equal(simpleEquality(parseFilter('userName eq "a" and active eq true')), null);
});

test('patch paths parse attributes, sub-attributes, filters and extensions', () => {
  assert.deepEqual(parsePath('name.givenName', SCHEMAS), { extension: null, attr: 'name', filter: null, sub: 'givenName' });
  const work = parsePath('emails[type eq "work"].value', SCHEMAS);
  assert.equal(work.attr, 'emails');
  assert.equal(work.sub, 'value');
  assert.equal(work.filter.op, 'eq');
  assert.deepEqual(parsePath(`${ENTERPRISE}:manager`, SCHEMAS), { extension: ENTERPRISE, attr: 'manager', filter: null, sub: null });
  assert.equal(parsePath('members[value eq "a]b"]', GROUP_SCHEMAS).filter.value, 'a]b', 'a bracket inside a quoted value does not end the filter');
  for (const bad of ['', 'emails[type eq "work"', 'emails[type eq "work"]x', 'a.b.c']) assert.throws(() => parsePath(bad, SCHEMAS), e => e.scimType === 'invalidPath', bad);
});

test('Entra ID user patches apply as Entra sends them', () => {
  const off = patch(ana, [{ op: 'Replace', path: 'active', value: 'False' }]);
  assert.equal(off.active, 'False', 'the raw value is kept for the mapper, which reads it as false');
  const moved = patch(ana, [
    { op: 'Replace', path: 'emails[type eq "work"].value', value: 'ana.new@corp.test' },
    { op: 'Replace', path: 'name.familyName', value: 'Souza' },
    { op: 'Add', path: `${ENTERPRISE}:department`, value: 'Platform' },
    { op: 'Replace', path: `${ENTERPRISE}:manager`, value: { value: 'u7' } }
  ]);
  assert.equal(moved.emails[0].value, 'ana.new@corp.test');
  assert.equal(moved.emails[1].value, 'ana@home.test', 'only the matching element changes');
  assert.equal(moved.name.familyName, 'Souza');
  assert.equal(moved.name.givenName, 'Ana');
  assert.equal(moved[ENTERPRISE].department, 'Platform');
  assert.equal(moved[ENTERPRISE].manager.value, 'u7');
  assert.equal(ana.name.familyName, 'Lima', 'the original resource is never changed');
  const fresh = patch({ ...ana, emails: [] }, [{ op: 'Add', path: 'emails[type eq "work"].value', value: 'first@corp.test' }]);
  assert.deepEqual(fresh.emails, [{ type: 'work', value: 'first@corp.test' }], 'a missing element named by an equality filter is created');
});

test('Okta user patches without a path merge their values', () => {
  const off = patch(ana, [{ op: 'replace', value: { active: false } }]);
  assert.equal(off.active, false);
  const many = patch(ana, [{ op: 'replace', value: { displayName: 'A. Lima', 'name.givenName': 'Anna', id: 'hijack', meta: {}, [ENTERPRISE]: { division: 'R&D' } } }]);
  assert.equal(many.displayName, 'A. Lima');
  assert.equal(many.name.givenName, 'Anna');
  assert.equal(many.id, 'u1', 'read-only attributes in a value object are ignored');
  assert.equal(many[ENTERPRISE].division, 'R&D');
  assert.equal(many[ENTERPRISE].department, 'Research');
});

test('group membership patches from Okta and Entra add, remove and replace', () => {
  const group = { schemas: GROUP_SCHEMAS, id: 'g1', displayName: 'Engineering', members: [{ value: 'u1' }, { value: 'u2' }] };
  assert.deepEqual(patch(group, [{ op: 'Add', path: 'members', value: [{ value: 'u3' }, { value: 'u1' }] }], GROUP_SCHEMAS).members.map(m => m.value), ['u1', 'u2', 'u3'], 'adding is idempotent');
  assert.deepEqual(patch(group, [{ op: 'Remove', path: 'members', value: [{ value: 'u1' }] }], GROUP_SCHEMAS).members.map(m => m.value), ['u2'], 'Entra removes by value list');
  assert.deepEqual(patch(group, [{ op: 'remove', path: 'members[value eq "u2"]' }], GROUP_SCHEMAS).members.map(m => m.value), ['u1'], 'Okta removes by filter');
  assert.deepEqual(patch(group, [{ op: 'remove', path: 'members' }], GROUP_SCHEMAS).members, undefined, 'removing without a value clears the members');
  assert.deepEqual(patch(group, [{ op: 'replace', path: 'members', value: [{ value: 'u9' }] }], GROUP_SCHEMAS).members.map(m => m.value), ['u9']);
  const renamed = patch(group, [{ op: 'replace', value: { id: 'g1', displayName: 'Platform' } }], GROUP_SCHEMAS);
  assert.equal(renamed.displayName, 'Platform');
  assert.equal(patch(group, [{ op: 'remove', path: 'members[value eq "nobody"]' }], GROUP_SCHEMAS).members.length, 2, 'removing a member that is not there changes nothing');
});

test('patch requests that are malformed or touch read-only attributes are refused whole', () => {
  const refuses = (body, type) => assert.throws(() => applyPatch(ana, body, SCHEMAS), e => e.status === 400 && e.scimType === type);
  refuses({ Operations: [{ op: 'replace', path: 'displayName', value: 'x' }] }, 'invalidSyntax');
  refuses({ schemas: [PATCH_SCHEMA], Operations: [] }, 'invalidSyntax');
  refuses({ schemas: [PATCH_SCHEMA], Operations: [{ op: 'move', path: 'displayName' }] }, 'invalidSyntax');
  refuses({ schemas: [PATCH_SCHEMA], Operations: [{ op: 'remove' }] }, 'noTarget');
  refuses({ schemas: [PATCH_SCHEMA], Operations: [{ op: 'replace', path: 'id', value: 'x' }] }, 'mutability');
  refuses({ schemas: [PATCH_SCHEMA], Operations: [{ op: 'replace', path: 'emails[type sw "zz"].value', value: 'x' }] }, 'noTarget');
  refuses({ schemas: [PATCH_SCHEMA], Operations: Array.from({ length: 1001 }, () => ({ op: 'replace', path: 'displayName', value: 'x' })) }, 'invalidSyntax');
  const ops = [{ op: 'replace', path: 'displayName', value: 'Changed' }, { op: 'replace', path: 'meta', value: {} }];
  assert.throws(() => applyPatch(ana, { schemas: [PATCH_SCHEMA], Operations: ops }, SCHEMAS));
  assert.equal(ana.displayName, 'Ana Lima', 'a refused request leaves nothing half applied');
});

test('a sub-attribute after a bracketed filter compares only the matching elements', () => {
  assert.ok(hit('emails[type eq "work"].value co "corp"'));
  assert.ok(!hit('emails[type eq "home"].value co "corp"'));
  assert.ok(hit('emails[type eq "home"].value pr'));
  assert.throws(() => parseFilter('emails[type eq "work"].value'), e => e.scimType === 'invalidFilter');
});

test('every audit action falls into exactly one category', () => {
  const cases = {
    signin: ['auth.login', 'auth.login_fail', 'auth.logout', 'auth.mfa_fail', 'auth.sso_refused', 'auth.ldap_refused', 'auth.header_refused', 'account.password_change', 'account.2fa_enable', 'account.identity_unlink', 'account.sessions_revoke', 'user.mfa_reset', 'user.recover'],
    access: ['share.grant', 'share.revoke', 'group.members', 'group.nest', 'role.update', 'user.role', 'user.approve', 'user.decline', 'user.commands', 'user.disable', 'review.view'],
    provisioning: ['scim.user_create', 'scim.group_update', 'user.provision', 'user.register', 'user.delete', 'account.delete', 'auth.ldap_sync'],
    system: ['reply.failed'],
    administration: ['config.publish', 'model.update', 'auth.provider_create', 'auth.ldap_update', 'auth.scim_token_create', 'auth.mfa_policy', 'audit.export', 'mcp.policy', 'something.new', '', null]
  };
  for (const [category, actions] of Object.entries(cases)) {
    assert.ok(AUDIT_CATEGORIES.includes(category));
    for (const action of actions) assert.equal(auditCategory(action), category, String(action));
  }
  assert.equal(auditCategory('auth.login_failed_extra'), 'administration', 'names match whole, not by prefix');
  assert.deepEqual(['usage.claim', 'usage.reset', 'usage.gift'].map(auditCategory), ['access', 'administration', 'administration']);
});

test('adding a sign-in factor asks who it is, unless the sign-in is fresh', async () => {
  const { confirmIdentity } = await import('../routes/auth.js');
  const { hash } = await import('../auth.js');
  const user = person('user', { password_hash: await hash('right-password') });
  const ask = async (who, age, body = {}) => {
    let answer = null;
    const res = { status(code) { answer = { code }; return this; }, json(sent) { Object.assign(answer, sent); } };
    const ok = await confirmIdentity({ user: who, session: { auth_at: Date.now() - age }, body, headers: {} }, res);
    return ok || answer;
  };
  const old = 60 * 60 * 1000;
  assert.equal(await ask(user, 1000), true, 'just signed in');
  assert.deepEqual(await ask(user, old), { code: 401, error: 'Confirm that it is you to continue.', confirm: 'password' });
  assert.equal((await ask(user, old, { password: 'wrong' })).error, 'Password is incorrect.');
  assert.equal(await ask(user, old, { password: 'right-password' }), true);
  assert.match((await ask(person('user'), old)).error, /Sign in again/, 'an account without any proof signs in again');
});