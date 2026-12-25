import { voiceEmit } from './voice.js';
import { EMPTY_CALLS, mergeCall } from './livetools.js';
import { reloadView } from './viewas.js';

const isActive = (ctx, chatId) => chatId === ctx.activeKey();

export const handlers = {
  __proto__: null,
  session_revoked() {
    location.href = '/';
  },

  view_changed() {
    reloadView();
  },

  config(m, ctx) {
    ctx.actions.syncConfig(m.version, false);
  },

  account(_m, ctx) {
    ctx.actions.refreshAccount();
  },

  shared(m, ctx) {
    ctx.actions.shared(m);
  },

  hello(m, ctx) {
    ctx.actions.syncConfig(m.configVersion, true);
    ctx.actions.waiting?.(Number(m.waiting) || 0);
  },

  waiting(m, ctx) {
    ctx.actions.waiting?.(Number(m.count) || 0, typeof m.email === 'string' ? m.email : '');
  },

  admin_draft(m, ctx) {
    ctx.actions.adminDraft(m);
  },

  presence(m, ctx) {
    ctx.actions.presence(Array.isArray(m.admins) ? m.admins : []);
  },

  eval_job(m, ctx) {
    if (m.job && typeof m.job.id === 'string') ctx.actions.evalJob?.(m.job);
  },

  usage(m, ctx) {
    ctx.actions.usage?.(m.status);
  },

  usage_changed(_m, ctx) {
    ctx.actions.usageChanged?.();
  },

  mcp_status(m, ctx) {
    if (typeof m.id === 'string') ctx.actions.mcpStatus?.({ id: m.id, status: String(m.status || ''), error: String(m.error || ''), toolCount: Number(m.toolCount) || 0 });
  },

  resume(m, ctx) {
    const list = Array.isArray(m.turns) ? m.turns : [];
    for (const turn of list) {
      if (!turn || !turn.chatId) continue;
      ctx.mirror.resumeRec(turn.chatId, {
        content: turn.content || '',
        reasoning: turn.reasoning || '',
        phase: turn.phase === 'queued' ? 'queued' : (turn.phase === 'thinking' ? 'thinking' : 'generating'),
        assistantId: turn.messageId || null,
        model_id: turn.modelId || ctx.refs.currentIdRef.current,
        live: turn.live || null,
        steers: Array.isArray(turn.steers) ? turn.steers : [],
        status: turn.status || null,
        promptTokens: turn.promptTokens || 0,
        startedAt: Date.now() - (Number(turn.elapsed) || 0)
      });
      if (turn.ask) ctx.actions.setAsk?.(turn.chatId, turn.ask);
      if (isActive(ctx, turn.chatId) && turn.promptTokens > 0) ctx.meta.setPromptTokens(turn.promptTokens);
    }
    const running = new Set(list.map(turn => turn && turn.chatId));
    for (const key of ctx.mirror.keys()) {
      const rec = ctx.mirror.peek(key);
      if (key === 'incognito' || running.has(key) || !rec || rec.done) continue;
      ctx.actions.settleStale(key);
    }
    ctx.mirror.syncBusy();
    if (list.some(turn => turn && isActive(ctx, turn.chatId))) ctx.actions.syncView();
  },

  files(m, ctx) {
    if (m.chatId && m.chatId !== ctx.refs.activeIdRef.current) return;
    const files = m.files || [];
    ctx.set.files(files);
    const landed = new Set(files.map(f => f.path));
    ctx.set.pendingFiles(p => {
      const stale = Object.keys(p).filter(k => landed.has(k));
      if (!stale.length) return p;
      const next = { ...p };
      for (const k of stale) delete next[k];
      return next;
    });
    const preview = ctx.tools.fileRef.current;
    if (preview && preview.path && landed.has(preview.path)) ctx.tools.clearFile();
  },

  tool_live(m, ctx) {
    const rec = ctx.mirror.recFor(m.chatId);
    rec.live = m.live || null;
    rec.liveCalls = mergeCall(rec.liveCalls, m.index, m.live);
    if (!isActive(ctx, m.chatId)) return;
    ctx.tools.setRows(rec.liveCalls);
    const finished = ctx.tools.apply(m.live);
    if (finished) {
      ctx.set.pendingFiles(p => (p[finished.path] === finished.text ? p : { ...p, [finished.path]: finished.text }));
    }
  },

  tool_live_delta(m, ctx) {
    const rec = ctx.mirror.recFor(m.chatId);
    if (rec.live && rec.live.tool) rec.live = { ...rec.live, content: (rec.live.content || '') + m.text };
    if (!isActive(ctx, m.chatId)) return;
    ctx.tools.appendToFile(m.text);
  },

  tool_exec(m, ctx) {
    const rec = ctx.mirror.recFor(m.chatId);
    rec.live = m.call || null;
    rec.liveCalls = m.call && m.call.tool ? [{ index: 0, call: m.call }] : [];
    if (!isActive(ctx, m.chatId)) return;
    ctx.tools.setRows(rec.liveCalls);
    if (m.call && m.call.tool) ctx.tools.setCall(m.call);
  },

  tool() {},

  compacting(m, ctx) {
    if (isActive(ctx, m.chatId)) ctx.set.compacting(true);
  },

  compacted(m, ctx) {
    if (!isActive(ctx, m.chatId)) return;
    ctx.set.compacting(false);
    ctx.set.hasSummary(true);
  },

  ctx_rolling(m, ctx) {
    if (!isActive(ctx, m.chatId)) return;
    ctx.actions.notifyContextTrimmed(m.limit || 0);
  },

  title(m, ctx) {
    ctx.set.chats(cs => cs.map(c => c.id === m.chatId ? { ...c, title: m.title } : c));
  },

  task_started(m, ctx) {
    ctx.set.chats(cs => (cs.some(c => c.id === m.chatId)
      ? cs
      : [{ id: m.chatId, title: m.title || 'New chat', updated_at: Date.now(), starred: false }, ...cs]));
    ctx.actions.taskStarted(m);
  },

  chat_ended(m, ctx) {
    ctx.set.chats(cs => cs.map(c => c.id === m.chatId ? { ...c, ended: true } : c));
    if (!isActive(ctx, m.chatId)) return;
    ctx.set.ended(true);
    ctx.set.endedReason(m.reason || '');
  },

  routed(m, ctx) {
    if (isActive(ctx, m.chatId)) ctx.meta.setRoute({ hubName: m.hubName, modelName: m.modelName, via: m.via });
  },

  queued(m, ctx) {
    ctx.mirror.recFor(m.chatId).phase = 'queued';
    if (isActive(ctx, m.chatId)) ctx.stream.setQueued(true);
  },

  status(m, ctx) {
    const rec = ctx.mirror.recFor(m.chatId);
    rec.status = m.phase === 'generating'
      ? null
      : { phase: m.phase, processed: m.processed, total: m.total, cache: m.cache, pct: m.pct, ms: m.ms };
    if (isActive(ctx, m.chatId)) ctx.meta.setStatus(rec.status);
  },

  folded(m, ctx) {
    if (isActive(ctx, m.chatId)) ctx.actions.contextChanged();
  },

  prompt_size(m, ctx) {
    if (isActive(ctx, m.chatId)) ctx.meta.setPromptTokens(m.tokens || 0);
  },

  telemetry(m, ctx) {
    if (!isActive(ctx, m.chatId)) return;
    ctx.meta.setTelemetry({
      tps: m.tps, promptTps: m.promptTps, promptTokens: m.promptTokens,
      genTokens: m.genTokens, ctx: m.ctx
    });
  },

  steered(m, ctx) {
    const rec = ctx.mirror.recFor(m.chatId);
    rec.steers = [...(rec.steers || []), ...(m.notes || [])];
    if (isActive(ctx, m.chatId)) ctx.meta.setSteers(rec.steers);
  },

  start(m, ctx) {
    voiceEmit({ type: 'start', chatId: m.chatId });
    if (isActive(ctx, m.chatId) && ctx.stream.donePending.current) {
      ctx.refs.nextTurnPending.current = false;
      ctx.actions.finalize();
    }
    const rec = ctx.mirror.recFor(m.chatId);
    rec.content = typeof m.content === 'string' ? m.content : '';
    rec.reasoning = typeof m.reasoning === 'string' ? m.reasoning : '';
    rec.reasonSegs = Array.isArray(m.reasonSegs) ? m.reasonSegs.slice() : null;
    rec.phase = 'generating';
    rec.done = false; rec.error = false;
    rec.assistantId = m.messageId; rec.live = null; rec.steers = []; rec.status = null;
    if (!isActive(ctx, m.chatId)) return;
    ctx.meta.reset();
    ctx.refs.refreshSeq.current++;
    ctx.set.compacting(false);
    ctx.tools.clear();
    ctx.stream.begin({ messageId: m.messageId, modelId: rec.model_id || ctx.refs.currentIdRef.current, content: rec.content, reasoning: rec.reasoning, segs: rec.reasonSegs });
  },

  reasoning(m, ctx) {
    const rec = ctx.mirror.recFor(m.chatId);
    if (m.seg != null) {
      if (!rec.reasonSegs) rec.reasonSegs = [];
      rec.reasonSegs[m.seg] = (rec.reasonSegs[m.seg] || '') + m.text;
      rec.phase = 'thinking';
      if (isActive(ctx, m.chatId)) ctx.stream.setSegments(rec.reasonSegs.slice());
      return;
    }
    rec.reasoning += m.text;
    if (!rec.content) rec.phase = 'thinking';
    if (isActive(ctx, m.chatId)) ctx.stream.pushReasoning(rec.reasoning);
  },

  content(m, ctx) {
    voiceEmit({ type: 'content', chatId: m.chatId, text: m.text });
    const rec = ctx.mirror.recFor(m.chatId);
    rec.content += m.text;
    rec.phase = 'generating';
    if (!isActive(ctx, m.chatId)) return;
    if (ctx.stream.pushContent(rec.content, m.text)) {
      ctx.tools.setCall(null);
      ctx.tools.setRows(EMPTY_CALLS);
    }
  },

  rewrite(m, ctx) {
    if (typeof m.content !== 'string') return;
    const rec = ctx.mirror.recFor(m.chatId);
    rec.content = m.content;
    if (!isActive(ctx, m.chatId)) return;
    if (ctx.stream.pushContent(rec.content, rec.content)) {
      ctx.tools.setCall(null);
      ctx.tools.setRows(EMPTY_CALLS);
    }
  },

  error(m, ctx) {
    voiceEmit({ type: 'error', chatId: m.chatId });
    const rec = ctx.mirror.peek(m.chatId);
    const hadContent = !!(rec && rec.content);
    if (isActive(ctx, m.chatId)) {
      if (hadContent) { ctx.stream.markDone(); ctx.actions.finalize(); }
      else {
        ctx.mirror.dropRec(m.chatId);
        ctx.stream.clear();
        ctx.tools.clear();
      }
    } else if (hadContent) {
      ctx.actions.finalizeBackground(m.chatId);
    } else {
      ctx.mirror.dropRec(m.chatId);
    }
    ctx.set.errors(prev => ({ ...prev, [m.chatId]: { message: String(m.error || ctx.text.modelError), reference: String(m.ref || ''), detail: String(m.detail || '') } }));
    ctx.actions.turnFinished?.(m.chatId, true);
  },

  ask(m, ctx) {
    if (m.chatId && m.question) ctx.actions.setAsk?.(m.chatId, m.question);
  },

  asked(m, ctx) {
    if (m.chatId) ctx.actions.setAsk?.(m.chatId, null);
  },

  done(m, ctx) {
    voiceEmit({ type: 'done', chatId: m.chatId });
    ctx.actions.setAsk?.(m.chatId, null);
    const rec = ctx.mirror.recFor(m.chatId);
    rec.done = true;
    rec.truncated = !!(m.truncated || m.stopped);
    rec.sealed = m.sealed;
    rec.limitHit = m.limitHit || null;
    rec.context = m.context;
    ctx.mirror.syncBusy();
    ctx.actions.loadBudget();
    if (!m.stopped) ctx.actions.turnFinished?.(m.chatId, false);
    if (!isActive(ctx, m.chatId)) { ctx.actions.finalizeBackground(m.chatId); return; }
    ctx.set.pendingFiles(p => (Object.keys(p).length ? {} : p));
    ctx.set.canContinue(!!m.truncated);
    const cmp = ctx.refs.compareRef.current;
    if (cmp && cmp.chatId === m.chatId && !cmp.messageId && m.messageId) cmp.messageId = m.messageId;
    ctx.refs.nextTurnPending.current = true;
    if (ctx.stream.markDone() || m.stopped) ctx.actions.finalize();
  }
};

export function dispatchWs(m, ctx) {
  if (!m || typeof m.type !== 'string') return false;
  const fn = handlers[m.type];
  if (!fn) return false;
  fn(m, ctx);
  return true;
}