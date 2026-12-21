
export const REVEAL_STYLES = ['instant', 'modern', 'legacy'];

export function legacyRevealStyle(prefs) {
  return (prefs?.typewriter ?? prefs?.animations) !== false ? 'modern' : 'instant';
}

export function resolveReveal(prefs, layout) {
  if (layout?.instantReveal) return 'instant';
  const v = prefs?.revealStyle;
  if (REVEAL_STYLES.indexOf(v) !== -1) return v;
  return legacyRevealStyle(prefs);
}

export function revealSpeedMs(v) {
  const n = parseInt(v);
  return v == null || isNaN(n) ? 40 : Math.max(0, Math.min(100, n));
}