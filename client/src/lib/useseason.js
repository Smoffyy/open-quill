import { useEffect, useState } from 'react';
import { hasHoliday, holidayOn, seasonById, seasonOn } from './seasons/calendar.js';

const OFF_KEY = 'oq-seasons';
const previewed = typeof location === 'undefined' ? null : seasonById(new URLSearchParams(location.search).get('season'));

function readOn() {
  try { return localStorage.getItem(OFF_KEY) !== 'off'; } catch { return true; }
}

function storeOn(on) {
  try { if (on) localStorage.removeItem(OFF_KEY); else localStorage.setItem(OFF_KEY, 'off'); } catch {}
}

function useToday() {
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
    const timer = setTimeout(() => setToday(new Date()), midnight - Date.now() + 1000);
    return () => clearTimeout(timer);
  }, [today]);
  return today;
}

export function useSeason(cfg, canPreview) {
  const today = useToday();
  const [on, setOn] = useState(() => !!previewed || readOn());
  const hidden = cfg.seasonalHidden || [];
  const enabled = cfg.seasonalEffects === true;
  const preview = canPreview ? previewed : null;
  const season = preview || (enabled ? seasonOn(today, hidden) : null);
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let holiday = null;
  if (on && preview) holiday = hasHoliday(preview.id) ? preview.id : null;
  else if (on && enabled) holiday = holidayOn(today, hidden);

  return {
    season: still ? null : season,
    on, holiday, preview: !!preview,
    toggle() {
      if (!preview) storeOn(!on);
      setOn(!on);
    }
  };
}