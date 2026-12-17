import test from 'node:test';
import assert from 'node:assert/strict';
import { changelog } from '../src/changelog.js';
import { communityCatalog } from '../src/community-catalog.js';

test('changelog dates are valid and newest first', () => {
  for (const [index, entry] of changelog.entries()) {
    assert.equal(new Date(entry.date).toISOString().slice(0, 10), entry.date);
    if (index) assert.ok(entry.date < changelog[index - 1].date);
    assert.ok(entry.title.trim() && entry.notes.length && entry.notes.every(note => note.trim()));
  }
});

test('each post-launch tool has one changelog entry', () => {
  const expected = Object.values(communityCatalog).flat().map(tool => tool.slug);
  const recorded = changelog.flatMap(entry => entry.tools ?? []);
  assert.deepEqual(recorded.sort(), expected.sort());
});
