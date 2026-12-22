import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { releaseCandidates, parseManifest } from './server/lib/core/release.js';
import { APP_VERSION } from './server/lib/core/appversion.js';
import { latestEntry, entryFor } from './server/lib/core/changelog.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RELEASE_DIR = path.join(__dirname, 'release');
const CHANGELOG = path.join(__dirname, 'CHANGELOG.md');

const errors = [];
const warnings = [];
const notes = [];

const final = process.argv.includes('--final');
const version = APP_VERSION;
const base = version.split('-')[0];

if (version !== base) {
  errors.push(`package.json version "${version}" has a prerelease tail. Versions are bare: ${base}.`);
}

notes.push(`version ${version}${final ? '' : ' (in development)'}`);

let changelog = '';
try { changelog = fs.readFileSync(CHANGELOG, 'utf8'); } catch { errors.push('CHANGELOG.md could not be read.'); }

const latest = latestEntry(changelog);
if (changelog && !latest) errors.push('CHANGELOG.md has no "## [x.y.z]" heading to take the version from.');

let drifted = false;
for (const dir of ['', 'server', 'client']) {
  for (const file of ['package.json', 'package-lock.json']) {
    const rel = dir ? `${dir}/${file}` : file;
    let json;
    try { json = JSON.parse(fs.readFileSync(path.join(__dirname, rel), 'utf8')); }
    catch { errors.push(`${rel} could not be read.`); continue; }
    for (const v of new Set([json.version, json.packages?.['']?.version])) {
      if (v !== undefined && latest && v !== latest.version) {
        errors.push(`${rel} says ${v}, the newest CHANGELOG.md heading says ${latest.version}.`);
        drifted = true;
      }
    }
  }
}
if (drifted) errors.push('Run: npm run release:sync');

const candidates = releaseCandidates(version);
if (!candidates.length) {
  errors.push(`package.json version "${version}" is not a dotted number, so no release folder can be resolved.`);
}

let found = null;
for (const name of candidates) {
  const dir = path.join(RELEASE_DIR, name);
  try { if (fs.statSync(path.join(dir, 'release.json')).isFile()) { found = { dir, name }; break; } } catch { }
}

if (candidates.length && !found) {
  errors.push(`no release folder for ${version}. Tried: ${candidates.map(c => `release/${c}/`).join(', ')}`);
  errors.push('Create one with release.json and notes.md, or Settings > Version renders blank.');
}

if (found) {
  notes.push(`release/${found.name}/`);

  let raw = '';
  try { raw = fs.readFileSync(path.join(found.dir, 'release.json'), 'utf8'); }
  catch { errors.push(`release/${found.name}/release.json could not be read.`); }

  const manifest = parseManifest(raw, (w) => errors.push(`release/${found.name}/${w.replace(/^release\.json: ?/, 'release.json: ')}`));

  if (manifest) {
    if (manifest.codename) notes.push(`codename ${manifest.codename}`);
    else warnings.push(`release/${found.name}/release.json has no codename.`);
  }

  let body = '';
  try { body = fs.readFileSync(path.join(found.dir, 'notes.md'), 'utf8'); } catch { }
  if (!body.trim()) errors.push(`release/${found.name}/notes.md is missing or empty, so the panel shows "No release notes for this build."`);
  else if (/^\s*#\s/.test(body)) warnings.push(`release/${found.name}/notes.md starts with a heading, which repeats the name and version already shown above it.`);
}

const major = base.split('.')[0];
for (const rel of ['compose.yaml', 'docs/docker.md']) {
  let text;
  try { text = fs.readFileSync(path.join(__dirname, rel), 'utf8'); }
  catch { errors.push(`${rel} could not be read.`); continue; }
  const named = [...text.matchAll(/(?:OPEN_QUILL_VERSION:-|ghcr\.io\/[\w/-]+:)(\d+)/g)].map(m => m[1]);
  if (!named.length) errors.push(`${rel} does not name an image version.`);
  for (const v of new Set(named)) if (v !== major) errors.push(`${rel} uses image version ${v}, this release is ${major}.`);
}

if (changelog) {
  const entry = entryFor(changelog, base);
  if (!entry) errors.push(`CHANGELOG.md has no "## [${base}]" section, and the version panel points users at it.`);
  else if (!entry.date) {
    if (final) errors.push(`CHANGELOG.md still says "${entry.heading}". Set the date before merging into main.`);
    else warnings.push(`CHANGELOG.md still says "${entry.heading}", which is fine while ${base} is in development.`);
  }
  else notes.push(`changelog ${entry.heading.replace(/^##\s*/, '')}`);
}

for (const w of warnings) console.log(`check-release: warning, ${w}`);

if (errors.length) {
  console.error('check-release: FAILED');
  for (const e of errors) console.error('  ' + e);
  process.exit(1);
}

console.log(`check-release: OK — ${notes.join(', ')}.`);