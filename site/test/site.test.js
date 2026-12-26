import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildSite } from '../build.js';
import { matchRelease } from '../assets/archive.js';
import { draftPage } from '../lib/draft.js';
import { imageFinder, sizeOf } from '../lib/images.js';
import { createMarkdown } from '../lib/markdown.js';
import { firstSentence, kindOf, lineOf, parseChangelog, parsePage, slugOf } from '../lib/parse.js';
import { SITE, readReleases } from '../lib/releases.js';

const out = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-site-test-'));
after(() => fs.rmSync(out, { recursive: true, force: true }));

const LOG = [
  '# Changelog', '', 'Intro text.', '', '---', '',
  '## [30.0.0] - TBD', '### Added', '- **Rivers** - they flow now. See [docs](docs/a.md).', '- **Boats.** They float.', '### Changed', '- **Bridges** - higher.', '', '---', '',
  '## [29.1.2] \u2014 2026-08-21', '> A note first.', '', '### Fixed', '- Plain text without a lead', '  - nested detail', '### Fixed', '- **Second** - merged', '',
  '## [2026.2.0] - 2026-06-11', '### Added', '- **First Release!**'
].join('\r\n');

const markdown = createMarkdown((href) => ({ url: '/x/' + href, width: 10, height: 5, video: href.endsWith('.mp4'), dark: href === 'both.webp' ? { url: '/x/both-dark.webp', width: 10, height: 5 } : null }));

test('the changelog becomes releases with dates, intros and merged groups', () => {
  const [next, patch, first] = parseChangelog(LOG);
  assert.deepEqual([next.version, next.date, next.groups.map(g => g.name)], ['30.0.0', '', ['Added', 'Changed']]);
  assert.deepEqual(next.groups[0].titles, ['Rivers', 'Boats']);
  assert.deepEqual([patch.date, patch.intro], ['2026-08-21', '> A note first.']);
  assert.deepEqual(patch.groups.map(g => [g.name, g.titles]), [['Fixed', ['Plain text without a lead', 'Second']]]);
  assert.equal(first.date, '2026-06-11');
});

test('versions sort into kinds, lines and addresses, also under the old scheme', () => {
  assert.deepEqual(['30.0.0', '29.1.0', '29.1.2', '2026.2.0', '2026.2.4'].map(kindOf), ['major', 'update', 'patch', 'update', 'patch']);
  assert.deepEqual(['30.0.0', '29.1.2', '2026.2.4'].map(lineOf), ['30', '29', '2026.2']);
  assert.deepEqual(['30.0.0', '29.1.2', '2026.2.0'].map(slugOf), ['30', '29.1.2', '2026.2.0']);
});

