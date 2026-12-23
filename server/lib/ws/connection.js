import fs from 'fs';
import path from 'path';
import { WebSocketServer } from 'ws';
import { db, uid, now, getSetting } from '../../db.js';
import { sessionFromRequest } from '../../auth.js';
import { can, isActive, gateOf } from '../authz/effective.js';
import { ownsUpload } from '../authz/acl.js';
import * as websearch from '../../tools/websearch.js';
import * as sandbox from '../../sandbox.js';
import { UPLOADS } from '../files/uploads.js';
import { ensureChain, activePath } from '../chats/tree.js';
import { resolveModel } from '../catalog/models.js';
import { applyKwargs } from '../catalog/kwargs.js';
import { budgetStatus } from '../members/budget.js';
import { messageRefusal } from '../members/pace.js';
import { screenPrompt, blockedMessage } from '../prompt/safety.js';
import { runQueued } from '../core/queue.js';
import { styleTextFor } from '../context/convo.js';
import { cleanClient, rememberClient } from '../prompt/memberctx.js';
import { clients, requestedKwargs } from './broadcast.js';
import { runCompletion } from './turn.js';
import { runIncognito, INCOGNITO } from './incognito.js';
import * as live from './live.js';
import { isRouter, resolveRouted } from '../catalog/router.js';
import { sameOrigin } from '../net/origin.js';
import { sandboxCap } from '../files/workspacefiles.js';
import { liveVersion } from '../releases/releases.js';
import { setPresence, presenceList, broadcastPresence } from './presence.js';

const MAX_FRAME_BYTES = 8 * 1024 * 1024;
const MAX_CONTENT = 1_000_000;
const MAX_ATTACHMENTS = 20;
const MAX_STEER_NOTES = 6;
const MAX_ANSWER_CHARS = 4000;
const MAX_STEER_CHARS = 2000;
const HEARTBEAT_MS = 30000;
const UPLOAD_URL = /^\/uploads\/[A-Za-z0-9._-]+$/;
const TURN_TYPES = new Set(['chat', 'regenerate', 'edit', 'continue']);
const liveState = { aborts: live.aborts, steers: live.steers };

function textField(v, cap = MAX_CONTENT) {
  return typeof v === 'string' ? v.slice(0, cap) : '';
}

function sanitizeAttachments(list, user) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const a of list) {
    if (!a || typeof a !== 'object') continue;
    const url = textField(a.url, 512);
    if (!UPLOAD_URL.test(url) || url.includes('..') || !ownsUpload(user, url)) continue;
    out.push({ url, name: textField(a.name, 256), type: textField(a.type, 128), size: Number(a.size) || 0 });
    if (out.length >= MAX_ATTACHMENTS) break;
  }
  return out;
}

function importAttachments(chat, attachments, limit) {
  const space = sandbox.wsKey(chat);
  for (const a of attachments) {
    try {
      const fname = path.basename(a.url || '');
      const src = fname ? path.join(UPLOADS, fname) : '';
      if (src && fs.existsSync(src)) sandbox.importBuffer(space, path.basename(a.name || fname || 'file'), fs.readFileSync(src), limit);
      else console.warn('[sandbox import] upload not found for', a.name, '->', src);
    } catch (e) { console.warn('[sandbox import] failed for', a && a.name, e.message); }
  }
  return sandbox.list(space);
}

function placeUserMessage(msg, chat, content, attachments) {
  const messageId = typeof msg.messageId === 'string' ? msg.messageId : '';
  if (msg.type === 'continue') {
    const resume = messageId ? db.messages.byId(messageId) : null;
    const leaf = (db.chats.byId(chat.id) || {}).active_leaf;
    if (!resume || resume.chat_id !== chat.id || resume.role !== 'assistant' || leaf !== resume.id) return { error: 'Only the latest reply can be continued.' };
    return { resume };
  }
  if (msg.type === 'regenerate') {
    const target = (messageId && db.messages.byId(messageId)) || activePath(chat.id).slice().reverse().find(m => m.role === 'assistant');
    if (!target || target.chat_id !== chat.id) return { error: 'Nothing to regenerate.' };
    db.chats.update(chat.id, { active_leaf: target.role === 'assistant' ? (target.parent_id ?? null) : target.id });
    return {};
  }
  if (msg.type === 'edit') {
    const orig = messageId ? db.messages.byId(messageId) : null;
    if (!orig || orig.chat_id !== chat.id) return { error: 'Message not found.' };
    const kept = orig.attachments || [];
    const seen = new Set(kept.map(a => a.url));
    const merged = kept.concat(attachments.filter(a => !seen.has(a.url))).slice(0, MAX_ATTACHMENTS);
    const id = uid();
    db.messages.insert({ id, chat_id: chat.id, role: 'user', content, reasoning: '', model_id: null, attachments: merged, parent_id: orig.parent_id ?? null, created_at: now() });
    db.chats.update(chat.id, { active_leaf: id, updated_at: now() });
    return {};
  }
  const parent = (db.chats.byId(chat.id) || {}).active_leaf || null;
  const id = uid();
  db.messages.insert({ id, chat_id: chat.id, role: 'user', content, reasoning: '', model_id: null, attachments, parent_id: parent, created_at: now() });
  db.chats.update(chat.id, { active_leaf: id, updated_at: now() });
  return { added: true };
}

