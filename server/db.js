import fs from 'fs';
import crypto from 'crypto';
import Database from 'better-sqlite3-multiple-ciphers';
import { DATA_ROOT, dataPath } from './lib/dataroot.js';
import { migrate } from './db/schema.js';
import { makeCollection, bumpTable } from './db/collection.js';
import { BRAND_ICON_FIELDS, LEGACY_MARK_SET, MODEL_WEAVE, remapBrandPath, retireLegacyMark } from './lib/brand.js';
import { auditCategory } from './lib/auditcategory.js';

const DATA_DIR = DATA_ROOT;
fs.mkdirSync(DATA_DIR, { recursive: true });
const FILE = dataPath('data.db');
const KEYFILE = dataPath('.dbkey');

const HEX_KEY = /^[0-9a-fA-F]{64}$/;

function loadKey() {
  const env = process.env.DB_ENCRYPTION_KEY;
  if (env && env.trim()) return env.trim();
  try {
    const k = fs.readFileSync(KEYFILE, 'utf8').trim();
    if (k) return k;
  } catch (e) { if (e?.code !== 'ENOENT') throw e; }
  const k = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(KEYFILE, k, { mode: 0o600 });
  try { fs.chmodSync(KEYFILE, 0o600); } catch {}
  return k;
}

// The key ends up inside a PRAGMA string, so it is never interpolated raw. 64 hex
// characters are the raw-key blob literal SQLCipher wants (what this server generates);
// anything else is treated as a passphrase with its quotes doubled, so a stray ' in
// DB_ENCRYPTION_KEY cannot close the literal and be parsed as SQL.
function keyPragma(key) {
  if (HEX_KEY.test(key)) return `key="x'${key.toLowerCase()}'"`;
  return `key='${key.replace(/'/g, "''")}'`;
}

const KEY = loadKey();

export const deriveKey = (label) => Buffer.from(crypto.hkdfSync('sha256', Buffer.from(KEY), Buffer.alloc(0), Buffer.from('open-quill ' + label), 32));
const sdb = new Database(FILE);
try { fs.chmodSync(FILE, 0o600); } catch {}
sdb.pragma(`cipher='sqlcipher'`);
sdb.pragma(keyPragma(KEY));

try {
  sdb.prepare('SELECT count(*) FROM sqlite_master').get();
} catch (e) {
  throw new Error(`[db] Cannot open encrypted database (${e.message}). The encryption key does not match this data.db. Set DB_ENCRYPTION_KEY or restore the original server/.dbkey.`, { cause: e });
}

sdb.pragma('journal_mode = WAL');
sdb.pragma('synchronous = NORMAL');
sdb.pragma('foreign_keys = ON');

migrate(sdb);

const collection = (table) => makeCollection(sdb, table);

// Case-insensitive substring test done inside SQLite. SQLite's own LIKE and lower() fold
// ASCII only, so using them here would quietly stop matching "ДОМ" against "дом" the way
// the JavaScript scans these queries replaced always did. The needle is lowercased by the
// caller; only the haystack is folded per row.
sdb.function('oq_icontains', { deterministic: true }, (hay, needle) => {
  if (typeof hay !== 'string' || !hay || !needle) return 0;
  return hay.toLowerCase().includes(needle) ? 1 : 0;
});

sdb.function('oq_audit_category', { deterministic: true }, (action) => auditCategory(action));

export function tx(fn) { return sdb.transaction(fn)(); }

export const uid = () => crypto.randomUUID();
let lastTs = 0;
export const now = () => { const t = Date.now(); lastTs = t > lastTs ? t : lastTs + 1; return lastTs; };

const messagesCol = collection('messages');
const byChatStmt = sdb.prepare('SELECT data FROM messages WHERE chat_id=? ORDER BY created_at');
messagesCol.byChat = chatId => byChatStmt.all(chatId).map(r => JSON.parse(r.data));

// Search and preview read one extracted field per row instead of parsing the whole
// message. The scans these replaced built a full message graph for every chat the user
// owned, on every keystroke, and evicted the open chat's cached graph while doing it.
const searchStmt = sdb.prepare(`
  SELECT m.chat_id AS chatId, json_extract(m.data,'$.role') AS role, json_extract(m.data,'$.content') AS content
  FROM messages m JOIN chats c ON c.id = m.chat_id
  WHERE c.user_id = ?
    AND json_extract(m.data,'$.content') IS NOT NULL
    AND oq_icontains(json_extract(m.data,'$.content'), ?)
  ORDER BY m.created_at DESC
  LIMIT ?`);
