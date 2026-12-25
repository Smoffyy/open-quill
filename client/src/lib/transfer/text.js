export function fence(code, lang = '') {
  const longest = Math.max(2, ...[...String(code).matchAll(/`+/g)].map(m => m[0].length));
  const mark = '`'.repeat(longest + 1);
  return `${mark}${lang}\n${String(code).replace(/\n+$/, '')}\n${mark}`;
}

export const joinText = (parts) => parts.map(p => String(p || '').trim()).filter(Boolean).join('\n\n');

export const missingNote = (name) => `*(attachment: ${name})*`;