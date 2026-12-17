import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changelogEntries, latestEntry, entryFor } from '../lib/changelog.js';

const LOG = [
  '# Changelog',
  '',
  '---',
  '',
  '## [28.4.0] - TBD',
  '### Changed',
  '- **Thing** - a line that mentions ## [27.0.0] in passing.',
  '',
  '## [28.3.1] - 2026-12-16',
  '### Fixed',
  '',
  '## [28.3.0]',
  ''
].join('\n');

test('changelogEntries reads every heading in order with its date', () => {
  const entries = changelogEntries(LOG);
  assert.deepEqual(entries.map(e => e.version), ['28.4.0', '28.3.1', '28.3.0']);
  assert.equal(entries[1].date, '2026-12-16');
  assert.equal(entries[1].heading, '## [28.3.1] - 2026-12-16');
});

test('a heading without a real date has an empty date', () => {
  assert.equal(entryFor(LOG, '28.4.0').date, '');
  assert.equal(entryFor(LOG, '28.4.0').heading, '## [28.4.0] - TBD');
  assert.equal(entryFor(LOG, '28.3.0').date, '');
  assert.equal(entryFor('## [1.0.0] - 16/12/2026', '1.0.0').date, '');
});

test('latestEntry is the first heading, which sync-version takes the version from', () => {
  assert.equal(latestEntry(LOG).version, '28.4.0');
  assert.equal(latestEntry('## [28.4.0] - 2026-12-20\r\n### Added\r\n').date, '2026-12-20');
});

test('entryFor matches the exact version and nothing in body text', () => {
  assert.equal(entryFor(LOG, '27.0.0'), null);
  assert.equal(entryFor(LOG, '28.3'), null);
  assert.equal(latestEntry(''), null);
  assert.equal(latestEntry(null), null);
});