messagesCol.searchForUser = (userId, needle, limit = 5000) => searchStmt.all(userId, needle, limit);

const lastUserStmt = sdb.prepare(`
  SELECT json_extract(data,'$.content') AS content
  FROM messages
  WHERE chat_id = ? AND json_extract(data,'$.role') = 'user'
    AND json_extract(data,'$.content') IS NOT NULL
  ORDER BY created_at DESC LIMIT 1`);
messagesCol.lastUserText = chatId => lastUserStmt.get(chatId)?.content || '';

const mentionStmt = sdb.prepare('SELECT 1 FROM messages WHERE instr(data, ?) > 0 LIMIT 1');
messagesCol.mentions = text => !!(text && mentionStmt.get(String(text)));
const mentionedInStmt = sdb.prepare('SELECT 1 FROM messages WHERE chat_id IN (SELECT value FROM json_each(?)) AND instr(data, ?) > 0 LIMIT 1');
messagesCol.mentionedIn = (chatIds, text) => !!mentionedInStmt.get(JSON.stringify(chatIds), String(text));
messagesCol.attachmentOwners = () => sdb.prepare("SELECT c.user_id AS user_id, json_extract(m.data,'$.attachments') AS attachments FROM messages m JOIN chats c ON c.id = m.chat_id WHERE json_array_length(json_extract(m.data,'$.attachments')) > 0").all();

const chatsCol = collection('chats');
const byUserStmt = sdb.prepare('SELECT data FROM chats WHERE user_id=?');
chatsCol.byUser = userId => byUserStmt.all(userId).map(r => JSON.parse(r.data));
const byUserRecentStmt = sdb.prepare('SELECT data FROM chats WHERE user_id=? ORDER BY updated_at DESC LIMIT ?');
chatsCol.recentByUser = (userId, limit) => byUserRecentStmt.all(userId, limit).map(r => JSON.parse(r.data));
const listByUserStmt = sdb.prepare(`
  SELECT id, updated_at,
    json_extract(data,'$.title') AS title, json_extract(data,'$.starred') AS starred,
    json_extract(data,'$.archived') AS archived, json_extract(data,'$.project_id') AS project_id,
    json_extract(data,'$.ended') AS ended, json_extract(data,'$.mode') AS mode,
    json_extract(data,'$.origin_project_id') AS origin_project_id,
    json_extract(data,'$.tags') AS tags, folder_id
  FROM chats WHERE user_id=? ORDER BY updated_at DESC`);
chatsCol.listByUser = userId => listByUserStmt.all(userId);
const projectCountsStmt = sdb.prepare(`
  SELECT json_extract(data,'$.project_id') AS project_id, count(*) AS n
  FROM chats WHERE user_id=? AND json_extract(data,'$.project_id') IS NOT NULL GROUP BY 1`);
chatsCol.projectCounts = userId => new Map(projectCountsStmt.all(userId).map(r => [r.project_id, r.n]));
const folderCountsStmt = sdb.prepare('SELECT folder_id, count(*) AS n FROM chats WHERE user_id=? AND folder_id IS NOT NULL GROUP BY 1');
chatsCol.folderCounts = userId => new Map(folderCountsStmt.all(userId).map(r => [r.folder_id, r.n]));
const byUserOldestStmt = sdb.prepare('SELECT data FROM chats WHERE user_id=? ORDER BY updated_at ASC');
chatsCol.oldestByUser = userId => byUserOldestStmt.all(userId).map(r => JSON.parse(r.data));

const usersCol = collection('users');
const byEmailStmt = sdb.prepare('SELECT data FROM users WHERE email IS ?');
usersCol.byEmail = email => { const r = byEmailStmt.get(email ?? null); return r ? JSON.parse(r.data) : undefined; };

