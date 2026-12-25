import { db, uid, now, getSetting } from '../../db.js';
import { resolveModel, resolveModelOrDefault } from '../catalog/models.js';
import { applyKwargs } from '../catalog/kwargs.js';
import { modelWithinLimit } from '../members/budget.js';
import { screenPrompt, blockedMessage } from '../prompt/safety.js';
import { runQueued } from '../core/queue.js';
import { ensureChain } from '../chats/tree.js';
import { isRouter, resolveRouted } from '../catalog/router.js';
import { isDue, nextRun } from './tasks.js';
import { webSearchAvailable } from '../../tools/websearch.js';
import { runCompletion } from '../ws/turn.js';
import { can } from '../authz/effective.js';
import * as live from '../ws/live.js';

const POLL_MS = 30000;

async function runTask(user, task, turn) {
  const verdict = await screenPrompt(user, task.prompt, task.model_id);
  if (verdict.allowed) return runCompletion(turn);
  const chatId = turn.chat.id;
  const failure = { error: blockedMessage(verdict) };
  db.messages.update(db.chats.byId(chatId)?.active_leaf, { failure });
  live.sendLive(user.id, { type: 'error', chatId, ...failure });
  live.sendLive(user.id, { type: 'done', chatId });
}

export function fireTask(task) {
  const user = db.users.byId(task.user_id);
  if (!user) return { error: 'The task owner no longer exists.' };
  if (!can(user, 'tasks.schedule') || !can(user, 'chats.create')) return { error: 'The task owner is not allowed to run scheduled tasks.' };
  if (task.last_chat_id && live.activeTurn(task.last_chat_id)) return { error: 'This task is still running from last time.' };

  let baseModel = resolveModelOrDefault(task.model_id, user);
  if (!baseModel) return { error: 'No model is available to run this task.' };
  if (isRouter(baseModel)) {
    const probe = [{ role: 'user', content: task.prompt || '' }];
    const r = resolveRouted(baseModel, probe, [], (id) => resolveModel(id, user));
    if (!r.model) return { error: (r.routed && r.routed.error) || 'This router could not pick a model.' };
    baseModel = r.model;
  }
  baseModel = modelWithinLimit(user, baseModel);
  if (!baseModel) return { error: 'The usage limit has been reached.' };
  if (baseModel.unavailable && !can(user, 'models.unavailable')) return { error: baseModel.unavailable_reason || 'This model is currently unavailable.' };

  const model = applyKwargs(baseModel, {}, can(user, 'chats.advanced'));
  const webSearchOn = !!task.web_search && webSearchAvailable() && model.web_search_allowed !== 0;
  const at = now();
  const previous = task.reuse_chat && task.last_chat_id ? db.chats.byId(task.last_chat_id) : null;
  const reused = previous && previous.user_id === user.id && !previous.ended && !previous.archived ? ensureChain(previous.id) : null;
  const chat = reused || db.chats.insert({
    id: uid(), user_id: user.id, project_id: null, title: (task.title || 'Scheduled task').slice(0, 120),
    starred: 0, sandbox: 0, created_at: at, updated_at: at
  });
  const umid = uid();
  db.messages.insert({ id: umid, chat_id: chat.id, role: 'user', content: task.prompt || '', reasoning: '', model_id: null, attachments: [], parent_id: reused?.active_leaf || null, created_at: at });
  db.chats.update(chat.id, { active_leaf: umid, updated_at: at });
  ensureChain(chat.id);

  live.sendLive(user.id, { type: 'task_started', chatId: chat.id, taskId: task.id, title: chat.title });

  live.beginTurn(user.id, chat.id, model.id);
  const queueOn = getSetting('model_queue', '0') === '1';
  runQueued(queueOn, model.id, () => live.sendLive(user.id, { type: 'queued', chatId: chat.id }), () => runTask(user, task, { chat, model, webSearchOn }))
    .catch(err => console.error('[tasks] run failed for', task.id, err))
    .finally(() => live.endTurn(chat.id));

  return { chatId: chat.id };
}

const DUE_BATCH = 50;

export function dueTasks(at = Date.now()) {
  return db.tasks.due(at, DUE_BATCH).filter(t => isDue(t, at));
}

export function runDueTasks() {
  const at = now();
  for (const task of dueTasks(at)) {
    let r;
    try { r = fireTask(task); }
    catch (err) {
      console.error('[tasks] could not start', task.id, err);
      r = { error: 'The task could not start.' };
    }
    const patch = { updated_at: at, next_run: nextRun(task.schedule, at), last_error: r.error || '' };
    if (r.error) console.warn('[tasks] could not run', task.id, '-', r.error);
    else Object.assign(patch, { last_run: at, last_chat_id: r.chatId });
    db.tasks.update(task.id, patch);
  }
}

let timer = null;
export function startTaskScheduler(intervalMs = POLL_MS) {
  if (timer) return;
  runDueTasks();
  timer = setInterval(runDueTasks, intervalMs);
  if (timer.unref) timer.unref();
}