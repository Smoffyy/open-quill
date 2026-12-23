import { LATEST_VERSION } from '../../db/schema.js';
import { APP_VERSION } from '../core/appversion.js';
import { createBackup, versionOf } from './backups.js';

const SWITCHED_OFF = /^(off|0|false|no)$/i.test(String(process.env.OPEN_QUILL_BACKUPS || ''));

export function protectBeforeUpdate(sdb, key) {
  const { schema, app } = versionOf(sdb);
  if (schema > LATEST_VERSION) {
    throw new Error(`[db] This database was last used by a newer version of Open Quill${app ? ` (${app})` : ''}. This is ${APP_VERSION}, which does not know the newer format, so the database was left alone. Install the newer version again, or restore a backup from before the update.`);
  }
  if (schema === 0 || app === APP_VERSION || SWITCHED_OFF) return;
  try {
    const backup = createBackup(sdb, key, 'update');
    console.log(`[backup] saved ${backup.name} before changing from ${app || 'an earlier version'} to ${APP_VERSION}`);
  } catch (e) {
    if (schema < LATEST_VERSION) {
      throw new Error(`[backup] This version has to change the database, but could not back it up first (${e.message}), so nothing was changed. Free disk space or fix the backup folder and start again, or set OPEN_QUILL_BACKUPS=off to go ahead without a backup.`, { cause: e });
    }
    console.error('[backup] could not back up the database for the new version:', e.message);
  }
}