import { useEffect } from 'react';
import { oledLevel, IDLE_STAGE_MS, ORBIT_STEP_MS, orbitOffset } from './oled.js';

const WAKE_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'];
const WAKE_THROTTLE_MS = 1000;

export function useOledGuard(prefs) {
  const level = oledLevel(prefs);
  useEffect(() => {
    const root = document.documentElement;
    if (level === 'off') return;
    let timers = [];
    let lastWake = 0;

    const setStage = (stage) => root.setAttribute('data-idle', String(stage));
    const arm = () => {
      timers.forEach(clearTimeout);
      setStage(0);
      timers = IDLE_STAGE_MS.map((ms, i) => setTimeout(() => setStage(i + 1), ms));
    };
    const wake = () => {
      const now = Date.now();
      if (root.getAttribute('data-idle') === '0' && now - lastWake < WAKE_THROTTLE_MS) return;
      lastWake = now;
      arm();
    };
    const orbit = () => {
      const { x, y } = orbitOffset(level, Math.floor(Date.now() / ORBIT_STEP_MS));
      root.style.setProperty('--oled-x', x + 'px');
      root.style.setProperty('--oled-y', y + 'px');
    };

    arm();
    orbit();
    const stepper = setInterval(orbit, ORBIT_STEP_MS);
    WAKE_EVENTS.forEach(name => window.addEventListener(name, wake, { passive: true }));
    return () => {
      timers.forEach(clearTimeout);
      clearInterval(stepper);
      WAKE_EVENTS.forEach(name => window.removeEventListener(name, wake));
      root.removeAttribute('data-idle');
      root.style.removeProperty('--oled-x');
      root.style.removeProperty('--oled-y');
    };
  }, [level]);
}