test('a page splits into fields and sections, and headings in code stay code', () => {
  const { meta, body } = parsePage('---\r\nsummary: One line: with a colon\r\ncredit:\r\n---\r\n\r\n## Code & more\r\n\r\nText.\r\n\r\n```shell\r\n## not a heading\r\n```\r\n\r\n### Card\r\n\r\nInside.\r\n\r\n## Last\r\n\r\nEnd.');
  assert.deepEqual(meta, { summary: 'One line: with a colon', credit: '' });
  const sections = markdown.sections(body);
  assert.deepEqual(sections.map(s => [s.id, s.title]), [['code-more', 'Code & more'], ['last', 'Last']]);
  assert.match(sections[0].html, /## not a heading/);
  assert.deepEqual(sections[0].items.map(i => i.title), ['Card']);
  assert.deepEqual(parsePage('No fields').meta, {});
});

test('Markdown becomes figures, titled code, tables and safe links', () => {
  assert.match(markdown.render('![Alt "text"](a.webp "Below")'), /^<figure><img src="\/x\/a\.webp" alt="Alt &quot;text&quot;" width="10" height="5" loading="lazy" \/><figcaption>Below<\/figcaption><\/figure>/);
  assert.match(markdown.render('![Both](both.webp)'), /class="day".*both-dark\.webp.*class="night"/);
  assert.match(markdown.render('![Clip](a.mp4)'), /<video src="\/x\/a\.mp4" aria-label="Clip"/);
  assert.match(markdown.render('```shell Docker\na < b\n```'), /<span>Docker<\/span>.*<code>a &lt; b<\/code>/s);
  assert.match(markdown.render('| a | b |\n| - | - |\n| 1 | 2 |'), /^<div class="table"><table>/);
  assert.match(markdown.render('[x](docs/a.md)'), /href="https:\/\/github\.com\/Smoffyy\/open-quill\/blob\/main\/docs\/a\.md" target="_blank"/);
  assert.match(markdown.render('[x](#there)'), /<a href="#there">x<\/a>/);
  assert.doesNotMatch(markdown.render('Use <script>alert(1)</script> or <name>'), /<script|<name/);
});

test('an image that is missing stops the build and says which page wants it', () => {
  assert.throws(() => imageFinder(SITE, '/', 'release/30/page.md')('images/nope.webp'), /release\/30\/page\.md shows "images\/nope\.webp"/);
  const { width, height } = sizeOf(path.join(SITE, 'images/chat.webp'));
  assert.ok(width > 1000 && height > 500, 'the size of a picture is read from the file');
});

test('a draft is a complete page that parses again', () => {
  const [release] = parseChangelog(LOG);
  const { meta, body } = parsePage(draftPage(release, 'Open Quill 30 is here. More text.\n\nSecond paragraph.'));
  assert.equal(meta.summary, 'Open Quill 30 is here.');
  const sections = markdown.sections(body);
  assert.deepEqual(sections.map(s => s.title), ['Introduction', 'Rivers', 'Boats', 'What changed']);
  assert.equal(sections[0].html, '<p>More text.</p>\n<p>Second paragraph.</p>\n');
  assert.match(sections[1].html, /^<p>They flow now\./);
  assert.equal(firstSentence('No full stop'), 'No full stop');
});

test('search finds single changes, versions and codenames', () => {
  const release = { name: '30.0.0 Harbor', summary: 'All about water', titles: ['Rivers', 'River boats', 'Bridges', 'Rivers'] };
  assert.deepEqual(matchRelease(release, 'river'), ['Rivers', 'River boats']);
  assert.deepEqual(matchRelease(release, 'harbor'), []);
  assert.deepEqual(matchRelease(release, ''), []);
  assert.equal(matchRelease(release, 'desert'), null);
});

test('the whole site builds, every link in it leads somewhere, and nothing loads from elsewhere', () => {
  const base = '/open-quill/';
  const count = buildSite({ out });
  const releases = readReleases();
  assert.equal(count, releases.length);
  assert.equal(new Set(releases.map(r => r.slug)).size, count, 'two releases share an address');

  const pages = fs.readdirSync(out, { recursive: true }).filter(name => name.endsWith('.html'));
  assert.equal(pages.length, count + 2);
  const idsOf = (html) => new Set([...html.matchAll(/ id="([^"]+)"/g)].map(m => m[1]));
  const fileAt = (address) => {
    const file = path.join(out, address.slice(base.length));
    return address.endsWith('/') ? path.join(file, 'index.html') : file;
  };
  for (const name of pages) {
    const html = fs.readFileSync(path.join(out, name), 'utf8');
    const body = html.slice(html.indexOf('<body>'));
    for (const [, source] of html.matchAll(/ (?:src|srcset)="([^"]*)"/g)) {
      assert.ok(source.startsWith(base) && fs.existsSync(fileAt(source)), `${name} loads ${source}`);
    }
    for (const [, href] of body.matchAll(/ href="([^"]*)"/g)) {
      if (/^https?:/.test(href)) continue;
      const [address, hash] = href.split('#');
      const file = address ? fileAt(address) : path.join(out, name);
      assert.ok(fs.existsSync(file), `${name} links to ${href}`);
      if (hash) assert.ok(idsOf(fs.readFileSync(file, 'utf8')).has(hash), `${name} links to ${href}, which has no such section`);
    }
  }
});