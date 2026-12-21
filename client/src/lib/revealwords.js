
const OPAQUE = /(?:^|\s)(?:katex|math)(?:\s|$|-)/;

function opaque(node) {
  if (node.tagName === 'pre' || node.tagName === 'code') return true;
  const cn = node.properties && node.properties.className;
  if (!cn) return false;
  return OPAQUE.test(Array.isArray(cn) ? cn.join(' ') : String(cn));
}

function split(node) {
  const kids = node.children;
  if (!kids || !kids.length) return;
  const out = [];
  for (const kid of kids) {
    if (kid.type !== 'text') {
      if (kid.type === 'element' && !opaque(kid)) split(kid);
      out.push(kid);
      continue;
    }
    for (const part of kid.value.split(/(\s+)/)) {
      if (!part) continue;
      if (!part.trim()) out.push({ type: 'text', value: part });
      else out.push({ type: 'element', tagName: 'span', properties: { className: ['rv-word'] }, children: [{ type: 'text', value: part }] });
    }
  }
  node.children = out;
}

export function rehypeRevealWords() {
  return (tree) => split(tree);
}