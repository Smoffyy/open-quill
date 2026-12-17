let loading = null;
let seq = 0;

const FENCE_OPEN = /^[\s>]*(`{3,}|~{3,})/;
const FENCE_CLOSE = /^[\s>]*(`{3,}|~{3,})\s*$/;

export function fenceOpen(source) {
  const lines = String(source || '').trimEnd().split(/\r?\n/);
  const open = FENCE_OPEN.exec(lines[0]);
  if (!open) return false;
  if (lines.length < 2) return true;
  const close = FENCE_CLOSE.exec(lines[lines.length - 1]);
  return !(close && close[1][0] === open[1][0] && close[1].length >= open[1].length);
}

export function isDarkMode() {
  return typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') !== 'light';
}

export function subscribeThemeMode(fn) {
  if (typeof MutationObserver === 'undefined') return () => { };
  const mo = new MutationObserver(fn);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => mo.disconnect();
}

export async function renderMermaid(code, dark, fontFamily) {
  if (!loading) loading = import('mermaid').then(m => m.default);
  const mermaid = await loading;
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, theme: dark ? 'dark' : 'default', fontFamily });
  const { svg } = await mermaid.render('oq-mermaid-' + (++seq), code);
  return svg;
}