import * as toolproto from '../shared/toolproto.js';
import { recordIndexFrom, replaceRecords, stripMarkers, stripPartialMarkers, stripThinkMarks } from './records.js';

const TOOL_FENCE_RE = /```tool[\s\S]*?```/g;

function removeToolBlocks(text, onCall) {
  let s = String(text || '');
  const { calls, live } = toolproto.scanTools(s);
  for (let i = calls.length - 1; i >= 0; i--) {
    if (onCall) onCall(calls[i].call);
    s = s.slice(0, calls[i].start) + s.slice(calls[i].end);
  }
  if (live && live.start != null) {
    const after = toolproto.scanTools(s).live;
    if (after && after.start != null) {
      const next = recordIndexFrom(s, after.start);
      s = s.slice(0, after.start) + (next === -1 ? '' : s.slice(next));
    }
  }
  return s;
}

export function plainSnippet(text, cap = 400) {
  return stripPartialMarkers(stripToolSyntax(text)).replace(/\s+/g, ' ').trim().slice(0, cap);
}

export function stripToolBlocks(text) {
  return removeToolBlocks(text).replace(TOOL_FENCE_RE, '');
}

export function stripToolSyntax(text) {
  return stripMarkers(removeToolBlocks(text)).replace(TOOL_FENCE_RE, '');
}

export function readableText(text) {
  return stripToolSyntax(text).replace(/\n{3,}/g, '\n\n').trim();
}

export function historyText(text) {
  const counts = new Map();
  let failed = 0;
  const answers = [];
  const note = (tool, isFail) => {
    const name = String(tool || '').trim();
    if (!name) return;
    counts.set(name, (counts.get(name) || 0) + 1);
    if (isFail) failed++;
  };

  let s = removeToolBlocks(text, call => note(call && call.tool, false));
  s = replaceRecords(s, (d) => {
    const c = d && d.call;
    if (!c || !c.tool) return '';
    if (c.tool === 'ask_user' && d.result && d.result.ok && d.result.answer) {
      answers.push(`"${d.result.question}" → ${d.result.answer}`);
      return '';
    }
    note(c.tool, !!(d.result && d.result.ok === false));
    return '';
  });
  s = stripThinkMarks(s).replace(TOOL_FENCE_RE, '');

  const qa = answers.length ? `[Answers the user gave to your questions in this turn: ${answers.join('; ')}.]` : '';
  if (!counts.size) {
    if (!qa) return s;
    const body = s.replace(/\n{3,}/g, '\n\n').trim();
    return body ? body + '\n\n' + qa : qa;
  }
  const parts = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tool, n]) => (n > 1 ? `${tool} ×${n}` : tool));
  const tail = `[Tools already run in this turn: ${parts.join(', ')}${failed ? `; ${failed} failed` : ''}. Their results are already applied, and the workspace listing above is the current truth. Do not describe these calls in text; make new tool calls for anything still to do.]`;
  const body = s.replace(/\n{3,}/g, '\n\n').trim();
  const end = qa ? tail + '\n' + qa : tail;
  return body ? body + '\n\n' + end : end;
}