export const BUSY_MESSAGE = 'A command is still running in this session. Wait for it to finish.';

const running = new Map();

export const isBusy = (key) => running.has(key);
export const busyListing = (key) => running.get(key)?.files || [];

export function lockWorkspace(key, files) {
  if (running.has(key)) throw new Error(BUSY_MESSAGE);
  running.set(key, { files, waiting: [] });
}

export function unlockWorkspace(key) {
  const entry = running.get(key);
  running.delete(key);
  for (const fn of entry?.waiting || []) fn();
}

export function whenFree(key, fn) {
  const entry = running.get(key);
  if (entry) entry.waiting.push(fn);
  else fn();
}