const usageCol = collection('usage');
const usageByUserStmt = sdb.prepare('SELECT data FROM usage WHERE user_id=?');
usageCol.byUser = userId => usageByUserStmt.all(userId).map(r => JSON.parse(r.data));
const usageByUserSinceStmt = sdb.prepare('SELECT data FROM usage WHERE user_id=? AND created_at >= ?');
usageCol.byUserSince = (userId, since) => usageByUserSinceStmt.all(userId, since || 0).map(r => JSON.parse(r.data));
const usageSinceStmt = sdb.prepare('SELECT data FROM usage WHERE created_at >= ?');
usageCol.since = since => usageSinceStmt.all(since || 0).map(r => JSON.parse(r.data));
const usageNameStmt = sdb.prepare("SELECT json_extract(data,'$.model_name') AS name FROM usage WHERE model_id=? AND json_extract(data,'$.model_name') NOT IN ('', 'null') LIMIT 1");
usageCol.nameForModel = modelId => { const r = usageNameStmt.get(modelId); return (r && r.name) || ''; };
const usageSpendStmt = sdb.prepare("SELECT COALESCE(SUM(json_extract(data,'$.cost')), 0) AS cost FROM usage WHERE user_id=? AND created_at >= ?");
usageCol.spendSince = (userId, since) => { try { return Number(usageSpendStmt.get(userId, since)?.cost) || 0; } catch { return 0; } };
const usageSpendAllStmt = sdb.prepare("SELECT user_id, COALESCE(SUM(json_extract(data,'$.cost')), 0) AS cost FROM usage WHERE created_at >= ? GROUP BY user_id");
const USAGE_SUMS = `
  COUNT(*) AS count,
  COALESCE(SUM(json_extract(data,'$.prompt')), 0) AS prompt,
  COALESCE(SUM(json_extract(data,'$.completion')), 0) AS completion,
  COALESCE(SUM(json_extract(data,'$.cache_read')), 0) AS cached,
  COALESCE(SUM(json_extract(data,'$.cost')), 0) AS cost`;
const usageTotalsStmt = sdb.prepare(`
  SELECT ${USAGE_SUMS}, COUNT(DISTINCT COALESCE(user_id, 'unknown')) AS users
  FROM usage WHERE created_at >= ?`);
const usageByUserAggStmt = sdb.prepare(`
  SELECT user_id, ${USAGE_SUMS}
  FROM usage WHERE created_at >= ? GROUP BY user_id`);
const usageByModelAggStmt = sdb.prepare(`
  SELECT model_id, ${USAGE_SUMS},
    MAX(json_extract(data,'$.model_name')) AS model_name
  FROM usage WHERE created_at >= ? GROUP BY model_id`);
const usageByDayAggStmt = sdb.prepare(`
  SELECT strftime('%Y-%m-%d', created_at / 1000, 'unixepoch') AS day, ${USAGE_SUMS}
  FROM usage WHERE created_at >= ? GROUP BY day ORDER BY day`);
usageCol.report = (since) => {
  const from = since || 0;
  const t = usageTotalsStmt.get(from) || {};
  const num = (v) => Number(v) || 0;
  return {
    totals: { count: num(t.count), prompt: num(t.prompt), completion: num(t.completion), cached: num(t.cached), cost: num(t.cost), users: num(t.users) },
    byUser: usageByUserAggStmt.all(from).map(r => ({ userId: r.user_id || 'unknown', count: num(r.count), prompt: num(r.prompt), completion: num(r.completion), cost: num(r.cost) })),
    byModel: usageByModelAggStmt.all(from).map(r => ({ modelId: r.model_id || 'unknown', name: r.model_name || '', count: num(r.count), prompt: num(r.prompt), completion: num(r.completion), cost: num(r.cost) })),
    byDay: usageByDayAggStmt.all(from).map(r => ({ day: r.day, prompt: num(r.prompt), completion: num(r.completion), cost: num(r.cost) }))
  };
};
usageCol.spendSinceByUser = (since) => {
  const out = new Map();
  try { for (const r of usageSpendAllStmt.all(since)) out.set(r.user_id, Number(r.cost) || 0); } catch (e) { console.error('[db] could not total spend', e.message); }
  return out;
};

const sessionsCol = collection('sessions');
const sessionsByUserStmt = sdb.prepare('SELECT data FROM sessions WHERE user_id=? ORDER BY last_seen DESC');
sessionsCol.byUser = userId => sessionsByUserStmt.all(userId).map(r => JSON.parse(r.data));
const touchSessionStmt = sdb.prepare('UPDATE sessions SET last_seen=?, data=json_set(data,\'$.last_seen\',?) WHERE id=?');
sessionsCol.touch = (id, ts) => { try { touchSessionStmt.run(ts, ts, id); } catch {} };
const lastSeenStmt = sdb.prepare('SELECT user_id, MAX(last_seen) AS seen FROM sessions GROUP BY user_id');
sessionsCol.lastSeenByUser = () => new Map(lastSeenStmt.all().map(r => [r.user_id, r.seen || 0]));
const pruneSessionsStmt = sdb.prepare('DELETE FROM sessions WHERE last_seen < ?');
sessionsCol.prune = before => { try { const n = pruneSessionsStmt.run(before).changes; if (n) bumpTable('sessions'); return n; } catch { return 0; } };

