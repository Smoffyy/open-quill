import { db, tx, uid, now, setSetting } from '../db.js';
import { authMiddleware } from '../auth.js';
import { logAudit } from '../lib/audit/audit.js';
import { purgeUser } from '../lib/chats/purge.js';
import { monthUsedByUser } from '../lib/members/budget.js';
import { requirePermission, requireAnyPermission, requireOwner } from '../lib/authz/middleware.js';
import { roleOf, isOwner, explain, ACTIVE, DISABLED } from '../lib/authz/effective.js';
import { canActOn, canAssign, isLastOwner } from '../lib/authz/rules.js';
import { announceWaiting, requestCode } from '../lib/members/waiting.js';
import { commandPolicy } from '../lib/authz/commands.js';
import { roleList, roleExists, isBuiltinRole, CUSTOM_MIN_RANK, CUSTOM_MAX_RANK, PENDING, OWNER, USER } from '../lib/authz/roles.js';
import { PERMISSIONS, MEMBER, cleanPermissions } from '../lib/authz/permissions.js';
import { setStatus, endActivity, accountChanged } from '../lib/authz/accounts.js';
import { broadcastAll, broadcastToUser } from '../lib/ws/index.js';
import { hasTotp, removeFactors } from '../lib/identity/mfa.js';

const OUTRANKED = 'You can only manage accounts below your own role.';
const LAST_OWNER = 'The organization needs at least one active owner.';
const PAGE_MAX = 200;

const lower = (v) => String(v || '').toLowerCase();
const BUILTIN_NAMES = new Set(['owner', 'admin', 'user', 'pending']);

function roleInput(b, existing) {
  const patch = {};
  if ('name' in b || !existing) {
    const name = String(b.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!name) return { error: 'Give the role a name.' };
    const key = name.toLowerCase();
    if (BUILTIN_NAMES.has(key) || db.roles.all().some(r => r.id !== existing?.id && lower(r.name) === key)) return { error: 'A role with that name already exists.' };
    patch.name = name;
  }
  if ('description' in b) patch.description = String(b.description ?? '').slice(0, 300);
  if ('rank' in b || !existing) {
    const rank = Number(b.rank);
    if (!Number.isInteger(rank) || rank < CUSTOM_MIN_RANK || rank > CUSTOM_MAX_RANK) return { error: 'Pick a rank between 11 and 99.' };
    patch.rank = rank;
  }
  if ('permissions' in b || !existing) Object.assign(patch, { permissions: cleanPermissions(b.permissions), preset: null });
  return { patch };
}

function refreshRole(roleId) {
  for (const u of db.users.all()) if (roleOf(u) === roleId) accountChanged(u.id);
}

function userRow(actor, u, spend, seen, roles) {
  const manage = canActOn(actor, u);
  return {
    id: u.id, email: u.email, displayName: u.display_name || (u.email || '').split('@')[0],
    role: roleOf(u), status: u.status === DISABLED ? DISABLED : ACTIVE, owner: isOwner(u), source: u.source || 'local',
    ...(roleOf(u) === PENDING ? { requestCode: requestCode(u) } : {}),
    runCommands: u.run_commands === 1, createdAt: u.created_at || 0, lastSeen: seen.get(u.id) || 0, twoFactor: hasTotp(u.id),
    budget: u.budget == null ? null : Number(u.budget), monthSpend: spend.get(u.id) || 0,
    manage, assignable: manage ? roles.filter(r => r !== roleOf(u) && canAssign(actor, u, r)) : []
  };
}

function matches(u, f) {
  if (f.q && !lower(u.email).includes(f.q) && !lower(u.display_name).includes(f.q)) return false;
  if (f.status && (u.status === DISABLED ? DISABLED : ACTIVE) !== f.status) return false;
  if (f.role && roleOf(u) !== f.role) return false;
  return true;
}

function loadTarget(req, res) {
  const u = db.users.byId(req.params.id);
  if (!u) { res.status(404).json({ error: 'not found' }); return null; }
  if (!canActOn(req.user, u)) { res.status(403).json({ error: OUTRANKED }); return null; }
  return u;
}

