const EXISTS = 'Something with that name already exists there.';
const NOT_FOLDER = 'Part of that path is a file, not a folder.';
const IS_FOLDER = 'That path is a folder, not a file.';
const MISSING = 'That file or folder does not exist.';
const FULL = 'The server has no space left.';
const LOCKED = 'That file cannot be changed right now. Try again in a moment.';
const UNKNOWN = 'The file could not be changed.';

const MESSAGES = {
  __proto__: null,
  EEXIST: EXISTS, ENOTDIR: NOT_FOLDER, EISDIR: IS_FOLDER, ENOENT: MISSING, ENOSPC: FULL, EACCES: LOCKED, EPERM: LOCKED, EBUSY: LOCKED
};

export function fileError(e) {
  if (!e?.code) return String(e?.message || e);
  if (!MESSAGES[e.code]) console.error('[files]', e);
  return MESSAGES[e.code] || UNKNOWN;
}