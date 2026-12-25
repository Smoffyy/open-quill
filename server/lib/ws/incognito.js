import { uid, getSetting } from '../../db.js';
import { resolveModel } from '../catalog/models.js';
import { applyKwargs } from '../catalog/kwargs.js';
import { isRouter, resolveRouted, routeFor } from '../catalog/router.js';
import { openReply } from '../chats/replyview.js';
import { replyFailure } from '../core/failures.js';
import { can } from '../authz/effective.js';
import { usageRefusal } from '../members/budget.js';
import { messageRefusal } from '../members/pace.js';
import { screenPrompt, blockedMessage } from '../prompt/safety.js';
import { styleTextFor } from '../context/convo.js';
import { cleanGenParams, cleanSystemOverride, cleanMcpOff } from '../chats/params.js';
import { heldUpload } from '../files/held.js';
import { runQueued } from '../core/queue.js';
import { webSearchAvailable } from '../../tools/websearch.js';
import { requestedKwargs } from './broadcast.js';
import { runCompletion } from './turn.js';
import * as live from './live.js';

export const INCOGNITO = 'incognito';
const MAX_TURNS = 200;
const MAX_CONTENT = 1_000_000;
const MAX_ATTACHMENTS = 20;

const RESUME_ID = /^inc-[\w-]{1,64}$/;

export function incognitoState() {
  return { id: INCOGNITO + ':' + uid(), running: false, mcp_allowed_tools: [] };
}

export function stopIncognito(chat) {
  if (chat.running) live.requestStop(chat.id);
}

const textOf = (v) => (typeof v === 'string' ? v.slice(0, MAX_CONTENT) : '');

function attachmentsOf(list, userId) {
  const out = [];
  for (const a of Array.isArray(list) ? list.slice(0, MAX_ATTACHMENTS) : []) {
    const file = heldUpload(a?.url);
    if (file && file.userId === userId) out.push({ url: a.url, name: file.name, type: file.type, size: file.size });
  }
  return out;
}

function rowOf(m, userId) {
  const shown = textOf(m.content);
  const reply = m.role === 'assistant' ? openReply(m.sealed, userId, shown) : null;
  return {
    role: m.role,
    content: reply ? reply.content : shown,
    truncated: m.truncated === true,
    attachments: attachmentsOf(m.attachments, userId),
    activity: reply?.activity || [],
    reasoning: reply?.reasoning || '',
    reasoning_segs: reply?.reasoning_segs || null
  };
}

function historyOf(msg, userId) {
  const rows = (Array.isArray(msg.messages) ? msg.messages : [])
    .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-MAX_TURNS)
    .map(m => rowOf(m, userId));
  const resume = msg.resume === true && rows[rows.length - 1]?.role === 'assistant' ? rows.pop() : null;
  const last = rows[rows.length - 1];
  if (last?.role !== 'user' || (!last.content.trim() && !last.attachments.length) || (msg.resume === true && !resume)) return null;
  if (resume && msg.limitHit === true) resume.limit_hit = {};
  if (resume) resume.id = typeof msg.messageId === 'string' && RESUME_ID.test(msg.messageId) ? msg.messageId : 'inc-' + uid();
  return { rows, resume, last };
}

export async function runIncognito({ msg, user, state, send, client }) {
  const chat = state.incognito;
  const reply = (frame) => send({ ...frame, chatId: INCOGNITO });
  const fail = (error) => {
    reply({ type: 'error', ...(typeof error === 'string' ? { error } : error) });
    reply({ type: 'done' });
  };
  try {
    const picked = resolveModel(msg.modelId, user);
    if (!picked) return fail('Invalid model.');
    const tooMany = messageRefusal(user);
    if (tooMany) return fail(tooMany);
    const turn = historyOf(msg, user.id);
    if (!turn) return fail('Nothing to send.');
    const { rows, resume, last } = turn;
    if ((last.attachments.length && !can(user, 'uploads.create')) || (msg.call && !can(user, 'voice.call'))) return fail('You do not have permission to do that.');
    for (const m of rows) {
      if (m.role !== 'user' || !m.content) continue;
      const verdict = await screenPrompt(user, m.content, msg.modelId);
      if (!verdict.allowed) return fail(blockedMessage(verdict));
    }
    let base = picked;
    let routed = null;
    if (isRouter(picked)) {
      const found = resolveRouted(picked, [{ role: 'user', content: last.content }], last.attachments, (id) => resolveModel(id, user));
      if (!found.model) return fail(found.routed?.error || 'This router could not pick a model.');
      base = found.model;
      routed = routeFor(user, found.routed);
    }
    const advanced = can(user, 'chats.advanced');
    const model = applyKwargs(base, requestedKwargs(msg), advanced);
    if (!model) return fail('Invalid model.');
    if (model.unavailable && !can(user, 'models.unavailable')) return fail(model.unavailable_reason || 'This model is currently unavailable.');
    const spent = usageRefusal(user, model);
    if (spent) return fail(spent);
    if (chat.running) return fail('A reply is already being generated. Wait for it to finish, or stop it first.');
    if (rows.length === 1) chat.mcp_allowed_tools = [];
    Object.assign(chat, {
      user_id: user.id,
      gen_params: advanced ? cleanGenParams(msg.params) : null,
      system_override: advanced ? cleanSystemOverride(msg.systemOverride) : '',
      mcp_off: cleanMcpOff(msg.mcpOff)
    });
    const webSearchOn = !!msg.webSearch && webSearchAvailable() && model.web_search_allowed !== 0;
    if (routed) reply({ type: 'routed', ...routed });
    chat.running = true;
    live.endTurn(chat.id);
    try {
      await runQueued(getSetting('model_queue', '0') === '1', model.id,
        () => reply({ type: 'queued' }),
        () => runCompletion({
          chat, model, extended: !!msg.extended, webSearchOn, callMode: !!msg.call, styleText: styleTextFor(user.id, msg.styleId),
          client, resume, interactive: true, ephemeral: { rows, send: reply }
        }));
    } finally {
      chat.running = false;
      live.endTurn(chat.id);
    }
  } catch (err) {
    fail(replyFailure(err, user, { source: 'ws incognito', unlisted: true }));
  }
}