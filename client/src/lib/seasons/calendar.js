const DAY = 24 * 60 * 60 * 1000;

const between = (from, to) => (date) => {
  const day = (date.getMonth() + 1) * 100 + date.getDate();
  return from <= to ? day >= from && day <= to : day >= from || day <= to;
};

const LUNAR_CORRECTIONS = { 2027: new Date(2027, 1, 6, 12), 2030: new Date(2030, 1, 3, 12) };
const lunarYears = new Map();

function findLunarNewYear(year) {
  const format = new Intl.DateTimeFormat('en-u-ca-chinese', { month: 'numeric', day: 'numeric' });
  for (let day = 20; day < 54; day++) {
    const date = new Date(year, 0, day, 12);
    const parts = format.formatToParts(date);
    const value = (type) => parts.find(p => p.type === type)?.value;
    if (value('month') === '1' && value('day') === '1') return date;
  }
  return null;
}

function daysIntoLunarYear(date) {
  const year = date.getFullYear();
  if (!lunarYears.has(year)) lunarYears.set(year, LUNAR_CORRECTIONS[year] || findLunarNewYear(year));
  const first = lunarYears.get(year);
  return first ? Math.round((new Date(year, date.getMonth(), date.getDate(), 12) - first) / DAY) : NaN;
}

function isLunarNewYear(date) {
  const days = daysIntoLunarYear(date);
  return days >= -1 && days <= 6;
}

export const SCENE_LAYERS = Object.freeze({
  snow: 'front', fireworks: 'back', lanterns: 'back', hearts: 'front', petals: 'front', web: 'front', fog: 'back', leaves: 'front'
});

export const SEASONS = Object.freeze([
  { id: 'newyear', scenes: ['snow', 'fireworks'], active: between(1231, 101) },
  { id: 'valentines', scenes: ['hearts'], active: between(214, 214) },
  { id: 'lunar', scenes: ['lanterns'], active: isLunarNewYear },
  { id: 'spring', scenes: ['petals'], active: between(320, 430) },
  { id: 'halloween', scenes: ['web', 'fog'], active: between(1025, 1031) },
  { id: 'autumn', scenes: ['leaves'], active: between(1101, 1130) },
  { id: 'december', scenes: ['snow'], active: between(1201, 1230) }
]);

const HOLIDAYS = [
  { season: 'newyear', on: between(101, 101) },
  { season: 'valentines', on: between(214, 214) },
  { season: 'lunar', on: (date) => daysIntoLunarYear(date) === 0 },
  { season: 'halloween', on: between(1031, 1031) },
  { season: 'december', on: between(1224, 1226) }
];

export const seasonById = (id) => SEASONS.find(s => s.id === id) || null;

export function seasonOn(date, hidden = []) {
  return SEASONS.find(s => !hidden.includes(s.id) && s.active(date)) || null;
}

export function holidayOn(date, hidden = []) {
  return HOLIDAYS.find(h => !hidden.includes(h.season) && h.on(date))?.season || null;
}

export const hasHoliday = (id) => HOLIDAYS.some(h => h.season === id);

export function nextDates(season, today) {
  const noon = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12).getTime();
  const active = (offset) => season.active(new Date(noon + offset * DAY));
  let start = 0;
  while (!active(start) && start < 400) start++;
  while (start <= 0 && active(start - 1)) start--;
  let end = start;
  while (active(end + 1)) end++;
  return { start: new Date(noon + start * DAY), end: new Date(noon + end * DAY) };
}