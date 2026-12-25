import { db, uid, now, getSetting, onShutdown } from '../../db.js';
import { buildMessages, streamCompletion, generateTitle, resolveTitleModel, stripThink, canPrefill, refusePrefill, modelProvider, replayField } from '../../llm/index.js';
import { toCall, cutOffOf, livePreview } from '../../tools/index.js';
import { runTool, resolveCall, unknownTool, changesFiles } from '../../tools/dispatch.js';
import { cleanCall, cutOffError } from '../../tools/calls.js';
import { resultPayload, formatToolResult } from '../../sandbox/results.js';
import { MAX_SILENT_RETRIES, SILENT_INSTRUCTION } from '../context/continuation.js';
import { resumeTurn, resumeAfterLimit, createStitcher, isPrefillRefusal, fileStep, fileRest, joinFile, STOPPED_FILE, STOPPED_CALL } from '../context/resume.js';
import * as sandbox from '../../sandbox.js';
import * as referenceFiles from '../files/referencefiles.js';
import * as mcp from '../mcp/index.js';
import * as projectfiles from '../projects/projectfiles.js';
import { stripToolSyntax } from '../context/history.js';
import { encodeRecord, thinkMark, afterLastThinkMark } from '../context/records.js';
import { chatHistory, messageHistory, foldStep, foldHistory, trimInTurn } from '../context/convo.js';
import { isContextOverflowError, parseOverflow, learnImageCost, imageTokenCost, countImages } from '../catalog/llamacpp.js';
import { contextBudget, fitToWindow, noteRealCtx, shrinkByRatio, shedBulk, canCount, countExact } from '../context/ctxwindow.js';
import { noteToolCall, classifyToolError } from '../audit/toolstats.js';
import { autoTitleEnabled } from '../prompt/autotitle.js';
import { openFence, seamFor, steerInstruction } from '../context/steer.js';
import { createLoopGuard, STUCK_NOTES, REPEAT_NOTE } from '../../tools/loopguard.js';
import { toolState, systemPrompt, toolsFor } from '../prompt/systemprompt.js';
import { resolveProvider, isLocalType } from '../catalog/providers.js';
import * as quality from '../evals/quality.js';
import { recordUsage, usageGuard, budgetStatus, modelWithinLimit } from '../members/budget.js';
import { WRAP_TOKENS, MIN_OUTPUT_ROOM, wrapInstruction, resetTime } from '../context/wrapup.js';
import { broadcastToUser } from './broadcast.js';
import { ensureChatSidecars } from '../files/uploads.js';
import { forceAnswer, answerNudge, REASONING_CUT_NOTE, REASONING_SPENT_NOTE } from '../context/forceanswer.js';
import { listArtifacts } from '../files/artifacts.js';
import { limitsFor, thinkingView, hidesTool, visibleContent, visibleMarkers, sealReply } from '../chats/replyview.js';
import { replyFailure } from '../core/failures.js';
import * as live from './live.js';

const MAX_STEERS = 6;
const SAVE_EVERY_MS = 500;
const TELEMETRY_MS = 220;
const STATUS_MS = 200;
const SILENT_MS = 2500;
const LOCAL_NO_RESPONSE_MS = 5 * 60 * 1000;
const HOSTED_NO_RESPONSE_MS = 15 * 60 * 1000;
const PREVIEW_FREE_CHARS = 4096;
const PREVIEW_MS = 100;
const PREVIEW_SWITCH_MS = 120;
const SHARED_SLOT_WAIT_MS = 1500;
const USAGE_KEYS = ['prompt', 'completion', 'total', 'cache_read', 'cache_write', 'cost'];
const FILE_PREVIEW_TOOLS = new Set(['create_file', 'str_replace', 'artifact', 'artifact_edit']);

onShutdown(live.flushTurns);

const tenth = (n) => Math.round((Number(n) || 0) * 10) / 10;

function addUsage(a, b) {
  if (!a || !b) return b || a || null;
  const out = { ...a };
  for (const k of USAGE_KEYS) out[k] = (Number(a[k]) || 0) + (Number(b[k]) || 0);
  return out;
}

function stepUsageOf(u) {
  return { prompt: u.prompt || 0, completion: u.completion || 0, total: u.total || 0, cacheRead: u.cacheRead || 0, cacheWrite: u.cacheWrite || 0 };
}

function createToolPreview(send, hideTools) {
  let state = { key: '', len: 0, lastAt: 0 };
  let previewAt = 0;
  let sent = false;
  const show = (frame, fields) => {
    sent = true;
    send(frame, fields);
  };
  return {
    delta(e) {
      if (hideTools) return;
      const at = Date.now();
      if ((e.argsText || '').length > PREVIEW_FREE_CHARS && at - previewAt < PREVIEW_MS) return;
      previewAt = at;
      const preview = livePreview(e.name, e.argsText);
      if (!preview || !preview.tool) return;
      if (FILE_PREVIEW_TOOLS.has(preview.tool) && preview.path) {
        const key = e.index + ':' + preview.tool + ':' + preview.path + ':' + (preview.oldStr || '');
        if (key !== state.key) {
          state = { key, len: (preview.content || '').length, lastAt: at };
          show('tool_live', { live: preview, index: e.index });
        } else if ((preview.content || '').length > state.len) {
          const text = preview.content.slice(state.len);
          state.len = preview.content.length;
          show('tool_live_delta', { text, index: e.index });
        }
        return;
      }
      const key = e.index + ':' + JSON.stringify(preview);
      if (key !== state.key && at - state.lastAt > PREVIEW_SWITCH_MS) {
        state = { key, len: 0, lastAt: at };
        show('tool_live', { live: preview, index: e.index });
      }
    },
    clear() {
      if (sent) send('tool_live', { live: null });
    }
  };
}