const auditCol = collection('audit');
const auditRecentStmt = sdb.prepare('SELECT data FROM audit ORDER BY ts DESC LIMIT ? OFFSET ?');
auditCol.recent = (limit, offset) => auditRecentStmt.all(limit, offset).map(r => JSON.parse(r.data));
const auditPruneStmt = sdb.prepare('DELETE FROM audit WHERE ts < ?');
auditCol.prune = before => { try { return auditPruneStmt.run(before).changes; } catch { return 0; } };

// Filtering, counting and paging all happen in SQL. The admin panel used to pull every
// audit row into JavaScript — twice per request, once more for the export — and filter
// there, which grows without bound until the 120-day prune catches up.
const AUDIT_WHERE = `
  WHERE ts >= @since
    AND (@action = '' OR oq_icontains(json_extract(data,'$.action'), @action))
    AND (@actor  = '' OR oq_icontains(json_extract(data,'$.actor_email'), @actor))
    AND (@category = '' OR oq_audit_category(json_extract(data,'$.action')) = @category)`;
const auditQueryStmt = sdb.prepare(`SELECT data FROM audit ${AUDIT_WHERE} ORDER BY ts DESC LIMIT @limit OFFSET @offset`);
const auditCountStmt = sdb.prepare(`SELECT count(*) AS n FROM audit ${AUDIT_WHERE}`);
const auditActionsStmt = sdb.prepare(`SELECT DISTINCT json_extract(data,'$.action') AS action FROM audit WHERE action IS NOT NULL ORDER BY action`);
const auditAllStmt = sdb.prepare('SELECT data FROM audit ORDER BY ts DESC');
auditCol.query = (f) => auditQueryStmt.all(f).map(r => JSON.parse(r.data));
auditCol.countMatching = (f) => auditCountStmt.get(f).n;
auditCol.actions = () => auditActionsStmt.all().map(r => r.action).filter(Boolean);
auditCol.stream = function* () { for (const r of auditAllStmt.iterate()) yield JSON.parse(r.data); };

const feedbackCol = collection('feedback');
const feedbackRecentStmt = sdb.prepare('SELECT data FROM feedback ORDER BY ts DESC LIMIT ? OFFSET ?');
feedbackCol.recent = (limit, offset) => feedbackRecentStmt.all(limit, offset).map(r => JSON.parse(r.data));
const feedbackByMsgStmt = sdb.prepare("SELECT data FROM feedback WHERE json_extract(data,'$.message_id')=?");
feedbackCol.byMessage = mid => feedbackByMsgStmt.all(mid).map(r => JSON.parse(r.data));

const IS_SAFETY = `(COALESCE(json_extract(data,'$.kind'),'') = 'safety')`;
const feedbackPageStmt = sdb.prepare(`SELECT data FROM feedback WHERE ${IS_SAFETY} = @safety ORDER BY ts DESC LIMIT @limit OFFSET @offset`);
const feedbackCountStmt = sdb.prepare(`SELECT count(*) AS n FROM feedback WHERE ${IS_SAFETY} = @safety`);
const feedbackRatingStmt = sdb.prepare(`SELECT json_extract(data,'$.rating') AS rating, count(*) AS n FROM feedback WHERE ${IS_SAFETY} = 0 GROUP BY rating`);
feedbackCol.pageByKind = (safety, limit, offset) =>
  feedbackPageStmt.all({ safety: safety ? 1 : 0, limit, offset }).map(r => JSON.parse(r.data));
feedbackCol.countByKind = safety => feedbackCountStmt.get({ safety: safety ? 1 : 0 }).n;
feedbackCol.ratingCounts = () => {
  const out = { up: 0, down: 0 };
  for (const r of feedbackRatingStmt.all()) {
    if (r.rating === 1) out.up = r.n;
    else if (r.rating === -1) out.down = r.n;
  }
  return out;
};
const feedbackDeleteSafetyStmt = sdb.prepare(`DELETE FROM feedback WHERE ${IS_SAFETY}`);
feedbackCol.clearSafety = () => { feedbackDeleteSafetyStmt.run(); bumpTable('feedback'); };

const toolStatsCol = collection('toolstats');
const toolStatsPruneStmt = sdb.prepare('DELETE FROM toolstats WHERE ts < ?');
toolStatsCol.prune = before => { try { return toolStatsPruneStmt.run(before).changes; } catch { return 0; } };
const toolStatsClearStmt = sdb.prepare('DELETE FROM toolstats');
toolStatsCol.clear = () => { try { toolStatsClearStmt.run(); } catch {} };

