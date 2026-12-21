
function splitTail(rest) {
  const parts = rest.split(/[.\-_]/).filter(Boolean);
  let channel = '';
  const build = [];
  for (const p of parts) {
    if (!channel) {
      const m = /^([A-Za-z]+)(\d+)?$/.exec(p);
      if (m) { channel = m[1]; if (m[2]) build.push(m[2]); continue; }
    }
    build.push(p);
  }
  return { channel, build: build.join('.') };
}

export function parseVersion(v) {
  const s = String(v || '').trim().replace(/^v(?=\d)/i, '');
  if (!s) return null;
  const core = s.split('+')[0];
  const i = core.indexOf('-');
  const base = i === -1 ? core : core.slice(0, i);
  const rest = i === -1 ? '' : core.slice(i + 1);
  const { channel, build } = rest ? splitTail(rest) : { channel: '', build: '' };
  const year = (base.match(/^(\d{4})/) || [])[1] || '';
  return { full: s, base, channel, build, year };
}

export function capitalize(word) {
  const s = String(word || '');
  return s ? s[0].toUpperCase() + s.slice(1) : '';
}