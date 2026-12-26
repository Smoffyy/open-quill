const RELEASE_HEADING = /^## \[([^\]]+)\]\s*[-\u2014]?\s*(.*)$/;
const TITLE_LIMIT = 90;

export const normalize = (text) => String(text || '').replace(/\r\n/g, '\n');

function titleOf(entry) {
  const item = entry.split('\n')[0];
  const lead = /^\*\*(.+?)\*\*/.exec(item);
  const text = (lead ? lead[1] : item).replace(/[*`]/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim();
  if (lead || text.length <= TITLE_LIMIT) return text.replace(/[.:]$/, '');
  return text.slice(0, TITLE_LIMIT).replace(/\s+\S*$/, '') + '…';
}

function readGroups(parts) {
  const groups = new Map();
  for (const part of parts) {
    const [heading, ...rest] = part.split('\n');
    const name = heading.trim();
    const text = rest.join('\n').trim();
    const titles = text.split(/^- /m).slice(1).map(titleOf);
    const known = groups.get(name);
    if (known) {
      known.text += '\n' + text;
      known.titles.push(...titles);
    } else groups.set(name, { name, text, titles });
  }
  return [...groups.values()];
}

export function parseChangelog(text) {
  return normalize(text).split(/^(?=## \[)/m).filter(part => RELEASE_HEADING.test(part.split('\n')[0])).map(part => {
    const [heading, ...rest] = part.split('\n');
    const [, version, when] = RELEASE_HEADING.exec(heading);
    const [intro, ...groups] = rest.join('\n').replace(/^---\s*$/gm, '').trim().split(/^### /m);
    return { version, date: /^\d{4}-\d{2}-\d{2}/.exec(when)?.[0] || '', intro: intro.trim(), groups: readGroups(groups) };
  });
}

export function parsePage(text) {
  const source = normalize(text);
  const front = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(source);
  const meta = {};
  for (const line of front ? front[1].split('\n') : []) {
    const field = /^([\w-]+):\s*(.*)$/.exec(line);
    if (field) meta[field[1]] = field[2].trim();
  }
  return { meta, body: source.slice(front ? front[0].length : 0).trim() };
}

export function lineOf(version) {
  const [major, minor] = version.split('.');
  return major.length === 4 ? `${major}.${minor}` : major;
}

export function kindOf(version) {
  const [major, minor, patch] = version.split('.').map(Number);
  if (patch) return 'patch';
  return minor || major > 2000 ? 'update' : 'major';
}

export const slugOf = (version) => (kindOf(version) === 'major' ? lineOf(version) : version);

export function firstSentence(text) {
  const plain = normalize(text).trim().split(/\n\s*\n/)[0].replace(/\s+/g, ' ');
  return /^.*?[.!?](?=\s|$)/.exec(plain)?.[0] || plain;
}