export async function runCompletion({ chat, model, extended = false, sandboxOn = false, sandboxCap = 0, webSearchOn = false, callMode = false, styleText = '', client = null, resume = null, plan = false, interactive = false, ephemeral = null }) {
  const send = ephemeral
    ? (type, fields) => ephemeral.send({ type, ...fields })
    : (type, fields) => live.sendLive(chat.user_id, { type, chatId: chat.id, ...fields });
  const past = (skipId) => (ephemeral ? messageHistory(ephemeral.rows, model) : chatHistory(chat, model, skipId));
  const countTool = (tool, ok, error) => noteToolCall(model, tool, ok, ephemeral ? '' : error);
  const stopSignal = live.stopSignal(chat.id);
  const stopRequested = () => live.stops.has(chat.id);
  const startRow = db.chats.byId(chat.id) || chat;
  if (startRow.gen_params && typeof startRow.gen_params === 'object') model = { ...model, ...startRow.gen_params };
  if (sandboxOn) await sandbox.refreshBoxes();
  const flags = toolState(chat, model, { sandboxOn, webSearchOn, canAsk: interactive, plan, ephemeral: !!ephemeral });
  const { toolsOn } = flags;
  const promptOpts = { styleText, callMode, client };
  const keepThinking = !!replayField(model);
  if (!ephemeral) await ensureChatSidecars(chat.id);
  const history = past(resume ? resume.id : null);
  const chatRow = db.chats.byId(chat.id) || chat;
  if (flags.membankOn) { try { await referenceFiles.ensureIndexedAll(); } catch {} }
  const owner = db.users.byId(chat.user_id);
  const limits = limitsFor(owner, model);
  const space = projectfiles.workspaceFor(chatRow);
  let conversationEnded = false;
  const systemText = () => systemPrompt(chat, model, flags, promptOpts).text;
  const rebuildBase = () => buildMessages(model, past(assistantId), extended, systemText());
  let base = buildMessages(model, history, extended, systemText());
  const refreshSystem = () => {
    const [sys] = buildMessages(model, [], extended, systemText());
    if (sys && base[0]?.role === 'system') base = [sys, ...base.slice(1)];
  };
  let inTurn = [];
  const activity = resume && Array.isArray(resume.activity) ? resume.activity.slice() : [];
  const logEvent = (event) => activity.push({ at: Date.now(), ...event });
  const assistantId = resume ? resume.id : (ephemeral ? 'inc-' : '') + uid();
  const assistantParent = resume ? (resume.parent_id ?? null) : (chatRow.active_leaf || null);
  const retried = !ephemeral && db.messages.byId(resume ? resume.id : assistantParent);
  if (retried?.failure) db.messages.update(retried.id, { failure: null });
  let failure = null;
  let content = '', reasoning = '', usage = null, lastStepCompletion = 0;
  let checkpointed = false;
  const reasonSegs = [];
  const segMs = [];
  let contentSinceReason = false;
  let speed = null;
  let reasonStart = 0, reasonMs = 0;
  const checkpoint = () => {
    if (ephemeral || (!content.trim() && !reasoning.trim())) return;
    const row = {
      content, reasoning,
      reasoning_segs: reasonSegs.length ? reasonSegs : null,
      reasoning_seg_ms: reasonSegs.length ? segMs : null,
      truncated: 1,
      activity
    };
    try {
      if (checkpointed) { db.messages.update(assistantId, row); return; }
      db.messages.insert({
        id: assistantId, chat_id: chat.id, role: 'assistant', model_id: model.id,
        model_name: model.display_name || '', model_icon: model.static_icon || '',
        parent_id: assistantParent, extended: !!extended, thinking_view: thinkingView(model),
        reasoning_effort: model.reasoning_effort_level || null,
        kwarg_values: model.kwarg_values || null, created_at: now(), ...row
      });
      db.chats.update(chat.id, { active_leaf: assistantId });
      checkpointed = true;
    } catch (e) { console.warn('[turn] checkpoint failed', e.message); }
  };
  let lastSaved = 0;
  const saveSoon = () => {
    if (Date.now() - lastSaved < SAVE_EVERY_MS) return;
    lastSaved = Date.now();
    checkpoint();
  };
  const addStepUsage = (stepUsage) => {
    if (!stepUsage) return;
    if (!usage) usage = { prompt: 0, completion: 0, total: 0, cacheRead: 0, cacheWrite: 0 };
    usage.prompt += stepUsage.prompt; usage.completion += stepUsage.completion;
    usage.total += stepUsage.total || (stepUsage.prompt + stepUsage.completion);
    usage.cacheRead += stepUsage.cacheRead || 0; usage.cacheWrite += stepUsage.cacheWrite || 0;
    lastStepCompletion = stepUsage.completion;
  };
  const closeReasoning = () => {
    if (!reasonStart) return;
    const spent = Date.now() - reasonStart;
    reasonStart = 0;
    const i = reasonSegs.length - 1;
    if (i >= 0) segMs[i] = (segMs[i] || 0) + spent;
    else reasonMs += spent;
  };
  const guard = usageGuard(chat.user_id, chat.id, model);
  let limitHit = null;
  let promptSize = 0;
  const sendUsage = () => broadcastToUser(chat.user_id, { type: 'usage', status: budgetStatus({ id: chat.user_id }) });
  const trackSpend = () => {
    if (!guard || !usage) return;
    guard.track(usage);
    sendUsage();
  };
  let stitcher = null;
  let seed = null;
  let filePlan = null;
  let fileStopped = false;
  if (resume) {
    checkpointed = true;
    let resumePlan = resume.limit_hit ? resumeAfterLimit(resume.content) : resumeTurn(resume.content, canPrefill(model));
    if (resumePlan && resumePlan.mode === 'file') {
      let partial = null;
      if (sandboxOn) { try { partial = sandbox.readText(space, resumePlan.path); } catch {} }
      if (partial == null) resumePlan = resumeTurn(resume.content, canPrefill(model), { file: false });
      else filePlan = { ...resumePlan, partial };
    }
    if (resumePlan) {
      content = resume.content + (resume.limit_hit ? seamFor(resume.content) : '');
      reasoning = resume.reasoning || '';
      if (Array.isArray(resume.reasoning_segs)) reasonSegs.push(...resume.reasoning_segs);
      if (Array.isArray(resume.reasoning_seg_ms)) segMs.push(...resume.reasoning_seg_ms);
      reasonMs = resume.reasoning_ms || 0;
      contentSinceReason = !!afterLastThinkMark(content).trim();
      if (!filePlan) inTurn = seed = resumePlan.messages;
      stitcher = createStitcher(content, resumePlan);
    }
  }
  const thinkingShown = limits.thinking === 'shown';
  let shown = visibleContent(content, limits);
  let started = !!shown || (!limits.tools && limits.thinking !== 'hidden');
  let toldThinking = null;
  const showContent = (text) => {
    const part = started ? text : text.trimStart();
    if (!part) return;
    started = true;
    shown += part;
    send('content', { text: part });
  };
  const showAll = () => {
    shown = visibleContent(content, limits);
    send('rewrite', { content: shown });
  };
  const showReasoning = (text) => {
    const seg = reasonSegs.length ? reasonSegs.length - 1 : null;
    if (thinkingShown) { send('reasoning', { text, seg }); return; }
    if (limits.thinking === 'hidden' || toldThinking === reasonSegs.length) return;
    toldThinking = reasonSegs.length;
    send('reasoning', { text: '', seg });
  };
  send('start', { messageId: assistantId, ...(resume ? { content: shown, reasoning: thinkingShown ? reasoning : '', reasonSegs: thinkingShown && reasonSegs.length ? reasonSegs : null } : {}) });
  live.onTurnFlush(chat.id, checkpoint);

  const tools = toolsFor(flags);
  const offered = new Set(tools.map(t => t && t.function && t.function.name).filter(Boolean));
  const concealed = (tool) => limits.tools && hidesTool(model, tool);
  const recordBlock = (call, result) => encodeRecord(hidesTool(model, call.tool) ? { call: cleanCall(call), result, hidden: true } : { call: cleanCall(call), result });
  const appendContent = (text) => {
    content += text;
    showContent(visibleMarkers(text, limits));
  };
  const appendRecord = (call, result) => {
    appendContent(recordBlock(call, result));
    contentSinceReason = true;
  };
  const toolCtx = {
    chat, model, flags, space, sandboxCap, client, stopSignal,
    hideReferenceCalls: getSetting('membank_hide_tools', '0') === '1',
    refreshSystem,
    artifactsChanged() {
      send('files', { files: listArtifacts(chat.id) });
      refreshSystem();
    },
    async ask(question) {
      send('ask', { question });
      const answer = await live.waitForAnswer(chat.id, stopSignal);
      send('asked');
      return answer;
    }
  };

  const counting = canCount(model);
  const { protocol } = modelProvider(model).spec;
  const ollama = protocol === 'ollama';
  const keepsTools = protocol === 'anthropic';
  const budgetInfo = await contextBudget(model);
  let ctxFull = budgetInfo.ctx;
  let budget = budgetInfo.budget;
  let windowNotified = 0;
  let lastFitTokens = 0;
  let lastStepTokens = 0;
  let overflowRetries = 0;
  let sharedWaits = 0;
  let forcedAnswer = false;
  const contextRoom = () => {
    if (!counting || !ctxFull) return Infinity;
    const room = lastFitTokens > 0 ? Math.max(32, ctxFull - lastFitTokens - 64) : budgetInfo.reserve;
    return room > 0 ? room : Infinity;
  };
  const usageRoom = () => {
    if (limitHit) return WRAP_TOKENS;
    if (!guard) return Infinity;
    const prompt = lastFitTokens || promptSize;
    return guard.outputRoom(prompt, { resend: counting, started: !!content.trim(), again: inTurn[inTurn.length - 1]?.forced ? promptSize : prompt });
  };
  const capForOutput = (m, spendable = Infinity) => {
    if (ollama && ctxFull > 0 && !(parseInt(m.num_ctx, 10) > 0)) m = { ...m, num_ctx: ctxFull };
    const want = parseInt(m.max_tokens, 10);
    const cap = Math.min(Number.isFinite(want) && want > 0 ? want : Infinity, contextRoom(), spendable);
    return cap === want || cap === Infinity ? m : { ...m, max_tokens: cap };
  };
  const notifyWindow = (dropped, trimmed) => {
    const total = (dropped || 0) + (trimmed ? 1 : 0);
    if (!total || total === windowNotified) return;
    windowNotified = total;
    send('ctx_rolling', { dropped: dropped || 0, trimmed: !!trimmed, limit: budget });
  };
  const applyFit = (r) => {
    lastFitTokens = r.tokens || 0;
    if (r.dropped || r.trimmed || r.images) notifyWindow(r.dropped, r.trimmed || !!r.images);
    return r.msgs;
  };
  const stepCap = (model.agent_steps && model.agent_steps > 0) ? model.agent_steps : 1000;
  let maxSteps = toolsOn ? stepCap : 1;
  const callFails = new Map();
  const seenResults = new Set();
  const loopGuard = createLoopGuard();
  let silentRetries = 0;
  let lastFinish = '';
  let turnFailed = false;
  const steerNotes = resume && Array.isArray(resume.steers) ? resume.steers.slice() : [];
  let steerBudget = MAX_STEERS;
  const settle = (written) => {
    const last = inTurn[inTurn.length - 1];
    if (!last || !last.prefill) return written;
    inTurn = inTurn.slice(0, -1);
    return last.content + written;
  };
  const takeSteers = () => {
    const list = live.steers.get(chat.id);
    if (!list || !list.length) return null;
    const notes = list.splice(0, list.length);
    live.steers.delete(chat.id);
    return notes;
  };
  const interject = (partial, instruct) => {
    const written = settle(stripThink(model, String(partial || '')));
    const hadText = !!written.trim();
    const wasInBlock = hadText && !!openFence(content);
    if (hadText) {
      const seam = seamFor(content);
      if (seam) appendContent(seam);
    }
    const list = [...inTurn];
    if (hadText) list.push({ role: 'assistant', content: written + seamFor(written) });
    list.push({ role: 'user', content: instruct(hadText, wasInBlock) });
    inTurn = list;
  };
  const applySteer = (notes, partial) => {
    steerNotes.push(...notes);
    logEvent({ kind: 'steer', notes });
    interject(partial, (hadText, wasInBlock) => steerInstruction(notes, hadText, wasInBlock));
    send('steered', { notes });
  };
  const writeOn = async (partial) => {
    if (!counting) return false;
    const last = inTurn[inTurn.length - 1];
    const written = (last?.prefill ? last.content : '') + stripThink(model, partial);
    const next = resumeTurn(written, canPrefill(model), { file: false });
    const messages = [...(last?.prefill ? inTurn.slice(0, -1) : inTurn), ...next.messages];
    const tokens = await countExact(model, base.concat(messages), tools);
    if (!tokens || !guard.worthWriting(tokens)) return false;
    inTurn = messages;
    stitcher = createStitcher(content, next);
    maxSteps++;
    return true;
  };
  const wrapUp = (partial) => {
    limitHit = guard.reached() || { kind: 'month', resetsAt: null };
    stitcher = null;
    logEvent({ kind: 'note', text: 'The user reached their usage limit here, so this reply was wrapped up early.' });
    const when = resetTime(limitHit, db.users.byId(chat.user_id), client);
    interject(partial, (_hadText, wasInBlock) => wrapInstruction(limitHit, when, wasInBlock));
    const thinks = !!reasoning.trim() || reasonSegs.length > 0;
    if (thinks && canPrefill(model)) inTurn = [...inTurn, forceAnswer(model, '', ctxFull, true)];
    maxSteps++;
  };
  const writeFile = async (path, text) => {
    const call = { tool: 'create_file', path, content: text };
    let r;
    try { r = await sandbox.execTool(space, call, sandboxCap); }
    catch (e) { r = { ok: false, error: String(e.message || e).slice(0, 400) }; }
    send('files', { files: sandbox.list(space) });
    return { call, r: r || { ok: false, error: 'The file could not be written.' } };
  };
  const saveStopped = async (partials) => {
    const list = [...partials.entries()].sort((a, b) => a[0] - b[0]).map(([, p]) => p);
    for (const p of list) {
      const preview = livePreview(p.name, p.argsText);
      if (!preview || !preview.tool) continue;
      const call = { tool: preview.tool, ...(preview.path ? { path: preview.path } : {}) };
      let error = STOPPED_CALL;
      if (sandboxOn && preview.tool === 'create_file' && preview.path && preview.content && offered.has('create_file')) {
        const { r } = await writeFile(preview.path, preview.content);
        if (r.ok !== false) error = STOPPED_FILE;
      }
      appendRecord(call, { ok: false, interrupted: true, error });
    }
  };
  const resumeFile = async (filePlanned) => {
    const { path } = filePlanned;
    const show = !concealed('create_file');
    let { partial, start, end, prefill } = filePlanned;
    const replace = (block) => {
      content = content.slice(0, start) + block + content.slice(end);
      end = start + block.length;
      showAll();
    };
    for (let attempt = 0; attempt < 2; attempt++) {
      const step = fileStep(path, partial, filePlanned.head, prefill);
      let convo = base.concat(step.messages);
      if (counting && budget > 0) convo = applyFit(await fitToWindow(model, convo, budget, []));
      const controller = new AbortController();
      live.aborts.set(chat.id, controller);
      let collected = '', rest = '', sent = 0, closed = false, finish = '', stepUsage = null, heardBack = false;
      if (show) send('tool_live', { live: { tool: 'create_file', path, content: partial, oldStr: null }, index: 0 });
      send('status', { phase: 'prefill' });
      try {
        await streamCompletion({
          model: capForOutput(model), messages: convo, tools: [], signal: controller.signal,
          onEvent: (e) => {
            if (!heardBack) { heardBack = true; send('status', { phase: 'generating' }); }
            if (e.type === 'usage') { stepUsage = stepUsageOf(e.usage); return; }
            if (e.type === 'finish') { finish = String(e.reason || ''); return; }
            if (e.type !== 'content' || closed) return;
            collected += e.text;
            const got = fileRest(collected, step);
            rest = got.text;
            const ready = got.closed ? rest.length : rest.lastIndexOf('\n') + 1;
            if (show && ready > sent) { send('tool_live_delta', { text: rest.slice(sent, ready), index: 0 }); sent = ready; }
            if (got.closed) { closed = true; controller.abort(); }
          }
        });
      } catch (err) {
        if (err.name !== 'AbortError') {
          live.aborts.delete(chat.id);
          if (prefill && attempt === 0 && isPrefillRefusal(err)) { refusePrefill(model); prefill = false; continue; }
          throw err;
        }
      }
      addStepUsage(stepUsage);
      live.aborts.delete(chat.id);
      if (show) send('tool_live', { live: null });
      const text = partial + joinFile(partial, rest, prefill);
      if (!closed && (controller.signal.aborted || finish === 'length')) {
        const { r } = await writeFile(path, text);
        replace(recordBlock({ tool: 'create_file', path }, { ok: false, interrupted: true, error: r.ok === false ? r.error : STOPPED_FILE }));
        fileStopped = true;
        checkpoint();
        return false;
      }
      const { call, r } = await writeFile(path, text);
      countTool('create_file', r.ok !== false, r.ok === false ? r.error : '');
      replace(recordBlock(call, resultPayload(call, r)));
      const id = 'call_resume_' + uid().replace(/-/g, '').slice(0, 12);
      logEvent({ kind: 'call', name: 'create_file', args: JSON.stringify({ path, content: text }) });
      logEvent({ kind: 'result', name: 'create_file', ok: r.ok !== false, text: formatToolResult(call, r) });
      inTurn = [
        { role: 'assistant', content: filePlanned.head, tool_calls: [{ id, name: 'create_file', argsText: JSON.stringify({ path, content: text }) }] },
        { role: 'tool', tool_call_id: id, name: 'create_file', content: formatToolResult(call, r) }
      ];
      checkpoint();
      return true;
    }
    return false;
  };
  const runStepTools = async (toolCalls, stepFinish) => {
    const toolMsgs = [];
    const images = [];
    const stats = { ok: 0, failed: 0, repeated: 0, failKinds: new Set() };
    for (const tc of toolCalls) {
      const call = resolveCall(toCall(tc.name, tc.argsText), offered, sandboxOn);
      const answer = (name, text, ok) => {
        toolMsgs.push({ role: 'tool', tool_call_id: tc.id, name, content: text });
        logEvent({ kind: 'result', name: call.tool, ok, text });
      };
      logEvent({ kind: 'call', name: call.tool, args: tc.argsText || '' });
      if (stopRequested()) {
        answer(tc.name, `${tc.name} → ERROR: stopped by the user before this call ran.`, false);
        continue;
      }
      const cut = cutOffOf(call);
      if (cut) {
        stats.failed++;
        const msg = cutOffError(call.tool, cut, stepFinish === 'length');
        stats.failKinds.add(call.tool + ':' + classifyToolError(msg));
        countTool(call.tool, false, msg);
        if (!concealed(call.tool)) send('tool_exec', { call: cleanCall(call) });
        appendRecord(call, { ok: false, error: msg });
        answer(call.tool, `${call.tool} → ERROR: ${msg}`, false);
        continue;
      }
      if (conversationEnded) {
        answer(call.tool, `${call.tool} → ERROR: the conversation has been ended; no further tools may run.`, false);
        continue;
      }
      if (!concealed(call.tool)) send('tool_exec', { call: cleanCall(call) });
      const out = (await runTool(call, toolCtx)) || unknownTool(call, offered);
      if (out.ended) conversationEnded = true;
      const failed = !out.payload || out.payload.ok === false;
      countTool(call.tool, !failed, failed ? (out.payload && out.payload.error) : '');
      let formatted = out.formatted;
      const sig = call.tool + '|' + (tc.argsText || '');
      if (failed) {
        stats.failed++;
        stats.failKinds.add(call.tool + ':' + classifyToolError(out.payload && out.payload.error));
        const n = (callFails.get(sig) || 0) + 1;
        callFails.set(sig, n);
        if (n >= 2) formatted += `\n(NOTE: this identical call has failed ${n} times. Do not repeat it. Change the arguments or approach, or tell the user why it cannot be done.)`;
      } else {
        stats.ok++;
        callFails.delete(sig);
        const seen = sig + '\n' + formatted;
        if (seenResults.has(seen)) { stats.repeated++; formatted += REPEAT_NOTE; }
        else seenResults.add(seen);
      }
      if (!out.hide) appendRecord(call, out.payload);
      if (changesFiles(call.tool, sandboxOn)) send('files', { files: sandbox.list(space) });
      answer(call.tool, formatted, !failed);
      for (const img of out.images || []) images.push({ ...img, tool: call.tool });
      if (out.images?.length) logEvent({ kind: 'note', text: `${out.images.length} image(s) returned by ${call.tool} were shown to the model during this turn and are not kept in the history.` });
    }
    const shown = mcp.imageMessage(images, !!model.has_vision);
    if (shown) toolMsgs.push(shown);
    return { toolMsgs, stats };
  };

  try {
    if (filePlan && !(await resumeFile(filePlan))) maxSteps = 0;
    for (let step = 0; step < maxSteps; step++) {
      const makeRoom = async () => {
        if (!ephemeral && await foldStep(send, chat, model)) base = rebuildBase();
        const t = trimInTurn(inTurn);
        if (t.trimmed) {
          inTurn = t.list;
          send('compacted', { trimmedTools: t.trimmed });
        }
      };
      let convo = base.concat(inTurn);
      if (counting && budget > 0) {
        let fitted = await fitToWindow(model, convo, budget, tools, { drop: false });
        if (fitted.tokens && !fitted.fits) {
          await makeRoom();
          fitted = await fitToWindow(model, base.concat(inTurn), budget, tools);
        }
        convo = applyFit(fitted);
        if (lastFitTokens > 0) send('prompt_size', { tokens: lastFitTokens });
      } else if (budget > 0 && lastStepTokens > budget) {
        await makeRoom();
        convo = base.concat(inTurn);
      }
      let stepPromptTokens = 0;
      let stepUsage = null;
      let spendCapped = false;
      if (stopRequested()) break;
      const spendable = usageRoom();
      if (!limitHit && spendable < MIN_OUTPUT_ROOM) {
        wrapUp('');
        continue;
      }
      const controller = new AbortController();
      live.aborts.set(chat.id, controller);
      let stepText = '';
      let stepReasoning = '';
      let firstAt = 0;
      let aborted = false;
      let stepFinish = '';
      let toolCalls = [];
      let toolBlocks = null;
      const partials = new Map();
      const preview = createToolPreview(send, limits.tools);
      let genStart = 0;
      let exactTelemetry = false;
      let lastTelemetryAt = 0;
      let lastStatusAt = 0;
      let statusDone = false;
      const sendStatus = (st, force) => {
        if (statusDone && st.phase !== 'generating') return;
        const nowMs = Date.now();
        if (!force && nowMs - lastStatusAt < STATUS_MS) return;
        lastStatusAt = nowMs;
        if (st.phase === 'generating') statusDone = true;
        send('status', st);
      };
      const sendTelemetry = (t) => {
        exactTelemetry = true;
        if (t.tps > 0) speed = { tps: tenth(t.tps), promptTps: tenth(t.promptTps) };
        const nowMs = Date.now();
        if (nowMs - lastTelemetryAt < TELEMETRY_MS) return;
        lastTelemetryAt = nowMs;
        send('telemetry', { tps: tenth(t.tps), promptTps: tenth(t.promptTps), promptTokens: t.promptTokens || 0, genTokens: t.genTokens || 0, ctx: ctxFull || 0 });
      };
      let silentTimer = null;
      let heardBack = false;
      let noResponseMs = 0;
      const stopSilenceWatch = () => { if (silentTimer) { clearInterval(silentTimer); silentTimer = null; } };
      const heard = () => { if (heardBack) return; heardBack = true; stopSilenceWatch(); };
      const takeContent = (text) => {
        closeReasoning();
        if (text.trim()) contentSinceReason = true;
        content += text; stepText += text;
        saveSoon();
        if (!firstAt) firstAt = Date.now();
        if (!genStart) { genStart = Date.now(); sendStatus({ phase: 'generating' }, true); }
        showContent(text);
      };
      const flushStitch = () => {
        if (!stitcher || !stitcher.touched) return;
        const rest = stitcher.flush();
        stitcher = null;
        if (rest) takeContent(rest);
      };
      const onEvent = (e) => {
        heard();
        switch (e.type) {
          case 'usage':
            stepPromptTokens = e.usage.prompt || stepPromptTokens;
            stepUsage = stepUsageOf(e.usage);
            return;
          case 'prompt_progress': {
            const pp = e.progress || {};
            const total = Number(pp.total) || 0;
            const cache = Number(pp.cache) || 0;
            const processed = Number(pp.processed) || 0;
            const span = total - cache;
            const pct = span > 0 ? Math.max(0, Math.min(100, Math.round(((processed - cache) / span) * 100))) : (total > 0 ? 100 : 0);
            sendStatus({ phase: 'prefill', processed, total, cache, pct, ms: Number(pp.time_ms) || 0 });
            return;
          }
          case 'timings': {
            const tm = e.timings || {};
            const started = !!(genStart || reasonStart);
            sendTelemetry({
              tps: started ? (Number(tm.predicted_per_second) || 0) : 0,
              promptTps: Number(tm.prompt_per_second) || 0,
              promptTokens: Number(tm.prompt_n) || 0,
              genTokens: started ? (Number(tm.predicted_n) || 0) : 0
            });
            return;
          }
          case 'reasoning':
            if (!statusDone) sendStatus({ phase: 'generating' }, true);
            if (!reasonStart) reasonStart = Date.now();
            stepReasoning += e.text;
            if (!firstAt) firstAt = Date.now();
            if (contentSinceReason) {
              contentSinceReason = false;
              reasonSegs.push('');
              appendContent(thinkMark(reasonSegs.length - 1));
            }
            if (reasonSegs.length) reasonSegs[reasonSegs.length - 1] += e.text;
            else reasoning += e.text;
            saveSoon();
            showReasoning(e.text);
            return;
          case 'content': {
            const text = stitcher ? stitcher.push(e.text) : e.text;
            if (text) takeContent(text);
            return;
          }
          case 'tool_call_delta':
            partials.set(e.index, { name: e.name, argsText: e.argsText });
            preview.delta(e);
            return;
          case 'finish':
            stepFinish = String(e.reason || '');
            return;
          case 'tool_calls':
            toolCalls = e.calls;
            toolBlocks = e.blocks || null;
            return;
          default:
            return;
        }
      };
      try {
        sendStatus({ phase: 'prefill' }, true);
        const askedAt = Date.now();
        const provider = resolveProvider(model.provider_id);
        const limitMs = provider && isLocalType(provider.type) ? LOCAL_NO_RESPONSE_MS : HOSTED_NO_RESPONSE_MS;
        silentTimer = setInterval(() => {
          if (heardBack) { stopSilenceWatch(); return; }
          const waited = Date.now() - askedAt;
          if (waited >= limitMs) {
            noResponseMs = limitMs;
            stopSilenceWatch();
            controller.abort();
            return;
          }
          sendStatus({ phase: 'waiting', ms: waited }, true);
        }, SILENT_MS);
        silentTimer.unref();
        const sized = capForOutput(model, spendable);
        spendCapped = !limitHit && Number(sized.max_tokens) === spendable;
        await streamCompletion({ model: sized, messages: convo, tools: limitHit && !keepsTools ? [] : tools, signal: controller.signal, onEvent });
        stopSilenceWatch();
      } catch (err) {
        stopSilenceWatch();
        flushStitch();
        if (noResponseMs && !stopRequested()) throw Object.assign(new Error('The model provider accepted the request but sent nothing back for ' + noResponseMs / 60000 + ' minutes, so it was cancelled. Try again, and restart the model server if it keeps happening.', { cause: err }), { code: 'UNREACHABLE' });
        if (err.name === 'AbortError') {
          const notes = takeSteers();
          if (notes && steerBudget > 0) {
            steerBudget--;
            maxSteps++;
            applySteer(notes, stepText);
            preview.clear();
            addStepUsage(stepUsage);
            live.aborts.delete(chat.id);
            continue;
          }
          aborted = true;
        } else if (isContextOverflowError(err) && (stepText.trim() || stepReasoning.trim() || partials.size)) {
          stepFinish = 'length';
        } else if (isContextOverflowError(err) && !parseOverflow(err) && counting && lastFitTokens > 0 && lastFitTokens + 64 < ctxFull && sharedWaits < 2) {
          sharedWaits++;
          await new Promise(resolve => { setTimeout(resolve, SHARED_SLOT_WAIT_MS); });
          step--;
          continue;
        } else if (isContextOverflowError(err) && overflowRetries < 3) {
          overflowRetries++;
          const info = parseOverflow(err);
          send('compacting');
          let freed = false;
          if (info && info.ctx > 0) {
            noteRealCtx(model, info.ctx);
            const b = await contextBudget(model);
            ctxFull = b.ctx || ctxFull;
            if (counting) {
              const imgs = countImages(convo);
              const unseen = lastFitTokens > 0 ? info.prompt - lastFitTokens : 0;
              if (imgs > 0 && unseen > 0) learnImageCost(model, imgs, unseen + imgs * imageTokenCost(model));
              if (b.budget < budget || unseen > 0) { budget = b.budget; freed = true; }
              else if (budget > 512) { budget = Math.max(512, Math.floor(budget * 0.85)); freed = true; }
            } else {
              budget = b.budget;
            }
          }
          if (!counting) {
            if (!ephemeral && await foldStep(send, chat, model)) { base = rebuildBase(); freed = true; }
            if (!freed) {
              const lean = shedBulk(base);
              if (lean.shed) { base = lean.msgs; freed = true; }
            }
            if (!freed) {
              const over = info && info.prompt > 0 ? Math.max(0.1, (info.prompt - (info.ctx || info.prompt)) / info.prompt) : 0.25;
              const ownTurn = inTurn.length > 0 && inTurn !== seed;
              const sh = shrinkByRatio(ownTurn ? inTurn : base, Math.min(0.6, over + 0.15));
              if (sh.dropped || sh.trimmed) {
                if (ownTurn) inTurn = sh.msgs; else base = sh.msgs;
                freed = true;
                notifyWindow(sh.dropped, sh.trimmed);
              }
            }
          }
          if (!freed) {
            const t = trimInTurn(inTurn, 1);
            if (t.trimmed) { inTurn = t.list; freed = true; }
          }
          send('compacted', { trimmedTools: 0 });
          if (!freed) throw err;
          step--;
          continue;
        } else if (inTurn[inTurn.length - 1]?.prefill && isPrefillRefusal(err)) {
          refusePrefill(model);
          const last = inTurn[inTurn.length - 1];
          if (last.forced) {
            inTurn = [...inTurn.slice(0, -1), answerNudge(last.tail)];
            step--;
            continue;
          }
          const replan = resumeTurn(content, false);
          inTurn = seed = replan ? replan.messages : [];
          stitcher = createStitcher(content, replan);
          step--;
          continue;
        } else throw err;
      }
      if (stepUsage) lastStepTokens = (stepUsage.prompt || 0) + (stepUsage.completion || 0);
      if (!exactTelemetry && stepUsage && stepUsage.completion > 0 && firstAt) {
        const secs = (Date.now() - firstAt) / 1000;
        if (secs > 0.2) speed = { tps: tenth(stepUsage.completion / secs), promptTps: 0 };
      }
      if (!counting && stepUsage && stepUsage.prompt > 0) send('prompt_size', { tokens: stepUsage.prompt });
      if (counting && stepPromptTokens > 0) {
        const imgs = countImages(convo);
        if (imgs > 0 && lastFitTokens > 0 && stepPromptTokens > lastFitTokens) {
          learnImageCost(model, imgs, stepPromptTokens - lastFitTokens + imgs * imageTokenCost(model));
        }
      }
      flushStitch();
      addStepUsage(stepUsage);
      if (stepUsage) promptSize = stepUsage.prompt;
      trackSpend();
      if (limitHit) toolCalls = [];
      if (inTurn.some(m => m.forced)) inTurn = inTurn.filter(m => !m.forced);
      if (!aborted) {
        const notes = takeSteers();
        if (notes && steerBudget > 0) {
          steerBudget--;
          maxSteps++;
          applySteer(notes, toolCalls.length ? '' : stepText);
          preview.clear();
          continue;
        }
      }
      if (stepFinish) lastFinish = stepFinish;
      const thoughtOnly = !stepText.trim() && !!stepReasoning.trim() && !partials.size;
      const answerNow = spendCapped && thoughtOnly && !forcedAnswer && guard.worthWriting(promptSize);
      if (!aborted && spendCapped && stepFinish === 'length' && !answerNow) {
        if (!partials.size && stepText.trim() && await writeOn(stepText)) continue;
        if (toolsOn && partials.size) await saveStopped(partials);
        wrapUp(stepText);
        preview.clear();
        continue;
      }
      if (aborted || !toolsOn || !toolCalls.length) {
        preview.clear();
        if (!aborted && !stopRequested() && stepFinish === 'length' && !forcedAnswer && !stepText.trim() && stepReasoning.trim()) {
          forcedAnswer = true;
          lastFinish = '';
          const note = '\n\n' + (spendCapped ? REASONING_SPENT_NOTE : REASONING_CUT_NOTE);
          if (reasonSegs.length) reasonSegs[reasonSegs.length - 1] += note;
          else reasoning += note;
          showReasoning(note);
          inTurn = [...inTurn, forceAnswer(model, stepReasoning, ctxFull, canPrefill(model))];
          maxSteps++;
          continue;
        }
        if (aborted && toolsOn && partials.size) await saveStopped(partials);
        if (!aborted && !limitHit && !stopRequested() && toolsOn && !stepText.trim() && silentRetries < MAX_SILENT_RETRIES && step + 1 < maxSteps) {
          silentRetries++;
          inTurn = [...inTurn, { role: 'user', content: SILENT_INSTRUCTION }];
          continue;
        }
        break;
      }
      const { toolMsgs, stats } = await runStepTools(toolCalls, stepFinish);
      preview.clear();
      if (stopRequested()) break;
      if (conversationEnded) {
        const endedChat = db.chats.byId(chat.id);
        send('chat_ended', { reason: (endedChat && endedChat.ended_reason) || '' });
        break;
      }
      const said = settle(stripThink(model, stepText));
      inTurn = [
        ...inTurn,
        { role: 'assistant', content: said, tool_calls: toolCalls.map(c => ({ id: c.id, name: c.name, argsText: c.argsText, ...(c.extra ? { extra: c.extra } : {}) })), ...(toolBlocks?.length ? { blocks: toolBlocks } : {}), ...(keepThinking && stepReasoning.trim() ? { reasoning: stepReasoning.trim() } : {}) },
        ...toolMsgs
      ];
      const stuck = loopGuard.note({ calls: toolCalls, ok: stats.ok, failed: stats.failed, failKinds: stats.failKinds, repeated: stats.repeated });
      if (stuck) {
        appendContent(STUCK_NOTES[stuck]);
        break;
      }
      checkpoint();
    }
  } catch (err) {
    if (err.name !== 'AbortError') {
      turnFailed = true;
      failure = replyFailure(err, owner, { source: 'turn', model, unlisted: !!ephemeral });
      send('error', failure);
    }
  }
  closeReasoning();
  const wasStopped = stopRequested();
  live.aborts.delete(chat.id);
  live.steers.delete(chat.id);
  live.stops.delete(chat.id);

  guard?.settle();
  const usageRec = recordUsage(chat.user_id, model, usage);
  if (guard) sendUsage();
  const outCap = Number(model.max_tokens) || 0;
  const hitCap = outCap > 0 && lastStepCompletion >= outCap - 2;
  const truncated = (lastFinish === 'length' || hitCap || wasStopped || turnFailed || fileStopped || !!limitHit) && !conversationEnded;
  const hasOutput = !!(content.trim() || reasoning.trim());
  if (!ephemeral && (hasOutput || usageRec)) {
    const finalRow = {
      id: assistantId, chat_id: chat.id, role: 'assistant', content, reasoning, activity,
      reasoning_segs: reasonSegs.length ? reasonSegs : null, reasoning_seg_ms: reasonSegs.length ? segMs : null,
      model_id: model.id, model_name: model.display_name || '', model_icon: model.static_icon || '', parent_id: assistantParent,
      thinking_view: thinkingView(model),
      usage: resume ? addUsage(resume.usage, usageRec) : usageRec, speed, reasoning_ms: reasonMs || null, extended: !!extended,
      reasoning_effort: model.reasoning_effort_level || null, kwarg_values: model.kwarg_values || null,
      steers: steerNotes.length ? steerNotes.slice(0, MAX_STEERS) : null, truncated: truncated || null, limit_hit: limitHit,
      plan_mode: flags.planMode ? 1 : null, ctx_used: lastStepTokens || null, created_at: (resume && resume.created_at) || now()
    };
    if (checkpointed) db.messages.update(assistantId, finalRow);
    else db.messages.insert(finalRow);
    db.chats.update(chat.id, { active_leaf: assistantId });
  }
  if (failure && !ephemeral) db.messages.update(hasOutput || usageRec ? assistantId : assistantParent, { failure });
  const done = { messageId: (hasOutput || usageRec) ? assistantId : null, truncated, stopped: wasStopped, limitHit };
  if (ephemeral) {
    const reply = { role: 'assistant', content, reasoning, reasoning_segs: reasonSegs, activity, truncated };
    const counted = counting ? await countExact(model, buildMessages(model, messageHistory([...ephemeral.rows, reply], model), extended, systemText()), tools) : 0;
    const sealed = sealReply(chat.user_id, shown, { content, reasoning, reasoning_segs: reasonSegs, activity });
    send('done', { ...done, sealed, context: { used: counted || lastStepTokens, limit: ctxFull || 0, budget } });
    return;
  }
  send('done', done);
  if (hasOutput && !turnFailed) {
    quality.afterReply(assistantId);
    const nextPrompt = () => buildMessages(model, chatHistory(chat, model), extended, systemText());
    const measure = counting ? () => countExact(model, nextPrompt(), tools) : null;
    (async () => {
      const used = measure ? await measure() : lastStepTokens;
      if (!limitHit && await foldHistory(chat, model, used, measure)) send('folded');
    })().catch(e => console.warn('[fold]', e.message));
  }

  const fresh = db.chats.byId(chat.id);
  const cleanContent = stripToolSyntax(content).trim();
  if (autoTitleEnabled() && cleanContent && fresh && fresh.title === 'New chat') {
    const lastUser = history.findLast(m => m.role === 'user');
    const lastUserText = lastUser && (Array.isArray(lastUser.content)
      ? (lastUser.content.find(p => p.type === 'text')?.text || 'Image')
      : lastUser.content);
    const titleModel = modelWithinLimit({ id: chat.user_id }, resolveTitleModel(model));
    if (lastUserText && titleModel) {
      generateTitle(titleModel, lastUserText, cleanContent, (used) => recordUsage(chat.user_id, titleModel, used)).then((title) => {
        db.chats.update(chat.id, { title });
        send('title', { title });
      }).catch(() => {});
    }
  }
}