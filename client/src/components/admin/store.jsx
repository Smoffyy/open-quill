import { createContext, useContext, useState, useRef, useCallback, useEffect } from 'react';
import { resolveSection, sectionMeta, DEFAULT_SECTION, SECTIONS } from './nav.jsx';
import { useCatalog } from './state/useCatalog.js';
import { useWorkspace, promptFeaturesOf } from './state/useWorkspace.js';
import { useUsers } from './state/useUsers.js';
import { can, canSeeSection } from '../../lib/permissions.js';
import { createHistory, historyKey } from './state/history.js';
import { parseRoute, pathForAdmin, shouldResetPath } from '../../lib/route.js';
import { usePopstate } from '../../lib/useroute.js';
import { isMacPlatform } from '../../lib/keybinds.js';
import { isTypingTarget } from '../../lib/keyboard.js';
import { usePresence } from './state/usePresence.js';
import { useChanges } from '../../lib/useChanges.js';
import { notify } from '../../lib/notify.js';
import { t } from '../../i18n.jsx';

const Ctx = createContext(null);
export const useAdmin = () => useContext(Ctx);

const TAB_KEY = 'oq-admin-section';

export function useUndoKeys(rootRef) {
  const { undo, redo } = useAdmin();
  useEffect(() => {
    const onKey = (e) => {
      const action = e.defaultPrevented ? null : historyKey(e, isMacPlatform());
      if (!action) return;
      const el = document.activeElement;
      if (isTypingTarget(el)) return;
      const owner = el?.closest?.('[role="dialog"]');
      if (owner && owner !== rootRef.current) return;
      e.preventDefault();
      if (action === 'undo') undo();
      else redo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo, rootRef]);
}

function urlTarget() {
  return parseRoute(globalThis.location?.pathname, { admin: true });
}

function firstSection() {
  const fromUrl = urlTarget().section;
  if (fromUrl) return resolveSection(fromUrl);
  try {
    const raw = localStorage.getItem(TAB_KEY);
    if (raw) return resolveSection(raw);
  } catch {}
  return DEFAULT_SECTION;
}

export function AdminProvider({ user, onClose, fixedSection, children }) {
  const [section, setSectionRaw] = useState(() => fixedSection || firstSection());
  const [ask, setAsk] = useState(null);
  const scrollMem = useRef(new Map());
  const pendingModel = useRef(fixedSection ? '' : urlTarget().id || '');

  const setSection = useCallback((id) => {
    const next = resolveSection(id);
    setSectionRaw(next);
    if (!fixedSection && location.pathname !== pathForAdmin(next)) window.history.pushState({}, '', pathForAdmin(next));
  }, [fixedSection]);
  const visible = canSeeSection(user, section) ? section : (SECTIONS.find(s => canSeeSection(user, s.id))?.id || section);
  useEffect(() => { if (!fixedSection) try { localStorage.setItem(TAB_KEY, section); } catch {} }, [section, fixedSection]);

  const confirm = useCallback((spec) => setAsk(spec), []);

  const history = useRef(null);
  if (!history.current) history.current = createHistory();

  const workspace = useWorkspace({ history: history.current });
  const features = useRef(null);
  features.current = promptFeaturesOf(workspace.settings);
  const changes = useChanges();
  const catalog = useCatalog({ confirm, features, history: history.current, changes });
  const users = useUsers({ confirm, enabled: can(user, 'admin.users') });
  const [reviewing, setReviewing] = useState(false);

  const { setSelection, selection, unsaved: catalogUnsaved } = catalog;
  const { unsaved: workspaceUnsaved } = workspace;

  useEffect(() => {
    const warn = (e) => {
      if (!catalogUnsaved() && !workspaceUnsaved()) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [catalogUnsaved, workspaceUnsaved]);
  const focusModel = visible === 'models' && selection.length === 1 ? selection[0] : '';
  const present = usePresence(user?.id, visible, focusModel);

  const wanted = pathForAdmin(visible, visible === 'models' ? focusModel : '');
  useEffect(() => {
    if (fixedSection || !shouldResetPath('admin', location.pathname)) return;
    if (pendingModel.current) {
      if (focusModel !== pendingModel.current) return;
      pendingModel.current = '';
    }
    if (location.pathname !== wanted) window.history.replaceState({}, '', wanted);
  }, [wanted, fixedSection, focusModel]);
  useEffect(() => {
    const id = pendingModel.current;
    if (!id || !catalog.ready) return;
    if (catalog.models.some(m => m.id === id)) {
      setSelection([id]);
    } else {
      pendingModel.current = '';
      window.history.replaceState({}, '', pathForAdmin('models'));
    }
  }, [catalog.ready, catalog.models, setSelection]);
  usePopstate(() => {
    if (fixedSection) return;
    const { section: next, id } = urlTarget();
    if (!next) {
      if (shouldResetPath('admin', location.pathname)) window.history.replaceState({}, '', wanted);
      return;
    }
    const target = resolveSection(next);
    setSectionRaw(target);
    if (target === 'models') setSelection(id && catalog.models.some(m => m.id === id) ? [id] : []);
  });
  const appName = workspace.config.appName || 'open-quill';
  useEffect(() => {
    if (!fixedSection) document.title = t(sectionMeta(visible).title) + ' - ' + t('Admin') + ' - ' + appName;
  }, [visible, fixedSection, appName]);

  const undo = useCallback(() => {
    if (history.current.undo()) notify(t('Change undone'));
  }, []);

  const redo = useCallback(() => {
    if (history.current.redo()) notify(t('Change redone'));
  }, []);

  // Opening a model is always "show the models page with this one open", so the
  // finder, the overview and every list action go through one call.
  const openModel = useCallback((id) => {
    setSelection([id]);
    setSection('models');
  }, [setSelection, setSection]);

  // Each section keeps its own scroll offset, so flipping between them does not
  // dump the admin back at the top of a long page.
  const keepScroll = useCallback((key, el) => {
    if (!el || !key) return undefined;
    let settling = true;
    el.scrollTop = scrollMem.current.get(key) || 0;
    const raf = requestAnimationFrame(() => { settling = false; });
    const onScroll = () => { if (!settling) scrollMem.current.set(key, el.scrollTop); };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener('scroll', onScroll);
    };
  }, []);

  const value = {
    user, onClose,
    section: visible, setSection, openModel, undo, redo,
    ask, setAsk, confirm,
    keepScroll, reviewing, setReviewing, present,
    catalog, workspace, users, changes
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}