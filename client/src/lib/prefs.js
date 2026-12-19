import { paletteFor, paletteChain } from './palettes.js';
import { layoutOf } from './layout.js';
import { DEFAULT_PRESET, isPreset } from './presets.js';
import { syncFavicon } from './favicon.js';
import { oledLevel } from './oled.js';

export function prefersDark() {
  return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
}
export function currentPreset() {
  const attr = document.documentElement.getAttribute('data-preset');
  if (isPreset(attr)) return attr;
  try { const s = localStorage.getItem('oq-preset'); if (isPreset(s)) return s; } catch {}
  return DEFAULT_PRESET;
}
export function applyPrefs(prefs, preset) {
  const root = document.documentElement;
  const p = isPreset(preset) ? preset : currentPreset();
  root.setAttribute('data-preset', p);
  const layout = layoutOf(p);
  root.setAttribute('data-layout', layout.id);
  try { localStorage.setItem('oq-preset', p); } catch {}
  const pal = paletteFor(prefs?.theme, p, prefersDark());
  root.setAttribute('data-theme', pal.mode);
  root.setAttribute('data-palette', paletteChain(pal.id).join(' '));
  try { localStorage.setItem('oq-palette', pal.id); } catch {}
  root.setAttribute('data-density', prefs?.density === 'compact' ? 'compact' : 'comfortable');
  root.setAttribute('data-read', prefs?.readWidth === 'wide' ? 'wide' : 'normal');
  const cursorOn = prefs?.streamCursor == null ? layout.cursor.on : !!prefs.streamCursor;
  const cursorStyle = prefs?.cursorStyle || layout.cursor.style;
  root.setAttribute('data-cursor', cursorOn ? (cursorStyle === 'circle' ? 'circle' : 'block') : 'off');
  root.setAttribute('data-oled', oledLevel(prefs));
  const blink = Math.max(150, Math.min(2000, parseInt(prefs?.cursorBlinkMs) || 500));
  const pulse = Math.max(300, Math.min(4000, parseInt(prefs?.cursorPulseMs) || 1000));
  root.style.setProperty('--caret-blink', blink + 'ms');
  root.style.setProperty('--caret-cycle', (blink * 2) + 'ms');
  root.style.setProperty('--caret-pulse', pulse + 'ms');
  applyUserFont();
  syncFavicon();
}

export const APP_FONTS = new Set(['literata', 'newsreader', 'sans']);
const LEGACY_FONT_IDS = { __proto__: null, serif: 'literata', sourceserif: 'literata' };

export function appFontId(v) {
  const id = LEGACY_FONT_IDS[v] || v;
  return APP_FONTS.has(id) ? id : 'literata';
}

export const USER_FONT_KEY = 'oq-user-font';
export const UI_FONT_KEY = 'oq-ui-font';
export const USER_FONTS = {
  __proto__: null,
  literata: { stack: "'Literata Variable'", weight: 300, strong: 600, greeting: 290 },
  newsreader: { stack: "'Newsreader Variable'", weight: 420, strong: 615, greeting: 390 },
  sans: { stack: "'Open Sans'", weight: 400, strong: 600, greeting: 390 },
};
const LEGACY_USER_FONT_IDS = { __proto__: null, serif: 'literata', sourceserif: 'literata' };

function userFontId(v) {
  const id = LEGACY_USER_FONT_IDS[v] || v;
  return USER_FONTS[id] ? id : 'default';
}
function readFont(key) {
  try { return userFontId(localStorage.getItem(key)); } catch { return 'default'; }
}
function storeFont(key, font) {
  try { if (font === 'default') localStorage.removeItem(key); else localStorage.setItem(key, font); } catch {}
}
export function getUserFont() {
  return readFont(USER_FONT_KEY);
}
export function getUiFont() {
  return readFont(UI_FONT_KEY);
}
export function applyUserFont(response, ui) {
  const root = document.documentElement;
  const pick = USER_FONTS[response || getUserFont()];
  const uiPick = USER_FONTS[ui || getUiFont()];
  if (uiPick) root.style.setProperty('--font-sans', uiPick.stack);
  else root.style.removeProperty('--font-sans');
  if (pick) {
    root.style.setProperty('--font-serif', pick.stack);
    root.style.setProperty('--prose-weight', String(pick.weight));
    root.style.setProperty('--prose-strong', String(pick.strong));
    root.style.setProperty('--greeting-weight', String(pick.greeting));
  } else {
    root.style.removeProperty('--font-serif');
    root.style.removeProperty('--prose-weight');
    root.style.removeProperty('--prose-strong');
    root.style.removeProperty('--greeting-weight');
  }
}
export function themeFonts() {
  const root = document.documentElement;
  applyUserFont('default', 'default');
  const style = getComputedStyle(root);
  const found = { ui: style.getPropertyValue('--font-sans'), response: style.getPropertyValue('--font-serif') };
  applyUserFont();
  const idOf = (stack) => Object.keys(USER_FONTS).find(id => stack.includes(USER_FONTS[id].stack.replace(/'/g, ''))) || null;
  return { ui: idOf(found.ui), response: idOf(found.response) };
}
export function setUserFont(v) {
  const font = userFontId(v);
  storeFont(USER_FONT_KEY, font);
  applyUserFont(font, getUiFont());
}
export function setUiFont(v) {
  const font = userFontId(v);
  storeFont(UI_FONT_KEY, font);
  applyUserFont(getUserFont(), font);
}

const REOPEN_SETTINGS_KEY = 'oq-reopen-settings';

export function reopenSettingsAfterReload(tab) {
  try { sessionStorage.setItem(REOPEN_SETTINGS_KEY, tab); } catch {}
}

export function takeSettingsToReopen() {
  try {
    const tab = sessionStorage.getItem(REOPEN_SETTINGS_KEY);
    sessionStorage.removeItem(REOPEN_SETTINGS_KEY);
    return tab || null;
  } catch { return null; }
}