import { db, uid, now } from '../../db.js';

export const PROJECT_LIMIT = 500;
export const NOTES_MAX = 20000;

const INSTRUCTIONS_MAX = 8000;
const DESCRIPTION_MAX = 2000;
const DEFAULT_NAME = 'New project';

export const projectText = {
  name: (v) => String(v || DEFAULT_NAME).slice(0, 120).trim() || DEFAULT_NAME,
  description: (v) => String(v || '').slice(0, DESCRIPTION_MAX),
  instructions: (v) => String(v || '').slice(0, INSTRUCTIONS_MAX),
  notes: (v) => String(v || '').slice(0, NOTES_MAX)
};

export function createProject(userId, fields) {
  if (db.projects.countWhere('user_id', userId) >= PROJECT_LIMIT) return null;
  const at = now();
  const notes = projectText.notes(fields?.notes);
  return db.projects.insert({
    id: uid(), user_id: userId,
    name: projectText.name(fields?.name),
    description: projectText.description(fields?.description),
    instructions: projectText.instructions(fields?.instructions),
    ...(notes ? { notes, notes_updated_at: at } : {}),
    starred: fields?.starred ? 1 : 0, created_at: at, updated_at: at
  });
}