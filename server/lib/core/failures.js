import crypto from 'crypto';
import { can } from '../authz/effective.js';
import { logAudit } from '../audit/audit.js';
import { isContextOverflowError } from '../catalog/llamacpp.js';

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const REF_LENGTH = 8;

const SETUP = 'This model is not set up correctly. Contact your administrator.';
const BUSY = 'The model is busy right now. Try again in a moment.';
const UNREACHABLE = 'The model cannot be reached right now. Try again later, or contact your administrator.';
const TOO_LONG = 'This conversation is too long for the model. Start a new chat, or send fewer attachments.';
const FAILED = 'The model could not finish this reply. Try again, or contact your administrator.';

const PLAIN = { __proto__: null, setup: SETUP, busy: BUSY, unreachable: UNREACHABLE, too_long: TOO_LONG, failed: FAILED };
const SETUP_STATUS = new Set([401, 402, 403, 404]);
const BUSY_STATUS = new Set([429, 503, 529]);

export const seesDetails = (user) => can(user, 'admin.panel');

export function failureReason(err) {
  if (err?.code === 'EGRESS_BLOCKED') return 'setup';
  if (err?.code === 'UNREACHABLE') return 'unreachable';
  if (err?.upstream === 413 || isContextOverflowError(err)) return 'too_long';
  if (SETUP_STATUS.has(err?.upstream)) return 'setup';
  if (BUSY_STATUS.has(err?.upstream)) return 'busy';
  return 'failed';
}

function reference() {
  const code = Array.from(crypto.randomBytes(REF_LENGTH), b => LETTERS[b % LETTERS.length]).join('');
  return code.slice(0, 4) + '-' + code.slice(4);
}

export function replyFailure(err, user, { source, model = null, unlisted = false }) {
  if (err?.status >= 400 && err.status < 500) return { error: err.message };
  const reason = failureReason(err);
  const ref = reference();
  console.error(`[${source}] ${ref}`, err);
  if (!unlisted) {
    logAudit({ user }, 'reply.failed', { type: 'model', id: model?.id || null, meta: { ref, reason, ...(err?.upstream ? { status: err.upstream } : {}), model: model?.display_name || '' } });
  }
  return { error: PLAIN[reason], ref, ...(seesDetails(user) ? { detail: String(err?.message || err) } : {}) };
}

export function savedFailure(user, m) {
  if (!m.failure) return null;
  const { error, ref = '', detail = '' } = m.failure;
  return { message: error, reference: ref, detail: seesDetails(user) ? detail : '' };
}

export function toolFailure(e, user, plain) {
  if (seesDetails(user)) return String(e?.message || e);
  return plain;
}