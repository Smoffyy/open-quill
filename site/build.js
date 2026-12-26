import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createPages } from './lib/pages.js';
import { parsePage } from './lib/parse.js';
import { SITE, readReleases, readText } from './lib/releases.js';

const ADDRESS = 'https://smoffyy.github.io/open-quill/';
const ASSETS = path.join(SITE, 'assets');

function hashOf(folder) {
  const hash = crypto.createHash('sha256');
  for (const entry of fs.readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) hash.update(entry.name).update(fs.readFileSync(path.join(entry.parentPath, entry.name)));
  }
  return hash.digest('hex').slice(0, 10);
}

function copyImages(from, to) {
  if (!fs.existsSync(from)) return;
  fs.cpSync(from, to, { recursive: true, filter: (file) => !file.endsWith('.json') });
}

export function buildSite({ out, address = ADDRESS, base = new URL(address).pathname }) {
  const releases = readReleases();
  const assets = `assets/${hashOf(ASSETS)}/`;
  const pages = createPages({ base, assets: base + assets, address, releases });
  const home = parsePage(readText(path.join(SITE, 'home.md')));
  const files = new Map([['index.html', pages.homePage(home, SITE)], ['404.html', pages.homePage(home, SITE, true)]]);
  for (const release of releases) files.set(`${release.slug}/index.html`, pages.releasePage(release));

  fs.rmSync(out, { recursive: true, force: true });
  fs.cpSync(ASSETS, path.join(out, assets), { recursive: true });
  copyImages(path.join(SITE, 'images'), path.join(out, 'images'));
  for (const release of releases) {
    if (release.kind === 'major') copyImages(path.join(release.folder, 'images'), path.join(out, release.slug, 'images'));
  }
  for (const [name, html] of files) {
    fs.mkdirSync(path.dirname(path.join(out, name)), { recursive: true });
    fs.writeFileSync(path.join(out, name), html);
  }
  return releases.length;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const count = buildSite({ out: path.join(SITE, 'dist'), address: process.env.SITE_URL || ADDRESS });
    console.log(`site: built ${count} releases into site/dist.`);
  } catch (e) {
    console.error(`site: ${e.message}`);
    process.exit(1);
  }
}