const projectsCol = collection('projects');
const projectsByUserStmt = sdb.prepare('SELECT data FROM projects WHERE user_id=? ORDER BY updated_at DESC');
projectsCol.byUser = userId => projectsByUserStmt.all(userId).map(r => JSON.parse(r.data));

const skillsCol = collection('skills');
const skillsByUserStmt = sdb.prepare('SELECT data FROM skills WHERE user_id=? ORDER BY name ASC');
const skillNameStmt = sdb.prepare('SELECT data FROM skills WHERE user_id=? AND name=? LIMIT 1');
skillsCol.byUser = userId => skillsByUserStmt.all(userId).map(r => JSON.parse(r.data));
skillsCol.byName = (userId, name) => { const r = skillNameStmt.get(userId, name); return r ? JSON.parse(r.data) : undefined; };

const tasksCol = collection('tasks');
const tasksByUserStmt = sdb.prepare('SELECT data FROM tasks WHERE user_id=? ORDER BY next_run>0 DESC, next_run ASC, created_at DESC');
const tasksDueStmt = sdb.prepare('SELECT data FROM tasks WHERE next_run>0 AND next_run<=? ORDER BY next_run ASC LIMIT ?');
tasksCol.byUser = userId => tasksByUserStmt.all(userId).map(r => JSON.parse(r.data));
tasksCol.due = (at, limit) => tasksDueStmt.all(at, limit || 20).map(r => JSON.parse(r.data));

const releasesCol = collection('releases');
const releaseHeadStmt = sdb.prepare('SELECT data FROM releases ORDER BY version DESC LIMIT 1');
const releaseByVersionStmt = sdb.prepare('SELECT data FROM releases WHERE version=?');
const releasePageStmt = sdb.prepare("SELECT json_remove(data,'$.snapshot') AS data FROM releases ORDER BY version DESC LIMIT ? OFFSET ?");
const releaseCountStmt = sdb.prepare('SELECT count(*) AS n FROM releases');
const releasePruneStmt = sdb.prepare('DELETE FROM releases WHERE version <= ?');
releasesCol.head = () => { const r = releaseHeadStmt.get(); return r ? JSON.parse(r.data) : null; };
releasesCol.byVersion = v => { const r = releaseByVersionStmt.get(Number(v) || 0); return r ? JSON.parse(r.data) : null; };
releasesCol.page = (limit, offset) => releasePageStmt.all(limit, offset).map(r => JSON.parse(r.data));
releasesCol.total = () => releaseCountStmt.get().n;
releasesCol.pruneThrough = v => { try { const n = releasePruneStmt.run(v).changes; if (n) bumpTable('releases'); return n; } catch { return 0; } };

const evalVersionsCol = collection('eval_versions');
const evalVersionListStmt = sdb.prepare("SELECT json_remove(data,'$.cases') AS data FROM eval_versions WHERE collection_id=? ORDER BY version DESC");
const evalVersionGetStmt = sdb.prepare('SELECT data FROM eval_versions WHERE collection_id=? AND version=?');
const evalVersionPruneStmt = sdb.prepare('DELETE FROM eval_versions WHERE collection_id=? AND version<=?');
evalVersionsCol.list = cid => evalVersionListStmt.all(cid).map(r => JSON.parse(r.data));
evalVersionsCol.get = (cid, v) => { const r = evalVersionGetStmt.get(cid, Number(v) || 0); return r ? JSON.parse(r.data) : null; };
evalVersionsCol.pruneThrough = (cid, v) => { evalVersionPruneStmt.run(cid, v); bumpTable('eval_versions'); };

const evalRunsCol = collection('eval_runs');
const evalRunListStmt = sdb.prepare("SELECT json_remove(data,'$.results') AS data FROM eval_runs ORDER BY created_at DESC LIMIT ?");
const evalRunPruneStmt = sdb.prepare('DELETE FROM eval_runs WHERE collection_id=? AND id NOT IN (SELECT id FROM eval_runs WHERE collection_id=? ORDER BY created_at DESC LIMIT ?)');
evalRunsCol.recent = limit => evalRunListStmt.all(limit).map(r => JSON.parse(r.data));
evalRunsCol.keepLatest = (cid, n) => { evalRunPruneStmt.run(cid, cid, n); bumpTable('eval_runs'); };

