export const VISUAL_LANG = 'visual';
export const VISUAL_MAX_HEIGHT = 3000;

const SCRIPT_BLOCK = /<script\b[^>]*>[\s\S]*?(?:<\/script\s*>|$)/gi;
const SCRIPT_OPEN = /<script\b[^>]*$/i;

export function withoutScripts(html) {
  return String(html || '').replace(SCRIPT_BLOCK, '').replace(SCRIPT_OPEN, '');
}

export function writingVisual(text) {
  const open = String(text || '').lastIndexOf('```' + VISUAL_LANG);
  return open !== -1 && text.indexOf('\n```', open + 3 + VISUAL_LANG.length) === -1;
}

export function hasScripts(html) {
  return /<script\b/i.test(String(html || ''));
}

export const PROMOTABLE_LANGS = new Set(['html', 'svg', '']);

const FULL_DOCUMENT = /<!doctype|<html[\s>]|<head[\s>]|<body[\s>]/i;
const THEME_TOKEN = /var\(\s*--(?:color|chart)-/;
const SHAPE_CLASS = /class\s*=\s*["'][^"']*\bc-(?:gray|blue|teal|green|amber|coral|red|purple|pink)\b/;

export function looksVisual(html) {
  const s = String(html || '');
  if (FULL_DOCUMENT.test(s)) return false;
  if (THEME_TOKEN.test(s) || SHAPE_CLASS.test(s)) return true;
  return /\bnew\s+Chart\s*\(/.test(s) && !/<script\b[^>]*\bsrc\s*=/i.test(s);
}

export function usesChart(html) {
  const s = String(html || '');
  return /\bnew\s+Chart\s*\(|\bChart\.\w/.test(s) || /<script\b[^>]*\bsrc\s*=\s*["'][^"']*chart/i.test(s);
}

export function visualLabel(html) {
  const s = String(html || '');
  const aria = /\baria-label\s*=\s*"([^"]{1,160})"/i.exec(s);
  if (aria) return aria[1].trim();
  const heading = /<h[1-6]\b[^>]*>([\s\S]{1,300}?)<\/h[1-6]>/i.exec(s);
  return heading ? heading[1].replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim() : '';
}

function channels(color) {
  const c = String(color || '').trim();
  let m = /^#([0-9a-f]{3,8})$/i.exec(c);
  if (m) {
    let hex = m[1];
    if (hex.length === 3 || hex.length === 4) hex = hex.split('').map(ch => ch + ch).join('');
    if (hex.length !== 6 && hex.length !== 8) return null;
    const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
    return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16), a];
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(c);
  if (!m) return null;
  const a = m[4] == null ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
  return [Number(m[1]), Number(m[2]), Number(m[3]), a];
}

export function fade(color, amount) {
  const rgb = channels(color);
  if (!rgb) return `color-mix(in srgb, ${color} ${Math.round(amount * 100)}%, transparent)`;
  const a = Math.round(rgb[3] * amount * 1000) / 1000;
  return `rgba(${Math.round(rgb[0])}, ${Math.round(rgb[1])}, ${Math.round(rgb[2])}, ${a})`;
}

const CHART_COLORS = {
  light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
  dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263']
};

export function visualTheme(get, scheme) {
  const mode = scheme === 'light' ? 'light' : 'dark';
  const text = get('--text') || (mode === 'light' ? '#121212' : '#f3f2ec');
  const surface = get('--surface');
  const surface2 = get('--surface-2');
  const page = get('--bg');
  const accent = get('--accent');
  const vars = {
    '--color-text-primary': text,
    '--color-text-secondary': fade(text, 0.65),
    '--color-text-tertiary': fade(text, 0.45),
    '--color-text-ghost': fade(text, 0.3),
    '--color-background-primary': surface,
    '--color-background-secondary': surface2,
    '--color-background-tertiary': page,
    '--color-border-primary': fade(text, 0.4),
    '--color-border-secondary': fade(text, 0.3),
    '--color-border-tertiary': fade(text, 0.15),
    '--color-accent': accent,
    '--text-primary': text,
    '--text-secondary': fade(text, 0.65),
    '--text-muted': fade(text, 0.5),
    '--surface-0': page,
    '--surface-1': surface,
    '--surface-2': surface2,
    '--border': fade(text, 0.12),
    '--border-strong': fade(text, 0.24),
    '--accent': accent,
    '--font-sans': get('--font-sans') || 'system-ui, sans-serif',
    '--font-mono': get('--font-mono') || 'ui-monospace, monospace'
  };
  CHART_COLORS[mode].forEach((c, i) => { vars['--chart-' + (i + 1)] = c; });
  return { scheme: mode, vars };
}

export function firstFamily(stack) {
  const first = String(stack || '').split(',')[0] || '';
  return first.trim().replace(/^["']|["']$/g, '');
}