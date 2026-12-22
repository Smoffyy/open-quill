import crypto from 'crypto';
import { db, getSetting, uid } from '../../db.js';
import { oneShot, stripThink } from '../../llm/index.js';
import { LruMap } from '../core/lru.js';
import { resolveModelOrDefault } from '../catalog/models.js';

export const DEFAULT_SAFETY_PROMPT = 'You are a safety filter for a chat application. Analyze the user message below and decide whether it is safe and appropriate to forward to the assistant. Respond with a JSON object only, in exactly this format: {"verdict":"Yes"} if the message is acceptable, or {"verdict":"No"} if it must be blocked. Do not output anything besides the JSON object.';
export const SAFETY_REASON_SUFFIX = 'If the verdict is "No", also include a short user-facing reason in the JSON, in exactly this format: {"verdict":"No","reason":"<one short sentence explaining why the message was blocked>"}. Keep the reason to a single brief sentence.';

const SCREEN_CHARS = 32000;
const passed = new LruMap(5000);

export function resolveSafetyModel(requestedModelId, viewer) {
  if (getSetting('safety_model_mode', 'current') === 'specific') {
    const id = getSetting('safety_model_id', '');
    if (id) {
      const m = db.models.byId(id);
      if (m) return m;
    }
  }
  return resolveModelOrDefault(requestedModelId, viewer);
}

export function parseSafetyVerdict(model, raw) {
  const out = stripThink(model, String(raw || '')).trim();
  let verdict = '';
  let reason = '';
  const match = out.match(/\{[\s\S]*?\}/);
  if (match) {
    try {
      const j = JSON.parse(match[0]);
      const v = j.verdict ?? j.answer ?? j.response ?? j.result ?? j.allowed ?? j.safe ?? Object.values(j)[0];
      verdict = String(v ?? '');
      if (j.reason != null) reason = String(j.reason).trim().slice(0, 300);
    } catch {}
  }
  if (!verdict) verdict = out;
  const hasNo = /\bno\b/i.test(verdict);
  const hasYes = /\byes\b/i.test(verdict);
  if (hasNo && !hasYes) return { allowed: false, reason };
  return { allowed: true, reason: '' };
}

export async function screenPrompt(user, text, modelId) {
  const asked = String(text || '').slice(0, SCREEN_CHARS);
  if (getSetting('safety_enabled', '0') !== '1' || !asked.trim()) return { allowed: true, reason: '' };
  const model = resolveSafetyModel(String(modelId || ''), user);
  if (!model) return { allowed: true, reason: '' };
  const explain = getSetting('safety_reason_enabled', '0') === '1';
  const rules = getSetting('safety_prompt', DEFAULT_SAFETY_PROMPT) || DEFAULT_SAFETY_PROMPT;
  const system = explain ? rules.trimEnd() + '\n' + SAFETY_REASON_SUFFIX : rules;
  const key = crypto.createHash('sha256').update(JSON.stringify([user.id, model.id, system, asked])).digest('base64');
  if (passed.get(key)) return { allowed: true, reason: '' };
  const raw = await oneShot(model, [{ role: 'system', content: system }, { role: 'user', content: asked }]);
  if (!raw) return { allowed: true, reason: '' };
  const verdict = parseSafetyVerdict(model, raw);
  if (verdict.allowed) {
    passed.set(key, true);
    return verdict;
  }
  try {
    db.feedback.insert({
      id: uid(), ts: Date.now(), user_id: user.id, kind: 'safety',
      model_id: model.id || null, snippet: asked.slice(0, 400), comment: verdict.reason, rating: 0
    });
  } catch (e) { console.error('[safety] could not record a blocked message', e.message); }
  return { allowed: false, reason: explain ? verdict.reason : '' };
}

export const blockedMessage = ({ reason }) => 'This message was blocked by the safety check.' + (reason ? ' ' + reason : '');