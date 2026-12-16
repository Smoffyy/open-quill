import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRoute, shouldResetPath, pathForChat, pathForProject, pathForLibrary, pathForCode, pathForAdmin, parseOverlay, hashForSettings, hashForDoc, hashForOverlay, isCodeView, LIBRARY_PAGES, SETTINGS_TABS, DOC_PAGES, HOME_PATH, CODE_HOME_PATH, homePath } from '../src/lib/route.js';

test('parseRoute reads each screen off the path', () => {
  assert.deepEqual(parseRoute('/'), { view: 'home' });
  assert.deepEqual(parseRoute('/projects'), { view: 'projects', id: null });
  assert.deepEqual(parseRoute('/project/abc'), { view: 'project', id: 'abc' });
  assert.deepEqual(parseRoute('/chat/xyz'), { view: 'chat', id: 'xyz' });
});

test('parseRoute sends a member away from the admin-only screens', () => {
  assert.deepEqual(parseRoute('/admin', { admin: true }), { view: 'admin' });
  assert.deepEqual(parseRoute('/admin'), { view: 'home', replace: '/' });
  assert.deepEqual(parseRoute('/playground'), { view: 'home', replace: '/' });
  assert.deepEqual(parseRoute('/playground', { admin: true }), { view: 'home', replace: '/' }, 'the panel alone does not open the playground');
  assert.deepEqual(parseRoute('/playground', { admin: true, playground: true }), { view: 'playground' });
});

test('parseRoute decodes an id and survives a malformed one', () => {
  assert.equal(parseRoute('/chat/a%20b').id, 'a b');
  assert.equal(parseRoute('/chat/100%').id, '100%', 'a stray percent is kept, not thrown on');
});

test('parseRoute does not mistake a lookalike path for a screen', () => {
  assert.deepEqual(parseRoute('/administrator'), { view: 'notfound' });
  assert.deepEqual(parseRoute('/chatter'), { view: 'notfound' });
  assert.deepEqual(parseRoute(''), { view: 'home' });
  assert.deepEqual(parseRoute(null), { view: 'home' });
});

test('parseRoute answers notfound for a path no screen claims', () => {
  assert.deepEqual(parseRoute('/nope'), { view: 'notfound' });
  assert.deepEqual(parseRoute('/chat'), { view: 'notfound' }, 'a chat needs an id');
  assert.deepEqual(parseRoute('/project'), { view: 'notfound' });
  assert.deepEqual(parseRoute('/admin', { admin: true }), { view: 'admin' }, 'a real screen still wins');
});

test('shouldResetPath only claims the paths its own screen owns', () => {
  assert.equal(shouldResetPath('admin', '/admin'), true);
  assert.equal(shouldResetPath('admin', '/chat/x'), false, 'user navigated away, leave the URL alone');
  assert.equal(shouldResetPath('projects', '/project/a'), true);
  assert.equal(shouldResetPath('projects', '/projects'), true);
  assert.equal(shouldResetPath('home', '/'), false);
});

test('path builders round-trip through parseRoute', () => {
  assert.equal(parseRoute(pathForChat('c1')).id, 'c1');
  assert.equal(parseRoute(pathForProject('p1')).id, 'p1');
  assert.deepEqual(parseRoute(pathForProject(null)), { view: 'projects', id: null });
  for (const page of LIBRARY_PAGES) assert.deepEqual(parseRoute(pathForLibrary(page)), { view: page });
});

test('the artifacts and scheduled pages have their own addresses', () => {
  assert.deepEqual(parseRoute('/artifacts'), { view: 'artifacts' });
  assert.deepEqual(parseRoute('/scheduled/'), { view: 'scheduled' });
  assert.deepEqual(parseRoute('/artifacts/x'), { view: 'notfound' }, 'no sub-pages exist');
  assert.equal(pathForLibrary('elsewhere'), '/');
  assert.equal(shouldResetPath('artifacts', '/artifacts'), true);
  assert.equal(shouldResetPath('scheduled', '/chat/x'), false);
});

test('all chats and all sessions have their own addresses', () => {
  assert.deepEqual(parseRoute('/chats'), { view: 'chats' });
  assert.deepEqual(parseRoute('/sessions/'), { view: 'sessions' });
  assert.deepEqual(parseRoute('/chats/x'), { view: 'notfound' });
  assert.equal(pathForLibrary('sessions'), '/sessions');
  assert.equal(shouldResetPath('chats', '/chats'), true);
  assert.equal(isCodeView('sessions'), true, 'the sessions page belongs to Code');
  assert.equal(isCodeView('code'), true);
  assert.equal(isCodeView('chats'), false);
});

