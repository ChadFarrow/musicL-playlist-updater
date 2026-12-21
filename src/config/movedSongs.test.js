import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MOVED_SONGS, currentFeedGuid } from './movedSongs.js';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

test('every row is a pair of feed GUIDs with at least one named song, and no old GUID comes twice', () => {
  for (const { old, current, songs } of MOVED_SONGS) {
    assert.match(old, GUID);
    assert.match(current, GUID);
    assert.ok(Object.keys(songs).length > 0, old);
    for (const [itemGuid, title] of Object.entries(songs)) assert.ok(itemGuid && title, old);
  }
  const olds = MOVED_SONGS.map((row) => row.old);
  assert.equal(new Set(olds).size, olds.length);
});

test('no current GUID is itself an old one, so a rebuild changes nothing more', () => {
  const olds = new Set(MOVED_SONGS.map((row) => row.old));
  for (const { current } of MOVED_SONGS) assert.ok(!olds.has(current), current);
});

test('a proven song gets its current feed GUID; any other song keeps the one it has', () => {
  const [ruleTheWorld, them] = ['9ac3be63-c9a3-4065-88fe-5f07006a1abe', 'b62cd990-782c-59b2-b894-be436e0d1774'];
  assert.equal(currentFeedGuid('e4ce7211-2982-5d6e-a20d-9ddd46bb893b', ruleTheWorld), them);
  assert.equal(currentFeedGuid(them, ruleTheWorld), them);
  // Another song under the same old GUID is not proven by this one.
  assert.equal(currentFeedGuid('e4ce7211-2982-5d6e-a20d-9ddd46bb893b', 'other'), 'e4ce7211-2982-5d6e-a20d-9ddd46bb893b');
  // Flow Gnar: the pair is proven for "The Whip", not for this item GUID.
  assert.equal(
    currentFeedGuid('f002a096-086e-48bb-8672-036b717d80ee', '04e812f9-1993-5aa1-9ab5-a9cf0cd81e82'),
    'f002a096-086e-48bb-8672-036b717d80ee'
  );
});