export default function registerPeopleRoutes(app) {
  const users = [authMiddleware, requirePermission('admin.users')];

  app.get('/api/admin/users', ...users, (req, res) => {
    const f = {
      q: lower(req.query.q).trim().slice(0, 120),
      status: req.query.status === DISABLED || req.query.status === ACTIVE ? req.query.status : '',
      role: typeof req.query.role === 'string' && roleExists(req.query.role) ? req.query.role : ''
    };
    const offset = Math.max(0, parseInt(req.query.offset) || 0);
    const limit = Math.min(PAGE_MAX, Math.max(1, parseInt(req.query.limit) || 50));
    const all = db.users.all();
    const hits = all.filter(u => matches(u, f))
      .sort((a, b) => (roleOf(b) === PENDING) - (roleOf(a) === PENDING) || (a.created_at || 0) - (b.created_at || 0));
    const spend = monthUsedByUser();
    const seen = db.sessions.lastSeenByUser();
    const roles = roleList().map(r => r.id);
    res.json({
      users: hits.slice(offset, offset + limit).map(u => userRow(req.user, u, spend, seen, roles)),
      total: hits.length, offset, commands: commandPolicy(),
      counts: {
        all: all.length,
        pending: db.users.waiting(),
        disabled: all.filter(u => u.status === DISABLED).length
      }
    });
  });

  app.patch('/api/admin/users/:id', ...users, (req, res) => {
    const u = loadTarget(req, res);
    if (!u) return;
    const b = req.body || {};
    const role = typeof b.role === 'string' ? b.role : null;
    const status = b.status === DISABLED || b.status === ACTIVE ? b.status : null;
    if (!role && !status) return res.status(400).json({ error: 'Nothing to change.' });
    if (role && !canAssign(req.user, u, role)) return res.status(403).json({ error: 'You can only grant roles below your own.' });
    const losesOwner = (role && role !== OWNER) || status === DISABLED;
    const result = tx(() => {
      const cur = db.users.byId(u.id);
      if (losesOwner && isLastOwner(cur)) return { error: LAST_OWNER };
      if (role && role !== roleOf(cur)) db.users.update(u.id, { role, ...(roleOf(cur) === PENDING ? { approved_by: req.user.id, approved_at: now() } : {}) });
      return { from: roleOf(cur), was: cur.status === DISABLED ? DISABLED : ACTIVE };
    });
    if (result.error) return res.status(409).json({ error: result.error });
    if (role && role !== result.from) logAudit(req, result.from === PENDING ? 'user.approve' : 'user.role', { type: 'user', id: u.id, meta: { email: u.email, from: result.from, to: role } });
    if (status && status !== result.was) {
      setStatus(db.users.byId(u.id), status);
      logAudit(req, status === DISABLED ? 'user.disable' : 'user.enable', { type: 'user', id: u.id, meta: { email: u.email } });
    }
    accountChanged(u.id);
    if (result.from === PENDING || role === PENDING) announceWaiting();
    res.json({ ok: true });
  });

  app.put('/api/admin/users/:id/commands', authMiddleware, requireOwner, (req, res) => {
    const u = loadTarget(req, res);
    if (!u) return;
    const allowed = req.body?.allowed === true;
    if (isOwner(u)) return res.status(400).json({ error: 'Owners can always run commands.' });
    if (allowed && commandPolicy() !== 'trusted') return res.status(409).json({ error: 'Set CODE_COMMANDS=trusted in the .env file and restart the server first.' });
    if (allowed && (roleOf(u) === PENDING || u.status === DISABLED)) return res.status(409).json({ error: 'Approve or enable this account first.' });
    db.users.update(u.id, { run_commands: allowed ? 1 : 0 });
    logAudit(req, 'user.commands', { type: 'user', id: u.id, meta: { email: u.email, allowed } });
    accountChanged(u.id);
    res.json({ ok: true });
  });

  app.delete('/api/admin/users/:id/sessions', ...users, (req, res) => {
    const u = loadTarget(req, res);
    if (!u) return;
    endActivity(u.id);
    logAudit(req, 'user.sessions_revoke', { type: 'user', id: u.id, meta: { email: u.email } });
    res.json({ ok: true });
  });

  app.post('/api/admin/users/:id/mfa-reset', ...users, (req, res) => {
    const u = loadTarget(req, res);
    if (!u) return;
    if (u.id === req.user.id) return res.status(403).json({ error: 'Turn off your own two-factor in Settings.' });
    if (!hasTotp(u.id)) return res.json({ ok: true });
    removeFactors(u.id);
    endActivity(u.id);
    logAudit(req, 'user.mfa_reset', { type: 'user', id: u.id, meta: { email: u.email } });
    res.json({ ok: true });
  });

  app.patch('/api/admin/users/:id/budget', ...users, (req, res) => {
    const u = db.users.byId(req.params.id);
    if (!u) return res.status(404).json({ error: 'not found' });
    if (u.id !== req.user.id && !canActOn(req.user, u)) return res.status(403).json({ error: OUTRANKED });
    const v = req.body?.budget;
    const patch = (v === null || v === '' || v === undefined) ? { budget: null } : { budget: Math.max(0, Number(v) || 0) };
    db.users.update(u.id, patch);
    logAudit(req, 'user.budget', { type: 'user', id: u.id, meta: { budget: patch.budget } });
    broadcastToUser(u.id, { type: 'usage_changed' });
    res.json({ ok: true, budget: patch.budget });
  });

  app.delete('/api/admin/users/:id', ...users, (req, res) => {
    const u = db.users.byId(req.params.id);
    if (!u) return res.json({ ok: true });
    if (u.id === req.user.id) return res.status(403).json({ error: 'You cannot remove your own account here.' });
    if (!canActOn(req.user, u)) return res.status(403).json({ error: OUTRANKED });
    if (isLastOwner(u)) return res.status(409).json({ error: LAST_OWNER });
    endActivity(u.id);
    purgeUser(u.id);
    if (roleOf(u) === PENDING) announceWaiting();
    logAudit(req, roleOf(u) === PENDING ? 'user.decline' : 'user.delete', { type: 'user', id: u.id, meta: { email: u.email } });
    res.json({ ok: true });
  });

  app.get('/api/admin/people', authMiddleware, requireAnyPermission('admin.users', 'admin.groups'), (req, res) => {
    const q = lower(req.query.q).trim().slice(0, 120);
    if (q.length < 1) return res.json({ people: [] });
    const people = db.users.all()
      .filter(u => lower(u.email).includes(q) || lower(u.display_name).includes(q))
      .slice(0, 20)
      .map(u => ({ id: u.id, email: u.email, displayName: u.display_name || (u.email || '').split('@')[0], role: roleOf(u) }));
    res.json({ people });
  });

  app.get('/api/admin/roles', authMiddleware, requireAnyPermission('admin.users', 'admin.groups'), (req, res) => {
    res.json({ roles: roleList(), permissions: PERMISSIONS.map(p => ({ id: p.id, tier: p.tier, category: p.category })) });
  });

  app.post('/api/admin/roles', authMiddleware, requireOwner, (req, res) => {
    const r = roleInput(req.body || {}, null);
    if (r.error) return res.status(400).json({ error: r.error });
    const role = db.roles.insert({ id: uid(), ...r.patch, created_at: now() });
    logAudit(req, 'role.create', { type: 'role', id: role.id, meta: { name: role.name, rank: role.rank } });
    res.json({ role: roleList().find(x => x.id === role.id), roles: roleList() });
  });

  app.patch('/api/admin/roles/:id', authMiddleware, requireOwner, (req, res) => {
    const cur = isBuiltinRole(req.params.id) ? null : db.roles.byId(req.params.id);
    if (!cur) return res.status(404).json({ error: 'not found' });
    const r = roleInput(req.body || {}, cur);
    if (r.error) return res.status(400).json({ error: r.error });
    db.roles.update(cur.id, r.patch);
    logAudit(req, 'role.update', { type: 'role', id: cur.id, meta: { name: r.patch.name || cur.name, fields: Object.keys(r.patch) } });
    refreshRole(cur.id);
    res.json({ roles: roleList() });
  });

  app.delete('/api/admin/roles/:id', authMiddleware, requireOwner, (req, res) => {
    const cur = isBuiltinRole(req.params.id) ? null : db.roles.byId(req.params.id);
    if (!cur) return res.status(404).json({ error: 'not found' });
    const moved = tx(() => {
      const holders = db.users.all().filter(u => roleOf(u) === cur.id);
      for (const u of holders) db.users.update(u.id, { role: USER });
      db.roles.removeById(cur.id);
      return holders;
    });
    for (const u of moved) accountChanged(u.id);
    logAudit(req, 'role.delete', { type: 'role', id: cur.id, meta: { name: cur.name, moved: moved.length } });
    res.json({ roles: roleList(), moved: moved.length });
  });

  app.get('/api/admin/users/:id/access', ...users, (req, res) => {
    const u = db.users.byId(req.params.id);
    if (!u) return res.status(404).json({ error: 'not found' });
    res.json({ ...explain(u), direct: db.groupMembers.directGroups(u.id) });
  });

  app.put('/api/admin/roles/user-baseline', authMiddleware, requirePermission('admin.groups'), (req, res) => {
    const list = cleanPermissions(req.body?.permissions, MEMBER);
    setSetting('auth_user_baseline', list);
    logAudit(req, 'role.baseline', { type: 'role', id: 'user', meta: { permissions: list.length } });
    broadcastAll({ type: 'account' });
    res.json({ roles: roleList() });
  });
}