const qualityCol = collection('quality_checks');
const QUALITY_WHERE = `WHERE ts >= @since AND (@criterion = '' OR criterion_id = @criterion) AND (@verdict = '' OR verdict = @verdict)`;
const qualityPageStmt = sdb.prepare(`SELECT data FROM quality_checks ${QUALITY_WHERE} ORDER BY ts DESC LIMIT @limit OFFSET @offset`);
const qualityCountStmt = sdb.prepare(`SELECT count(*) AS n FROM quality_checks ${QUALITY_WHERE}`);
const qualityTallyStmt = sdb.prepare('SELECT criterion_id AS criterion, verdict, count(*) AS n FROM quality_checks WHERE ts >= ? GROUP BY criterion_id, verdict');
const qualityDailyStmt = sdb.prepare('SELECT criterion_id AS criterion, verdict, CAST(ts / 86400000 AS INTEGER) AS day, count(*) AS n FROM quality_checks WHERE ts >= ? GROUP BY criterion_id, verdict, day ORDER BY day');
const qualityRecurringStmt = sdb.prepare("SELECT criterion_id AS criterion, json_extract(data,'$.model_name') AS model, count(*) AS n FROM quality_checks WHERE ts >= ? AND verdict = 'fail' GROUP BY criterion_id, model ORDER BY n DESC LIMIT 20");
qualityCol.page = f => qualityPageStmt.all(f).map(r => JSON.parse(r.data));
qualityCol.countMatching = f => qualityCountStmt.get(f).n;
qualityCol.tally = since => qualityTallyStmt.all(since);
qualityCol.daily = since => qualityDailyStmt.all(since);
qualityCol.recurring = since => qualityRecurringStmt.all(since);
const qualityFlaggedChatStmt = sdb.prepare("SELECT 1 AS hit FROM quality_checks WHERE chat_id = ? AND verdict = 'fail' LIMIT 1");
const qualityFlaggedMessageStmt = sdb.prepare("SELECT 1 AS hit FROM quality_checks WHERE json_extract(data,'$.message_id') = ? AND verdict = 'fail' LIMIT 1");
const qualityByMessageStmt = sdb.prepare("SELECT data FROM quality_checks WHERE json_extract(data,'$.message_id') = ?");
qualityCol.flaggedChat = chatId => !!qualityFlaggedChatStmt.get(chatId);
qualityCol.flaggedMessage = mid => !!qualityFlaggedMessageStmt.get(mid);
qualityCol.byMessage = mid => qualityByMessageStmt.all(mid).map(r => JSON.parse(r.data));
const feedbackRatedChatStmt = sdb.prepare(`SELECT 1 AS hit FROM feedback WHERE json_extract(data,'$.chat_id') = ? AND ${IS_SAFETY} = 0 LIMIT 1`);
feedbackCol.ratedChat = chatId => !!feedbackRatedChatStmt.get(chatId);

const groupsCol = collection('user_groups');
const groupMembersCol = collection('group_members');
const directGroupsStmt = sdb.prepare("SELECT group_id FROM group_members WHERE member_type='user' AND member_id=?");
const groupLinksStmt = sdb.prepare("SELECT group_id, member_id FROM group_members WHERE member_type='group'");
const groupUsersStmt = sdb.prepare("SELECT member_id FROM group_members WHERE group_id=? AND member_type='user'");
const groupCountsStmt = sdb.prepare('SELECT group_id, member_type, count(*) AS n FROM group_members GROUP BY group_id, member_type');
const groupLinkStmt = sdb.prepare('SELECT data FROM group_members WHERE group_id=? AND member_type=? AND member_id=?');
const dropMemberStmt = sdb.prepare('DELETE FROM group_members WHERE member_type=? AND member_id=?');
groupMembersCol.directGroups = userId => directGroupsStmt.all(userId).map(r => r.group_id);
groupMembersCol.groupLinks = () => groupLinksStmt.all();
groupMembersCol.usersOf = groupId => groupUsersStmt.all(groupId).map(r => r.member_id);
groupMembersCol.counts = () => groupCountsStmt.all();
groupMembersCol.link = (groupId, type, memberId) => { const r = groupLinkStmt.get(groupId, type, memberId); return r ? JSON.parse(r.data) : null; };
groupMembersCol.dropMember = (type, memberId) => { if (dropMemberStmt.run(type, memberId).changes) bumpTable('group_members'); };

