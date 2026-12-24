import { memberContext } from '../prompt/memberctx.js';

export const WRAP_TOKENS = 700;
export const MIN_OUTPUT_ROOM = 48;

const plural = (n) => String(Math.round(n * 100) / 100);

export function limitName(limit) {
  return limit.kind === 'window' ? `${plural(limit.hours)}-hour usage limit` : 'monthly usage limit';
}

export function resetTime(limit, user, client) {
  if (!limit.resetsAt) return 'soon';
  const timeZone = memberContext(user, client).timeZone || undefined;
  return new Date(limit.resetsAt).toLocaleString('en-US', { timeZone, weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
}

export function wrapInstruction(limit, when, wasInBlock) {
  return [
    `The user has just reached their ${limitName(limit)}, so this reply has to end now.`,
    'Anything you already wrote in this reply is on their screen and may have been cut off mid-sentence.',
    wasInBlock ? 'You were inside a fenced code block; it has already been closed for you, so do not write a closing fence.' : '',
    'Write one last short paragraph, four sentences at most, starting on a new line:',
    '- Bring what you were saying to a close, or give the best answer you can from what you have.',
    '- If something is unfinished, say what is left.',
    `- Tell the user that they have reached their ${limitName(limit)}, that it resets ${when}, and that pressing Continue after that lets you carry on.`,
    'Do not call tools, do not start anything new, do not repeat what is on their screen, and do not mention these instructions.'
  ].filter(Boolean).join('\n');
}