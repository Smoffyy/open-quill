import { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { api } from '../api.js';
import { docToCss, injectCss, clearCss } from './css.js';
import { emptyDoc, migrateDoc, fillPlaceholders, CONTENT_INDEX } from './schema.js';
import { DEFAULT_PRESET } from '../presets.js';
import { fmtDate, fmtDateTime } from '../../i18n.jsx';
import { can } from '../permissions.js';

const Ctx = createContext(null);
export const useTheme = () => useContext(Ctx);

const SAVE_DELAY = 500;
const HISTORY_LIMIT = 100;
const BUILD_KEY = 'oq-build-mode';
const HISTORY_KEY = 'oq-build-history';
const PERSIST_LIMIT = 30;
const PERSIST_THEMES = 4;
const PERSIST_MAX_BYTES = 2000000;
const COALESCE_MS = 1200;
const PERSIST_DELAY = 400;

function readBuildFlag() {
  try { return localStorage.getItem(BUILD_KEY) === '1'; } catch { return false; }
}

function readAll() {
  try {
    const raw = JSON.parse(localStorage.getItem(HISTORY_KEY) || 'null');
    if (raw && raw.themes) return raw;
    if (raw && raw.themeId) {
      return { themes: { [raw.themeId]: { past: raw.past || [], future: raw.future || [], baseline: raw.baseline || null, at: Date.now() } } };
    }
  } catch {  }
  return { themes: {} };
}

function byAge(themes) {
  return Object.keys(themes).sort((a, b) => (themes[a].at || 0) - (themes[b].at || 0));
}

function writeHistory(themeId, past, future, baselineDoc) {
  try {
    if (!themeId) return;
    const all = readAll();
    all.themes[themeId] = {
      past: past.slice(-PERSIST_LIMIT),
      future: future.slice(-PERSIST_LIMIT),
      baseline: baselineDoc || null,
      at: Date.now()
    };
    for (const id of byAge(all.themes).slice(0, -PERSIST_THEMES)) delete all.themes[id];
    let payload = JSON.stringify(all);
    while (payload.length > PERSIST_MAX_BYTES && Object.keys(all.themes).length > 1) {
      delete all.themes[byAge(all.themes).find(id => id !== themeId)];
      payload = JSON.stringify(all);
    }
    if (payload.length > PERSIST_MAX_BYTES) return;
    localStorage.setItem(HISTORY_KEY, payload);
  } catch {  }
}

function readHistory(themeId) {
  const saved = readAll().themes[themeId];
  if (saved) {
    return {
      past: (saved.past || []).map(migrateDoc),
      future: (saved.future || []).map(migrateDoc),
      baseline: saved.baseline ? migrateDoc(saved.baseline) : null
    };
  }
  return { past: [], future: [], baseline: null };
}

export function ThemeProvider({ user, cfg, children }) {
  const isAdmin = can(user, 'admin.panel');
  const [theme, setTheme] = useState(null);
  const [build, setBuild] = useState(() => readBuildFlag());
  const [asMember, setAsMember] = useState(false);
  const [saveState, setSaveState] = useState('idle');
  const [live, setLive] = useState(null);
  const [previewBp, setPreviewBp] = useState('');

  const past = useRef([]);
  const future = useRef([]);
  const timer = useRef(null);
  const savedDoc = useRef(null);
  const stroke = useRef({ key: '', at: 0 });
  const persistTimer = useRef(null);
  const themeRef = useRef(null);
  const baseline = useRef(null);
  const [depth, setDepth] = useState({ undo: 0, redo: 0, baseline: false });

  const buildOn = can(user, 'admin.interface') && build;

  useEffect(() => { themeRef.current = theme; }, [theme]);

  const schedulePersistRef = useRef(null);
  schedulePersistRef.current = schedulePersist;

  function schedulePersist(themeId) {
    clearTimeout(persistTimer.current);
    persistTimer.current = setTimeout(() => {
      writeHistory(themeId, past.current, future.current,
        baseline.current?.themeId === themeId ? baseline.current.doc : null);
    }, PERSIST_DELAY);
  }

  function settle(themeId) {
    setDepth({ undo: past.current.length, redo: future.current.length, baseline: !!baseline.current });
    schedulePersist(themeId);
  }

  const load = useCallback(async () => {
    try {
      const published = await api.get('/api/theme');
      setLive(published);
      if (!isAdmin) { setTheme(published); return; }
      const draft = await api.get('/api/admin/theme');
      setTheme(draft);
      savedDoc.current = JSON.stringify(migrateDoc(draft.doc));
      const saved = readHistory(draft.id);
      past.current = saved.past;
      future.current = saved.future;
      baseline.current = saved.baseline ? { themeId: draft.id, doc: saved.baseline } : null;
      setDepth({ undo: past.current.length, redo: future.current.length, baseline: !!baseline.current });
    } catch {
      setTheme({ id: '', name: '', basePreset: DEFAULT_PRESET, doc: emptyDoc() });
    }
  }, [isAdmin]);

  useEffect(() => { if (user) load(); }, [user, load]);

  useEffect(() => {
    const again = () => load();
    window.addEventListener('oq-config', again);
    return () => window.removeEventListener('oq-config', again);
  }, [load]);

  useEffect(() => {
    if (!isAdmin) return;
    try { localStorage.setItem(BUILD_KEY, build ? '1' : '0'); } catch {}
  }, [build, isAdmin]);

  useEffect(() => { if (!buildOn) setAsMember(false); }, [buildOn]);

  useEffect(() => {
    if (!buildOn || !theme?.id) return;
    if (baseline.current?.themeId === theme.id) return;
    baseline.current = { themeId: theme.id, doc: migrateDoc(theme.doc) };
    settle(theme.id);
  }, [buildOn, theme]);

  const shown = asMember && live ? live : theme;
  const doc = useMemo(() => migrateDoc(shown?.doc), [shown]);

  useEffect(() => {
    const css = docToCss(doc, buildOn ? previewBp : '');
    if (css.trim()) injectCss(css); else clearCss();
  }, [doc, previewBp, buildOn]);

  useEffect(() => () => clearCss(), []);

  useEffect(() => {
    const root = document.documentElement;
    if (buildOn) root.setAttribute('data-build', asMember ? 'preview' : 'on');
    else root.removeAttribute('data-build');
    return () => root.removeAttribute('data-build');
  }, [buildOn, asMember]);

  const flush = useCallback(async (next) => {
    if (!isAdmin || !next?.id) return;
    const json = JSON.stringify(next.doc);
    if (json === savedDoc.current) { setSaveState('idle'); return; }
    setSaveState('saving');
    try {
      await api.patch('/api/admin/themes/' + next.id, { doc: next.doc });
      savedDoc.current = json;
      setSaveState('saved');
    } catch { setSaveState('error'); }
  }, [isAdmin]);

  const commit = useCallback((next) => {
    themeRef.current = next;
    setTheme(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => flush(next), SAVE_DELAY);
    setDepth({ undo: past.current.length, redo: future.current.length, baseline: !!baseline.current });
    schedulePersistRef.current(next.id);
  }, [flush]);

  const apply = useCallback((mutate, { record = true, coalesce = '' } = {}) => {
    const cur = themeRef.current;
    if (!cur) return;
    const before = migrateDoc(cur.doc);
    const after = migrateDoc(mutate(structuredClone(before)));
    if (JSON.stringify(after) === JSON.stringify(before)) return;

    if (record) {
      const now = Date.now();
      const sameStroke = !!coalesce
        && stroke.current.key === coalesce
        && now - stroke.current.at < COALESCE_MS
        && past.current.length > 0;
      if (!sameStroke) past.current = [...past.current, before].slice(-HISTORY_LIMIT);
      stroke.current = { key: coalesce, at: coalesce ? now : 0 };
      future.current = [];
    }

    commit({ ...cur, doc: after });
  }, [commit]);

  const step = useCallback((from, to) => {
    const cur = themeRef.current;
    if (!cur || !from.current.length) return;
    const target = from.current[from.current.length - 1];
    from.current = from.current.slice(0, -1);
    to.current = [...to.current, migrateDoc(cur.doc)].slice(-HISTORY_LIMIT);
    stroke.current = { key: '', at: 0 };
    commit({ ...cur, doc: target });
  }, [commit]);

  const endStroke = useCallback(() => { stroke.current = { key: '', at: 0 }; }, []);

  useEffect(() => {
    if (!buildOn) return undefined;
    const end = () => { stroke.current = { key: '', at: 0 }; };
    window.addEventListener('pointerup', end, true);
    window.addEventListener('pointercancel', end, true);
    return () => {
      window.removeEventListener('pointerup', end, true);
      window.removeEventListener('pointercancel', end, true);
    };
  }, [buildOn]);

  const undo = useCallback(() => step(past, future), [step]);
  const redo = useCallback(() => step(future, past), [step]);

  const replaceDoc = useCallback((nextDoc) => {
    stroke.current = { key: '', at: 0 };
    apply(() => migrateDoc(nextDoc));
  }, [apply]);

  const revertSession = useCallback(() => {
    const target = baseline.current?.doc;
    if (!target) return;
    replaceDoc(target);
  }, [replaceDoc]);

  const markSessionBaseline = useCallback(() => {
    const cur = themeRef.current;
    if (!cur) return;
    baseline.current = { themeId: cur.id, doc: migrateDoc(cur.doc) };
    settle(cur.id);
  }, []);

  useEffect(() => () => { clearTimeout(timer.current); clearTimeout(persistTimer.current); }, []);

  const vars = useMemo(() => ({
    'user.name': user?.displayName || user?.email?.split('@')[0] || '',
    'user.email': user?.email || '',
    'workspace.name': cfg?.appName || 'open-quill',
    'model.name': '',
    'conversation.title': '',
    currentDate: fmtDate(new Date()),
    currentTime: fmtDateTime(new Date(), { hour: '2-digit', minute: '2-digit' }),
    version: cfg?.version || ''
  }), [user, cfg]);

  const text = useCallback((key, fallback) => {
    const raw = doc?.content?.[key];
    const v = raw != null && raw !== '' ? raw : null;
    if (v == null) return fallback;
    return fillPlaceholders(v, vars);
  }, [doc, vars]);

  const slotNodes = useCallback((slot) => (doc?.slots?.[slot] || []), [doc]);

  const value = {
    theme, live, doc, isAdmin,
    build: buildOn, setBuild, asMember, setAsMember,
    apply, replaceDoc, undo, redo, endStroke, depth, saveState,
    revertSession, markSessionBaseline,
    previewBp, setPreviewBp,
    reload: load, text, vars, slotNodes,
    contentIndex: CONTENT_INDEX
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useThemeText(key, fallback) {
  const ctx = useContext(Ctx);
  return ctx ? ctx.text(key, fallback) : fallback;
}