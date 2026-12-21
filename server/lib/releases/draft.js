import { getSetting, setSetting, delSetting, settingKeysWithPrefix } from '../../db.js';

const PREFIX = 'draft:';

export function draftGet(key, fallback = null) {
  const staged = getSetting(PREFIX + key, undefined);
  return staged === undefined || staged === null ? getSetting(key, fallback) : staged;
}

export function draftSet(key, value) {
  if (JSON.stringify(getSetting(key, null)) === JSON.stringify(value ?? null)) delSetting(PREFIX + key);
  else setSetting(PREFIX + key, value);
}

export function draftDrop(key) {
  delSetting(PREFIX + key);
}

export function draftKeys() {
  return settingKeysWithPrefix(PREFIX).map(k => k.slice(PREFIX.length));
}