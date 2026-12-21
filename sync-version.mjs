import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { latestEntry } from './server/lib/core/changelog.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const entry = latestEntry(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8'));

if (!entry) {
  console.error('release:sync: CHANGELOG.md has no "## [x.y.z]" heading to take the version from.');
  process.exit(1);
}

const { version } = entry;
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`release:sync: the newest CHANGELOG.md heading is "${version}". Versions are bare, like 28.4.0.`);
  process.exit(1);
}

const changed = [];
for (const dir of ['', 'server', 'client']) {
  for (const name of ['package.json', 'package-lock.json']) {
    const rel = dir ? `${dir}/${name}` : name;
    const file = path.join(root, rel);
    const raw = fs.readFileSync(file, 'utf8');
    const json = JSON.parse(raw);
    const before = json.version;
    json.version = version;
    if (json.packages?.['']) json.packages[''].version = version;

    const eol = raw.includes('\r\n') ? '\r\n' : '\n';
    const next = JSON.stringify(json, null, 2).replace(/\n/g, eol) + (/\n$/.test(raw) ? eol : '');
    if (next === raw) continue;
    fs.writeFileSync(file, next);
    changed.push(`${rel} ${before} -> ${version}`);
  }
}

if (!changed.length) console.log(`release:sync: already at ${version}.`);
else {
  console.log(`release:sync: ${version}${entry.date ? `, released ${entry.date}` : ', not dated yet'}.`);
  for (const line of changed) console.log(`  ${line}`);
}