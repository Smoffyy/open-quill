import { useEffect, useRef } from 'react';

export function isInside(target, refs, selector) {
  if (!target) return false;
  if (selector && typeof target.closest === 'function' && target.closest(selector)) return true;
  for (const r of refs) {
    const el = r && r.current;
    if (el && typeof el.contains === 'function' && el.contains(target)) return true;
  }
  return false;
}

export function anyMounted(refs) {
  for (const r of refs) if (r && r.current) return true;
  return false;
}

export function asRefList(refs) {
  return Array.isArray(refs) ? refs : [refs];
}

const layers = [];
let listening = false;

export function pushLayer(close, modal = false) {
  const layer = { close, modal };
  layers.push(layer);
  return () => {
    const i = layers.indexOf(layer);
    if (i !== -1) layers.splice(i, 1);
  };
}

export function handleLayerKey(e) {
  if (e.key !== 'Escape' || e.defaultPrevented || !layers.length) return false;
  e.preventDefault();
  layers[layers.length - 1].close.current?.(e);
  return true;
}

export function hasOpenLayer() {
  return layers.length > 0;
}

export function isModalOpen() {
  return layers.some(l => l.modal);
}

export function useLayer(enabled, onEscape, opts = {}) {
  const close = useRef(onEscape);
  close.current = onEscape;
  const modal = !!opts.modal;
  useEffect(() => {
    if (!enabled) return undefined;
    if (!listening && typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('keydown', handleLayerKey);
      listening = true;
    }
    return pushLayer(close, modal);
  }, [enabled, modal]);
}

export function useDismiss(enabled, onDismiss, refs, opts = {}) {
  const escape = opts.escape !== false;
  const selector = opts.inside || '';
  const cb = useRef(onDismiss);
  cb.current = onDismiss;
  const list = useRef(refs);
  list.current = refs;

  useLayer(enabled && escape, () => cb.current());

  useEffect(() => {
    if (!enabled) return undefined;
    const away = (e) => {
      const all = asRefList(list.current);
      if (!anyMounted(all)) return;
      if (!isInside(e.target, all, selector)) cb.current();
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [enabled, selector]);
}