import { useEffect } from 'react';
import { CHORD_TIMEOUT, chordMenu, comboFromEvent, keybindIndex, resolveKeybinds } from './keybinds.js';
import { hasOpenLayer, isModalOpen } from './dismiss.js';

export function isTypingTarget(el) {
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
}

export function guardComposition() {
  window.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) e.stopPropagation();
  }, true);
}

let instantTimer = null;

function runInstant(fn) {
  const root = document.documentElement;
  root.setAttribute('data-oq-instant', '');
  clearTimeout(instantTimer);
  instantTimer = setTimeout(() => root.removeAttribute('data-oq-instant'), 400);
  return fn?.();
}

export function useKeybinds(user, kbHandlers, setChordHint) {
  useEffect(() => {
    if (!user) return;
    const nav = user.prefs || {};
    const binds = resolveKeybinds(nav);
    const index = keybindIndex(binds);
    let pending = null;
    let pendingTimer = null;
    const enabled = (act) => act && !(act.pref && nav[act.pref] === false);
    const clearPending = () => { pending = null; clearTimeout(pendingTimer); pendingTimer = null; setChordHint(null); };
    const onKey = (e) => {
      const combo = comboFromEvent(e);
      if (!combo || e.defaultPrevented) return;
      if (combo === 'Escape' && !pending && hasOpenLayer()) return;
      const typing = isTypingTarget(document.activeElement);
      const overlay = isModalOpen();
      if (pending) {
        const chord = index.chords.get(pending)?.get(combo);
        clearPending();
        if (enabled(chord)) {
          e.preventDefault();
          runInstant(kbHandlers.current[chord.id]);
          return;
        }
        if (combo === 'Escape') { e.preventDefault(); return; }
      }
      if (!typing && !overlay && index.chords.has(combo)) {
        e.preventDefault();
        pending = combo;
        setChordHint({ head: combo, items: chordMenu(binds, combo) });
        clearTimeout(pendingTimer);
        pendingTimer = setTimeout(clearPending, CHORD_TIMEOUT);
        return;
      }
      const act = index.get(combo);
      if (!enabled(act)) return;
      if (!act.typing && typing) return;
      if (!act.overlay && overlay) return;
      if (runInstant(kbHandlers.current[act.id]) !== false) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      clearTimeout(pendingTimer);
    };
  }, [user, kbHandlers, setChordHint]);

  useEffect(() => {
    const run = (e) => { kbHandlers.current[e.detail?.id]?.(); };
    window.addEventListener('oq-command', run);
    return () => window.removeEventListener('oq-command', run);
  }, [kbHandlers]);
}