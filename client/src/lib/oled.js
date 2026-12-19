export const OLED_LEVELS = ['off', 'gentle', 'strong'];
export const IDLE_STAGE_MS = [120000, 600000];
export const ORBIT_STEP_MS = 60000;

const ORBIT_RADIUS = { __proto__: null, off: 0, gentle: 0, strong: 5 };
const ORBIT_PERIODS = [7, 11];

export function oledLevel(prefs) {
  if (OLED_LEVELS.includes(prefs?.oledLevel)) return prefs.oledLevel;
  return prefs?.oledShift ? 'gentle' : 'off';
}

export function idleStage(idleMs) {
  return IDLE_STAGE_MS.filter(ms => idleMs >= ms).length;
}

export function orbitOffset(level, minute) {
  const radius = ORBIT_RADIUS[level] || 0;
  const [px, py] = ORBIT_PERIODS;
  return {
    x: Math.round(radius * Math.sin(2 * Math.PI * minute / px)) || 0,
    y: Math.round(radius * Math.sin(2 * Math.PI * minute / py)) || 0
  };
}