const aclCol = collection('acl');
const aclForResourceStmt = sdb.prepare('SELECT data FROM acl WHERE resource_type=? AND resource_id=?');
const aclEntryStmt = sdb.prepare('SELECT data FROM acl WHERE resource_type=? AND resource_id=? AND principal_type=? AND principal_id=?');
const aclSharedStmt = sdb.prepare("SELECT resource_id, level FROM acl WHERE resource_type=? AND ((principal_type='user' AND principal_id=?) OR (principal_type='group' AND principal_id IN (SELECT value FROM json_each(?))))");
const aclDropResourceStmt = sdb.prepare('DELETE FROM acl WHERE resource_type=? AND resource_id=?');
aclCol.forResource = (type, id) => aclForResourceStmt.all(type, id).map(r => JSON.parse(r.data));
aclCol.entry = (type, id, principalType, principalId) => { const r = aclEntryStmt.get(type, id, principalType, principalId); return r ? JSON.parse(r.data) : null; };
aclCol.sharedWith = (type, userId, groupIds) => aclSharedStmt.all(type, userId, JSON.stringify(groupIds));
aclCol.dropResource = (type, id) => { if (aclDropResourceStmt.run(type, id).changes) bumpTable('acl'); };
const aclPruneStmts = [
  "DELETE FROM acl WHERE resource_type='project' AND resource_id NOT IN (SELECT id FROM projects)",
  "DELETE FROM acl WHERE resource_type='chat' AND resource_id NOT IN (SELECT id FROM chats)",
  "DELETE FROM acl WHERE resource_type='skill' AND resource_id NOT IN (SELECT id FROM skills)",
  "DELETE FROM acl WHERE principal_type='user' AND principal_id NOT IN (SELECT id FROM users)",
  "DELETE FROM acl WHERE principal_type='group' AND principal_id NOT IN (SELECT id FROM user_groups)"
].map(s => sdb.prepare(s));
aclCol.prune = () => { if (aclPruneStmts.reduce((n, s) => n + s.run().changes, 0)) bumpTable('acl'); };
const identitiesCol = collection('identities');
const identityStmt = sdb.prepare('SELECT data FROM identities WHERE provider_id=? AND subject=?');
identitiesCol.find = (providerId, subject) => { const r = identityStmt.get(String(providerId), String(subject)); return r ? JSON.parse(r.data) : null; };
const scimTokensCol = collection('scim_tokens');
const scimTokenStmt = sdb.prepare('SELECT data FROM scim_tokens WHERE hash = ?');
scimTokensCol.byHash = hash => { const r = scimTokenStmt.get(String(hash)); return r ? JSON.parse(r.data) : null; };
const scimNameStmt = sdb.prepare("SELECT data FROM users WHERE lower(json_extract(data,'$.scim.user_name')) = lower(?)");
usersCol.byScimName = name => scimNameStmt.all(String(name)).map(r => JSON.parse(r.data));
const externalIdStmt = sdb.prepare("SELECT data FROM users WHERE json_extract(data,'$.external_id') = ?");
usersCol.byExternalId = id => externalIdStmt.all(String(id)).map(r => JSON.parse(r.data));
const bySourceStmt = sdb.prepare("SELECT data FROM users WHERE json_extract(data,'$.source') = ? ORDER BY created_at, id");
usersCol.bySource = source => bySourceStmt.all(String(source)).map(r => JSON.parse(r.data));

const chatsByProjectStmt = sdb.prepare("SELECT data FROM chats WHERE json_extract(data,'$.project_id') = ? OR json_extract(data,'$.origin_project_id') = ?");
chatsCol.byProject = projectId => chatsByProjectStmt.all(projectId, projectId).map(r => JSON.parse(r.data));
chatsCol.withPins = () => sdb.prepare("SELECT data FROM chats WHERE json_array_length(json_extract(data,'$.pinned_files')) > 0").all().map(r => JSON.parse(r.data));

const repliesBetweenStmt = sdb.prepare("SELECT data FROM messages WHERE created_at >= ? AND created_at <= ? AND json_extract(data,'$.role') = 'assistant' ORDER BY created_at DESC LIMIT ?");
messagesCol.repliesBetween = (from, to, limit) => repliesBetweenStmt.all(from, to, limit).map(r => JSON.parse(r.data));

const foldersCol = collection('folders');
const reorderFolders = sdb.transaction((ids) => { ids.forEach((id, i) => foldersCol.update(id, { sort_order: i })); });
foldersCol.reorder = ids => reorderFolders(ids);

