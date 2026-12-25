import crypto from 'crypto';
import { can } from '../authz/effective.js';
import { modelRow } from '../catalog/models.js';
import { seal, unseal } from '../identity/seal.js';
import { filterRecords, readRecords, stripThinkMarks, markersIn } from '../context/records.js';
import { stripToolBlocks } from '../context/history.js';

export const OPEN = { thinking: 'shown', tools: false };

export function thinkingView(model) {
  if (model.reasoning_collapsible !== 0) return 'shown';
  return model.hide_thinking ? 'hidden' : 'status';
}

export const hidesTool = (model, tool) => !!model.hide_tool_calls && tool !== 'ask_user';

export function limitsFor(user, model) {
  if (can(user, 'admin.models')) return OPEN;
  return { thinking: thinkingView(model), tools: !!model.hide_tool_calls };
}

function limitsOn(user, m) {
  if (m.role !== 'assistant' || can(user, 'admin.models')) return OPEN;
  const model = m.model_id ? modelRow(m.model_id, user) : null;
  const unknown = m.model_id ? m.thinking_view || 'hidden' : 'shown';
  return {
    thinking: model ? thinkingView(model) : unknown,
    tools: !!model?.hide_tool_calls || readRecords(m.content).some(r => r.hidden)
  };
}

const isQuestion = (record) => record?.call?.tool === 'ask_user';

export function visibleMarkers(text, limits) {
  const kept = limits.tools ? filterRecords(text, isQuestion) : text;
  return limits.thinking === 'hidden' ? stripThinkMarks(kept) : kept;
}

export function visibleContent(text, limits) {
  if (limits.thinking !== 'hidden' && !limits.tools) return text;
  return visibleMarkers(limits.tools ? stripToolBlocks(text) : text, limits).trimStart();
}

export function visibleReply(user, m) {
  const limits = limitsOn(user, m);
  const content = visibleContent(m.content || '', limits);
  if (limits.thinking !== 'shown') return { content, reasoning: '', segs: null, segMs: null };
  return {
    content, reasoning: m.reasoning || '',
    segs: Array.isArray(m.reasoning_segs) ? m.reasoning_segs : null,
    segMs: Array.isArray(m.reasoning_seg_ms) ? m.reasoning_seg_ms : null
  };
}

export function keepHidden(user, m, edited) {
  const limits = limitsOn(user, m);
  const hidden = markersIn(m.content).filter(mark => !visibleMarkers(mark, limits));
  return hidden.map(mark => `\n\n${mark}\n`).join('') + edited;
}

const digest = (text) => crypto.createHash('sha256').update(text).digest('base64');

export function sealReply(userId, shown, reply) {
  return seal(JSON.stringify({ ...reply, userId, shown: digest(shown) }));
}

export function openReply(sealed, userId, shown) {
  let reply = null;
  try { reply = JSON.parse(unseal(sealed) || 'null'); } catch {}
  if (reply?.userId !== userId) return null;
  return { ...reply, content: reply.shown === digest(shown) ? reply.content : shown };
}