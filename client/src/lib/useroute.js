import { useState, useRef, useEffect, useCallback } from 'react';
import { parseOverlay, hashForOverlay } from './route.js';

export function usePopstate(handler) {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    const onPop = () => latest.current();
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
}

export function useOverlays() {
  const [settings, setSettings] = useState(null);
  const [docModal, setDocModal] = useState(null);
  const settingsOpen = useRef(false);
  settingsOpen.current = !!settings;
  const hash = hashForOverlay({ settings: settings?.tab, doc: docModal });
  const shown = useRef(false);

  useEffect(() => {
    const wasShown = shown.current;
    shown.current = !!hash;
    if (location.hash === hash) return;
    if (!hash && (!wasShown || !parseOverlay(location.hash))) return;
    history.pushState({}, '', location.pathname + location.search + hash);
  }, [hash]);

  const applyHash = useCallback(() => {
    const overlay = parseOverlay(location.hash);
    setSettings(overlay?.settings ? { tab: overlay.settings } : null);
    setDocModal(overlay?.doc || null);
    return overlay;
  }, []);

  return { settings, setSettings, docModal, setDocModal, settingsOpen, applyHash };
}