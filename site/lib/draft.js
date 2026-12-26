import { firstSentence, normalize } from './parse.js';

const FEATURES = 4;
const LISTED = 8;

function readItems(group) {
  return (group?.text || '').split(/^- /m).slice(1).map(item => {
    const [, title, rest] = /^\*\*(.+?)\*\*\s*-?\s*([\s\S]*)$/.exec(item.trim()) || [null, '', item.trim()];
    const text = rest.trim();
    return { title: title.replace(/\.$/, ''), text: text.charAt(0).toUpperCase() + text.slice(1) };
  });
}

const listed = (items) => items.map(({ title, text }) => (title ? `**${title}.** ${text}` : text)).join('\n\n');

export function draftPage(release, notes) {
  const items = (name) => readItems(release.groups.find(g => g.name === name));
  const added = items('Added');
  const changed = items('Changed');
  const summary = firstSentence(notes);
  const parts = [
    `---\nsummary: ${summary}\ncredit: \n---`,
    `## Introduction\n\n${normalize(notes).trim().slice(summary.length).trim()}`.trim(),
    ...added.slice(0, FEATURES).map(({ title, text }) => `## ${title || 'New'}\n\n${text}`)
  ];
  const more = added.slice(FEATURES, FEATURES + LISTED);
  if (more.length) parts.push(`## Also new\n\n${listed(more)}`);
  if (changed.length) parts.push(`## What changed\n\n${listed(changed.slice(0, LISTED))}`);
  return parts.join('\n\n');
}