export function initWs(server) {
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: MAX_FRAME_BYTES,
    verifyClient: ({ req }, done) => {
      if (!sameOrigin(req)) return done(false, 403, 'Forbidden');
      const r = sessionFromRequest(req);
      if (!r) return done(false, 401, 'Unauthorized');
      if (gateOf(r.user, r.session)) return done(false, 403, 'Forbidden');
      done(true);
    }
  });

  wss.on('connection', (ws, req) => {
    const r = sessionFromRequest(req);
    let u = r?.user;
    if (!u || gateOf(u, r.session)) { ws.close(); return; }
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    clients.set(ws, { userId: u.id, sessionId: r.sessionId || null, isAdmin: can(u, 'admin.panel'), aborts: new Map(), steers: new Map(), stops: new Set() });
    const userId = u.id;
    const sendFrame = (frame) => {
      if (ws.readyState !== 1) return;
      try { ws.send(JSON.stringify(frame)); } catch {}
    };
    const liveSend = (frame) => live.sendLive(userId, frame);
    sendFrame({ type: 'hello', configVersion: liveVersion(), ...(can(u, 'admin.users') ? { waiting: db.users.waiting() } : {}) });
    if (can(u, 'admin.panel')) sendFrame({ type: 'presence', admins: presenceList() });
    const pending = live.snapshotsFor(u.id);
    if (pending.length) sendFrame({ type: 'resume', turns: pending });

    ws.on('message', async (raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;
      const state = clients.get(ws);
      if (!state) return;
      const fresh = db.users.byId(userId);
      if (!fresh || !isActive(fresh) || gateOf(fresh, r.session)) { ws.close(); return; }
      u = fresh;
      state.isAdmin = can(u, 'admin.panel');
      const allowed = (...perms) => perms.every(p => can(u, p));
      const fail = (chatId, error, send = sendFrame) => {
        send({ type: 'error', chatId, error });
        send({ type: 'done', chatId });
      };
      const ownsChat = (chatId) => {
        if (typeof chatId !== 'string' || !chatId || chatId === INCOGNITO) return false;
        const c = db.chats.byId(chatId);
        return !!c && c.user_id === state.userId;
      };

      if (msg.type === 'presence') {
        setPresence(state, msg.at);
        return;
      }
      if (msg.type === 'stop') {
        if (msg.chatId === INCOGNITO) {
          state.steers.delete(INCOGNITO);
          state.stops.add(INCOGNITO);
          state.aborts.get(INCOGNITO)?.abort();
          state.aborts.delete(INCOGNITO);
        } else if (ownsChat(msg.chatId) && live.activeTurn(msg.chatId)) {
          live.requestStop(msg.chatId);
        }
        return;
      }
      if (msg.type === 'answer') {
        if (!ownsChat(msg.chatId)) return;
        if (msg.skip === true) { live.answerQuestion(msg.chatId, { skipped: true }); return; }
        const text = typeof msg.text === 'string' ? msg.text.trim().slice(0, MAX_ANSWER_CHARS) : '';
        if (!text) return;
        const { allowed: passes } = await screenPrompt(u, text, msg.modelId);
        live.answerQuestion(msg.chatId, passes ? { answer: text } : { skipped: true });
        return;
      }
      if (msg.type === 'steer') {
        if (!allowed('chats.create')) return;
        const text = String(msg.text || '').trim().slice(0, MAX_STEER_CHARS);
        const own = msg.chatId === INCOGNITO ? state : (ownsChat(msg.chatId) ? liveState : null);
        if (!text || !own || u.prefs?.steering !== true) return;
        if (!(await screenPrompt(u, text, msg.modelId)).allowed) return;
        const controller = own.aborts.get(msg.chatId);
        if (!controller) return;
        const list = own.steers.get(msg.chatId) || [];
        if (list.length >= MAX_STEER_NOTES) return;
        list.push(text);
        own.steers.set(msg.chatId, list);
        controller.abort();
        return;
      }

      const client = cleanClient(msg.client);
      rememberClient(u, client);
      if (msg.type === INCOGNITO) {
        if (!allowed('chats.create', 'chats.incognito')) return fail(INCOGNITO, 'You do not have permission to do that.');
        await runIncognito({ msg, user: u, state, send: sendFrame, client });
        return;
      }
      if (!TURN_TYPES.has(msg.type) || typeof msg.chatId !== 'string' || !msg.chatId) return;
      const content = textField(msg.content);
      const attachments = sanitizeAttachments(msg.attachments, u);
      if (!allowed('chats.create') || (msg.type === 'edit' && !allowed('chats.edit')) || (attachments.length && !allowed('uploads.create')) || (msg.call && !allowed('voice.call'))) {
        return fail(msg.chatId, 'You do not have permission to do that.');
      }
      if (msg.type === 'chat' && !content.trim() && !attachments.length) return fail(msg.chatId, 'Nothing to send.');

      let ownsTurn = false;
      try {
        const chat = db.chats.byId(msg.chatId);
        const hubModel = resolveModel(msg.modelId, u);
        if (!chat || chat.user_id !== u.id || !hubModel) return fail(msg.chatId, 'Invalid chat or model.');
        if (chat.mode === 'code' && !allowed('code.use')) return fail(msg.chatId, 'You do not have permission to do that.');
        let routedInfo = null;
        let baseModel = hubModel;
        if (isRouter(hubModel)) {
          const probe = [{ role: 'user', content: msg.type === 'regenerate' || msg.type === 'continue' ? db.messages.lastUserText(chat.id) : content }];
          const routed = resolveRouted(hubModel, probe, attachments, (id) => resolveModel(id, u));
          if (!routed.model) return fail(msg.chatId, routed.routed?.error || 'This router could not pick a model.');
          baseModel = routed.model;
          routedInfo = routed.routed;
        }
        const model = applyKwargs(baseModel, requestedKwargs(msg), can(u, 'chats.advanced'));
        if (!model) return fail(msg.chatId, 'Invalid chat or model.');
        if (model.unavailable && !can(u, 'models.unavailable')) return fail(msg.chatId, model.unavailable_reason || 'This model is currently unavailable.');
        if (chat.mode === 'code' && model.code_allowed === 0) return fail(msg.chatId, 'This model is not available in Code. Pick another model.');
        if (chat.ended) return fail(msg.chatId, 'This conversation was ended by the assistant and can no longer be continued.');
        const budget = budgetStatus(u);
        if (budget.enforce && budget.state === 'over') return fail(msg.chatId, 'You have reached your monthly usage budget. It resets at the start of next month.');
        const tooMany = messageRefusal(u);
        if (tooMany) return fail(chat.id, tooMany);
        const verdict = await screenPrompt(u, msg.type === 'chat' || msg.type === 'edit' ? content : db.messages.lastUserText(chat.id), msg.modelId);
        if (!verdict.allowed) return fail(chat.id, blockedMessage(verdict));
        if (live.activeTurn(chat.id)) return fail(chat.id, 'A reply is already being generated in this chat. Wait for it to finish, or stop it first.');

        const sandboxLimit = sandboxCap(u);
        const codeMode = chat.mode === 'code';
        const webSearchOn = (codeMode || !!msg.webSearch) && websearch.webSearchAvailable() && model.web_search_allowed !== 0;
        ensureChain(chat.id);

        const placed = placeUserMessage(msg, chat, content, attachments);
        if (placed.error) return fail(chat.id, placed.error);
        if (placed.added && codeMode && attachments.length) sendFrame({ type: 'files', chatId: chat.id, files: importAttachments(chat, attachments, sandboxLimit) });

        if (routedInfo) sendFrame({ type: 'routed', chatId: chat.id, ...routedInfo });
        const queueOn = getSetting('model_queue', '0') === '1';
        const styleText = styleTextFor(u.id, msg.styleId);
        live.beginTurn(u.id, chat.id, model.id);
        ownsTurn = true;
        try {
          await runQueued(queueOn, model.id,
            () => liveSend({ type: 'queued', chatId: chat.id }),
            () => runCompletion({
              chat, model, extended: !!msg.extended, sandboxOn: codeMode, sandboxCap: sandboxLimit, webSearchOn,
              callMode: !!msg.call, styleText, client, resume: placed.resume || null, plan: codeMode && !!msg.plan, interactive: true
            }));
        } finally { live.endTurn(chat.id); }
      } catch (err) {
        console.error('[ws chat]', err);
        fail(msg.chatId, String(err.message || err), ownsTurn ? liveSend : sendFrame);
      }
    });

    ws.on('error', () => {});
    ws.on('close', () => {
      const st = clients.get(ws);
      if (st) {
        st.steers.clear();
        for (const c of st.aborts.values()) c.abort();
        st.aborts.clear();
      }
      clients.delete(ws);
      if (st?.presence) broadcastPresence();
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of clients.keys()) {
      if (ws.isAlive === false) { try { ws.terminate(); } catch {} continue; }
      ws.isAlive = false;
      try { ws.ping(); } catch { try { ws.terminate(); } catch {} }
    }
  }, HEARTBEAT_MS);
  heartbeat.unref();
  wss.on('close', () => clearInterval(heartbeat));
  wss.on('error', (err) => console.error('[ws]', err.message));

  return wss;
}