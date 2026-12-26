import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { parseArgs } from 'util';
import { draftPage } from './lib/draft.js';
import { kindOf, lineOf, parseChangelog } from './lib/parse.js';
import { CHANGELOG, RELEASES, ROOT, readText } from './lib/releases.js';

const SIZES = [['hero.webp', 2400], ['hero-small.webp', 1300]];
const QUALITY = 72;

function fail(message) {
  console.error(`release:page: ${message}`);
  process.exit(1);
}

function loadCanvas() {
  try { return createRequire(path.join(ROOT, 'server/package.json'))('@napi-rs/canvas'); }
  catch { return fail('resizing the photo needs the server’s packages. Run "npm run install:all" first.'); }
}

async function savePhoto(source, folder) {
  const { createCanvas, loadImage } = loadCanvas();
  const photo = await loadImage(source).catch(() => fail(`${source} could not be read as an image.`));
  for (const [name, width] of SIZES) {
    const scale = Math.min(1, width / photo.width);
    const canvas = createCanvas(Math.round(photo.width * scale), Math.round(photo.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(photo, 0, 0, canvas.width, canvas.height);
    fs.writeFileSync(path.join(folder, name), await canvas.encode('webp', QUALITY));
  }
}

const { values } = parseArgs({ options: { photo: { type: 'string' }, codename: { type: 'string' }, version: { type: 'string' } } });

const wanted = values.version && (/^\d+$/.test(values.version) ? `${values.version}.0.0` : values.version);
const release = parseChangelog(readText(CHANGELOG)).find(r => (wanted ? r.version === wanted : kindOf(r.version) === 'major'));
if (!release) fail(`CHANGELOG.md has no "## [${wanted}]" heading.`);
if (kindOf(release.version) !== 'major') fail(`${release.version} gets its page from the changelog. Only majors, like 30.0.0, have one of their own.`);
if (values.photo && !fs.existsSync(values.photo)) fail(`there is no photo at ${values.photo}.`);

const line = lineOf(release.version);
const folder = path.join(RELEASES, line);
const made = [];

function write(name, text) {
  const file = path.join(folder, name);
  if (fs.existsSync(file)) return;
  fs.writeFileSync(file, text);
  made.push(`release/${line}/${name}`);
}

fs.mkdirSync(folder, { recursive: true });
write('release.json', JSON.stringify({ codename: values.codename || '' }, null, 2));
write('notes.md', `Open Quill ${line} is the next major release of Open Quill.`);
if (values.photo) {
  const images = path.join(folder, 'images');
  fs.mkdirSync(images, { recursive: true });
  await savePhoto(values.photo, images);
  write('page.md', draftPage(release, readText(path.join(folder, 'notes.md'))));
  made.push(...SIZES.map(([name]) => `release/${line}/images/${name}`));
}

console.log(made.length ? `release:page: wrote ${made.join(', ')}.` : `release:page: release/${line} is already set up, so nothing was changed.`);
if (fs.existsSync(path.join(folder, 'page.md'))) console.log('Run "npm run site" to see the page. It reloads as you edit.');
else console.log('When the changelog is nearly complete, run this again with --photo "<file>" to draft the page.');