import { db, uid, now } from '../../db.js';

const MAX_NAME = 80;
const DEFAULT_NAME = 'New folder';

export const MAX_FOLDERS = 50;

export const folderName = (value) => String(value ?? '').trim().slice(0, MAX_NAME) || DEFAULT_NAME;

export const foldersOf = (userId) => db.folders.where('user_id', userId)
  .sort((a, b) => (a.sort_order - b.sort_order) || (a.created_at - b.created_at));

export function createFolder(userId, name) {
  const list = foldersOf(userId);
  if (list.length >= MAX_FOLDERS) return null;
  const order = list.reduce((top, f) => Math.max(top, f.sort_order || 0), -1) + 1;
  return db.folders.insert({ id: uid(), user_id: userId, name: folderName(name), sort_order: order, created_at: now() });
}