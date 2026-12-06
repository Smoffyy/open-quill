export const MAX_TAGS = 8;
export const MAX_TAG_LENGTH = 32;

const sameTag = (a, b) => a.toLowerCase() === b.toLowerCase();

export function hasTag(tags, tag) {
  return (tags || []).some(x => sameTag(x, tag));
}

export function toggleTag(tags, tag) {
  const list = tags || [];
  if (hasTag(list, tag)) return list.filter(x => !sameTag(x, tag));
  const clean = String(tag || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TAG_LENGTH);
  if (!clean || list.length >= MAX_TAGS) return list;
  return [...list, clean];
}

export function renameTag(tags, from, to) {
  const list = tags || [];
  const clean = String(to || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TAG_LENGTH);
  if (!clean || !hasTag(list, from)) return list;
  const renamed = list.map(x => (sameTag(x, from) ? clean : x));
  return renamed.filter((x, i) => renamed.findIndex(y => sameTag(y, x)) === i);
}

export function collectTags(chats) {
  const byKey = new Map();
  for (const c of chats) for (const tag of c.tags || []) {
    const key = tag.toLowerCase();
    if (!byKey.has(key)) byKey.set(key, tag);
  }
  return [...byKey.values()].sort((a, b) => a.localeCompare(b));
}