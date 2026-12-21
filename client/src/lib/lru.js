export function createLru(limit = 25) {
  const map = new Map();
  const touch = (key, value) => {
    map.delete(key);
    map.set(key, value);
    if (map.size > limit) map.delete(map.keys().next().value);
  };
  return {
    get: (key) => map.get(key),
    has: (key) => map.has(key),
    delete: (key) => map.delete(key),
    clear: () => map.clear(),
    get size() { return map.size; },
    keys: () => [...map.keys()],
    set(key, value) {
      if (key == null || key === '') return;
      touch(key, value);
    },
    merge(key, patch) {
      if (key == null || key === '') return;
      touch(key, { ...(map.get(key) || {}), ...patch });
    }
  };
}