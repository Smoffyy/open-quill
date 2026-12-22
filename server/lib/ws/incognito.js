import { uid } from '../../db.js';
import { buildMessages, streamCompletion, canPrefill, refusePrefill } from '../../llm/index.js';
import { resolveModel } from '../catalog/models.js';
import { applyKwargs } from '../catalog/kwargs.js';
import { can } from '../authz/effective.js';
import { budgetStatus, recordUsage } from '../members/budget.js';
import { messageRefusal } from '../members/pace.js';
import { screenPrompt, blockedMessage } from '../prompt/safety.js';
import { CUT_NOTE } from '../context/convo.js';
import { resumeTurn, createStitcher, isPrefillRefusal } from '../context/resume.js';
import { systemPrompt } from '../prompt/systemprompt.js';
import { requestedKwargs } from './broadcast.js';

export const INCOGNITO = 'incognito';
const MAX_TURNS = 40;
const MAX_CONTENT = 1_000_000;
const RESUME_ID = /^inc-[\w-]{1,64}$/;

function historyOf(msg) {
  const turns = (Array.isArray(msg.messages) ? msg.messages : [])
    .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-MAX_TURNS);
  const last = turns[turns.length - 1];
  const resumeOf = msg.resume === true && last && last.role === 'assistant' ? turns.pop() : null;
  const history = turns.map(m => ({ role: m.role, content: m.content.slice(0, MAX_CONTENT) + (m.role === 'assistant' && m.truncated === true ? '\n\n' + CUT_NOTE : '') }));
  const valid = history.length && history[history.length - 1].role === 'user' && (msg.resume !== true || resumeOf);
  return valid ? { history, resumeOf } : null;
}

export async function runIncognito({ msg, user, state, send, client }) {
  const reply = (type, fields) => send({ type, chatId: INCOGNITO, ...fields });
  const fail = (error) => {
    reply('error', { error });
    reply('done');
  };
  try {
    const model = applyKwargs(resolveModel(msg.modelId, user), requestedKwargs(msg), can(user, 'chats.advanced'));
    if (!model) return fail('Invalid model.');
    if (model.unavailable && !can(user, 'models.unavailable')) return fail(model.unavailable_reason || 'This model is currently unavailable.');
    const budget = budgetStatus(user);
    if (budget.enforce && budget.state === 'over') return fail('You have reached your monthly usage budget. It resets at the start of next month.');
    const tooMany = messageRefusal(user);
    if (tooMany) return fail(tooMany);
    const turn = historyOf(msg);
    if (!turn) return fail('Nothing to send.');
    const { history, resumeOf } = turn;
    for (const m of history) {
      if (m.role !== 'user') continue;
      const verdict = await screenPrompt(user, m.content, msg.modelId);
      if (!verdict.allowed) return fail(blockedMessage(verdict));
    }
    if (state.aborts.has(INCOGNITO)) return fail('A reply is already being generated. Wait for it to finish, or stop it first.');
    const base = buildMessages(model, history, !!msg.extended, systemPrompt(null, model, {}, { userId: user.id, client }).text);
    let partial = resumeOf ? resumeOf.content.slice(0, MAX_CONTENT) : '';
    let plan = resumeOf ? resumeTurn(partial, canPrefill(model)) : null;
    if (!plan) partial = '';
    const resumeId = typeof msg.messageId === 'string' && RESUME_ID.test(msg.messageId) ? msg.messageId : '';
    const messageId = (resumeOf && resumeId) || ('inc-' + uid());
    const controller = new AbortController();
    state.aborts.set(INCOGNITO, controller);
    reply('start', { messageId, ...(resumeOf ? { content: partial } : {}) });
    let usage = null;
    let stitcher = createStitcher(partial, plan);
    const sendContent = (text) => { if (text) reply('content', { text }); };
    const run = () => streamCompletion({
      model, messages: plan ? base.concat(plan.messages) : base, signal: controller.signal,
      onEvent: (e) => {
        if (e.type === 'reasoning') reply('reasoning', { text: e.text });
        else if (e.type === 'content') sendContent(stitcher ? stitcher.push(e.text) : e.text);
        else if (e.type === 'usage') usage = e.usage;
      }
    });
    try {
      try { await run(); }
      catch (err) {
        if (plan?.mode !== 'prefill' || !isPrefillRefusal(err)) throw err;
        refusePrefill(model);
        plan = resumeTurn(partial, false);
        stitcher = createStitcher(partial, plan);
        await run();
      }
    } catch (err) {
      if (err.name !== 'AbortError') reply('error', { error: String(err.message || err) });
    }
    if (stitcher) sendContent(stitcher.flush());
    recordUsage(user.id, model, usage);
    state.aborts.delete(INCOGNITO);
    state.stops.delete(INCOGNITO);
    reply('done', { messageId, stopped: controller.signal.aborted });
  } catch (err) {
    state.aborts.delete(INCOGNITO);
    fail(String(err.message || err));
  }
}