test('the code screens have their own addresses', () => {
  assert.deepEqual(parseRoute('/code'), { view: 'code', id: null });
  assert.deepEqual(parseRoute('/code/new'), { view: 'code', id: null });
  assert.deepEqual(parseRoute('/code/'), { view: 'code', id: null });
  assert.deepEqual(parseRoute('/code/abc'), { view: 'code', id: 'abc' });
  assert.equal(pathForCode('abc'), '/code/abc');
  assert.equal(pathForCode(null), '/code/new');
  assert.equal(homePath(true), CODE_HOME_PATH);
  assert.equal(homePath(false), HOME_PATH);
  assert.deepEqual(parseRoute('/codes'), { view: 'notfound' });
});

test('each admin section has its own address', () => {
  assert.deepEqual(parseRoute('/admin/models', { admin: true }), { view: 'admin', section: 'models' });
  assert.deepEqual(parseRoute('/admin/models/', { admin: true }), { view: 'admin', section: 'models' });
  assert.deepEqual(parseRoute('/admin/models'), { view: 'home', replace: '/' }, 'a member is still sent home');
  assert.equal(pathForAdmin('usage'), '/admin/usage');
  assert.equal(pathForAdmin(), '/admin');
  assert.equal(shouldResetPath('admin', '/admin/usage'), true);
});

test('every settings tab has its own hash', () => {
  for (const tab of SETTINGS_TABS) assert.deepEqual(parseOverlay(hashForSettings(tab)), { settings: tab });
  assert.deepEqual(parseOverlay('#settings'), { settings: 'general' });
  assert.equal(parseOverlay('#settings/nope'), null);
  assert.equal(parseOverlay('#settings/general/x'), null);
});

test('the credits, licence, privacy and changelog dialogs have their own hash', () => {
  for (const name of DOC_PAGES) assert.deepEqual(parseOverlay(hashForDoc(name)), { doc: name });
  assert.equal(hashForDoc('elsewhere'), '');
  assert.equal(parseOverlay('#elsewhere'), null);
  assert.equal(parseOverlay(''), null);
});

test('hashForOverlay is the inverse of parseOverlay', () => {
  assert.equal(hashForOverlay({ settings: 'security' }), '#settings/security');
  assert.equal(hashForOverlay({ doc: 'changelog' }), '#changelog');
  assert.equal(hashForOverlay({}), '');
  assert.deepEqual(parseOverlay(hashForOverlay({ settings: 'mcp' })), { settings: 'mcp' });
});

test('the old settings and document paths redirect onto the hash', () => {
  assert.deepEqual(parseRoute('/settings/security'), { view: 'home', replace: '/new#settings/security' });
  assert.deepEqual(parseRoute('/settings'), { view: 'home', replace: '/new#settings/general' });
  assert.deepEqual(parseRoute('/changelog'), { view: 'home', replace: '/new#changelog' });
  assert.deepEqual(parseRoute('/settings/nope'), { view: 'notfound' });
  assert.deepEqual(parseRoute('/credits/x'), { view: 'notfound' });
});

test('a new chat lives at /new', () => {
  assert.deepEqual(parseRoute('/new'), { view: 'home' });
  assert.deepEqual(parseRoute('/new/'), { view: 'home' });
  assert.deepEqual(parseRoute(HOME_PATH), { view: 'home' });
  assert.deepEqual(parseRoute('/newer'), { view: 'notfound' });
});

test('an admin model has its own address', () => {
  assert.deepEqual(parseRoute('/admin/models/gpt%204', { admin: true }), { view: 'admin', section: 'models', id: 'gpt 4' });
  assert.deepEqual(parseRoute('/admin/models', { admin: true }), { view: 'admin', section: 'models' });
  assert.equal(pathForAdmin('models', 'a b'), '/admin/models/a%20b');
  assert.equal(pathForAdmin('models'), '/admin/models');
  assert.deepEqual(parseRoute(pathForAdmin('models', 'x/y'), { admin: true }), { view: 'admin', section: 'models', id: 'x/y' });
});