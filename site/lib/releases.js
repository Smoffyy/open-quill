import fs from 'fs';
import path from 'path';
import { firstSentence, kindOf, lineOf, parseChangelog, parsePage, slugOf } from './parse.js';

export const ROOT = path.resolve(import.meta.dirname, '../..');
export const SITE = path.join(ROOT, 'site');
export const CHANGELOG = path.join(ROOT, 'CHANGELOG.md');
export const RELEASES = path.join(ROOT, 'release');

const SHOWN_TITLES = 3;

export const readText = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '');
const readJson = (file) => JSON.parse(readText(file) || '{}');

function summarize(titles) {
  const rest = titles.length - SHOWN_TITLES;
  return titles.slice(0, SHOWN_TITLES).join(', ') + (rest > 0 ? ` and ${rest} more` : '');
}

function readPhoto(folder) {
  const images = path.join(folder, 'images');
  if (!fs.existsSync(path.join(images, 'hero.webp'))) return null;
  return {
    src: 'images/hero.webp',
    small: fs.existsSync(path.join(images, 'hero-small.webp')) ? 'images/hero-small.webp' : 'images/hero.webp',
    look: readJson(path.join(images, 'hero.json'))
  };
}

export function readReleases() {
  return parseChangelog(readText(CHANGELOG)).map(release => {
    const { version, groups } = release;
    const line = lineOf(version);
    const kind = kindOf(version);
    const folder = path.join(RELEASES, line);
    const major = kind === 'major';
    const notes = major ? readText(path.join(folder, 'notes.md')) : '';
    const written = major ? readText(path.join(folder, 'page.md')) : '';
    const page = written ? parsePage(written) : null;
    const titles = groups.flatMap(g => g.titles);
    return {
      ...release, line, kind, folder, notes, page, titles,
      slug: slugOf(version),
      codename: readJson(path.join(folder, 'release.json')).codename || '',
      summary: page?.meta.summary || firstSentence(notes) || summarize(titles),
      photo: major ? readPhoto(folder) : null
    };
  });
}