export const db = {
  users: usersCol,
  chats: chatsCol,
  messages: messagesCol,
  models: collection('models'),
  folders: foldersCol,
  usage: usageCol,
  sessions: sessionsCol,
  audit: auditCol,
  projects: projectsCol,
  feedback: feedbackCol,
  toolStats: toolStatsCol,
  tasks: tasksCol,
  skills: skillsCol,
  releases: releasesCol,
  draftEdits: collection('draft_edits'),
  evalCollections: collection('eval_collections'),
  evalVersions: evalVersionsCol,
  evalRuns: evalRunsCol,
  qualityChecks: qualityCol,
  roles: collection('roles'),
  groups: groupsCol,
  groupMembers: groupMembersCol,
  acl: aclCol,
  uploads: collection('uploads'),
  mfaFactors: collection('mfa_factors'),
  identities: identitiesCol,
  scimTokens: scimTokensCol
};

const sGet = sdb.prepare('SELECT value FROM settings WHERE key=?');
const sSet = sdb.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
const sDel = sdb.prepare('DELETE FROM settings WHERE key=?');
const sKeys = sdb.prepare('SELECT key FROM settings WHERE key LIKE ?');

const settingsCache = new Map();
let settingsRev = 0;

export const settingsVersion = () => settingsRev;

export function getSetting(key, fallback = null) {
  if (settingsCache.has(key)) {
    const hit = settingsCache.get(key);
    return hit === undefined ? fallback : hit;
  }
  const r = sGet.get(key);
  let val;
  if (!r) val = undefined;
  else { try { val = JSON.parse(r.value); } catch { val = undefined; } }
  settingsCache.set(key, val);
  return val === undefined ? fallback : val;
}

export function setSetting(key, value) {
  sSet.run(key, JSON.stringify(value));
  settingsCache.set(key, value);
  settingsRev++;
}

export function delSetting(key) {
  sDel.run(key);
  settingsCache.delete(key);
  settingsRev++;
}

export function settingKeysWithPrefix(prefix) {
  return sKeys.all(prefix + '%').map(r => r.key);
}

function checkpoint() { try { sdb.pragma('wal_checkpoint(TRUNCATE)'); } catch (e) { console.error('[db] checkpoint failed', e.message); } }

export function closeDb() {
  if (!sdb.open) return;
  checkpoint();
  sdb.close();
}

const shutdownHooks = [];

export function onShutdown(fn) { shutdownHooks.push(fn); }

process.on('exit', () => {
  for (const fn of shutdownHooks) { try { fn(); } catch (e) { console.error('[db] shutdown hook failed', e.message); } }
  checkpoint();
});
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) {
  process.on(signal, () => { checkpoint(); process.exit(0); });
}

if (!getSetting('seeded')) {
  setSetting('api_base_url', 'http://localhost:9931');
  setSetting('api_key', '');
  const pid = uid();
  setSetting('providers', [{ id: pid, name: 'llama.cpp', type: 'llamacpp', base_url: 'http://localhost:9931', api_key: '' }]);
  setSetting('seeded', '1');
}

if (!getSetting('brand_paths_v2')) {
  for (const m of db.models.all()) {
    const patch = {};
    for (const f of BRAND_ICON_FIELDS) {
      const next = remapBrandPath(m[f]);
      if (next !== m[f]) patch[f] = next;
    }
    if (Object.keys(patch).length) db.models.update(m.id, patch);
  }
  const icon = getSetting('app_icon', '');
  if (icon && remapBrandPath(icon) !== icon) setSetting('app_icon', remapBrandPath(icon));
  setSetting('brand_paths_v2', '1');
}

if (!getSetting('model_weave_v1')) {
  for (const m of db.models.all()) {
    if (m.static_icon === LEGACY_MARK_SET[0] && m.generating_icon === LEGACY_MARK_SET[1] && m.thinking_icon === LEGACY_MARK_SET[2]) {
      db.models.update(m.id, { static_icon: MODEL_WEAVE, generating_icon: MODEL_WEAVE, thinking_icon: MODEL_WEAVE });
    }
  }
  setSetting('model_weave_v1', '1');
}

if (!getSetting('legacy_mark_v1')) {
  for (const m of db.models.all()) {
    const patch = {};
    for (const f of BRAND_ICON_FIELDS) {
      const next = retireLegacyMark(m[f]);
      if (next !== m[f]) patch[f] = next;
    }
    if (Object.keys(patch).length) db.models.update(m.id, patch);
  }
  if (LEGACY_MARK_SET.includes(getSetting('app_icon', ''))) setSetting('app_icon', '');
  setSetting('legacy_mark_v1', '1');
}

export default db;