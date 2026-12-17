const HEADING = /^## \[([^\]\r\n]+)\](.*)$/gm;

export function changelogEntries(text) {
  return [...String(text || '').matchAll(HEADING)].map(([line, version, rest]) => {
    const date = rest.replace(/^\s*-\s*/, '').trim();
    return {
      version: version.trim(),
      date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '',
      heading: line.trim()
    };
  });
}

export const latestEntry = (text) => changelogEntries(text)[0] || null;

export const entryFor = (text, version) => changelogEntries(text).find(e => e.version === version) || null;