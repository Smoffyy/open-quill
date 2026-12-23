import fs from 'fs';
import { FILE, givenKey, storedKey, openDatabase } from '../db/open.js';
import { createBackup, listBackups, restoreBackup, BACKUP_ROOT, KINDS } from '../lib/backups/backups.js';

const option = (name) => {
  const at = process.argv.indexOf('--' + name);
  return at === -1 ? null : process.argv[at + 1] || '';
};
const flag = (name) => process.argv.includes('--' + name);
const megabytes = (bytes) => (bytes / 1048576).toFixed(1) + ' MB';

function show() {
  const backups = listBackups();
  console.log(backups.length ? `Backups in ${BACKUP_ROOT}:` : `There are no backups in ${BACKUP_ROOT} yet.`);
  for (const b of backups) console.log(`  ${b.name}  ${b.app ? `version ${b.app}` : 'an earlier version'}, ${b.files ? `database and ${b.files} files` : 'database only'}, ${megabytes(b.added)} on disk`);
}

function create() {
  if (!fs.existsSync(FILE)) throw new Error('There is no database to back up yet.');
  const kind = KINDS.includes(option('kind')) ? option('kind') : 'manual';
  const key = givenKey() || storedKey();
  const sdb = openDatabase(FILE, key, { readonly: true });
  try { return createBackup(sdb, key, kind, { keep: Number(option('keep')) || undefined }); }
  finally { sdb.close(); }
}

try {
  if (flag('list')) show();
  else if (flag('restore')) {
    const { backup, aside } = restoreBackup(option('restore'));
    console.log(`Restored ${backup.name}. Start Open Quill again.`);
    if (aside) console.log(`What was there before is in ${aside}. Delete it once you are sure you do not need it.`);
  } else {
    const backup = create();
    console.log(flag('json') ? JSON.stringify(backup) : `Saved ${backup.name} in ${BACKUP_ROOT} (${megabytes(backup.added)}).`);
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}