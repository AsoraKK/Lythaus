import assert from 'node:assert/strict';
import test from 'node:test';
import { discoveryOptions, feasibleShares, rankDiscovery } from '../src/discovery-policy.ts';

const authors = Array.from({ length: 500 }, (_, i) => ({
  id: i.toString(),
  authorId: 'a' + i,
  level: 1 + Math.floor(i / 100),
  terms: 'Marine Biology',
  format: 'text',
  language: 'en',
  region: 'ZA',
  handle: 'user' + i,
  visible: 0,
}));
const settings = discoveryOptions({});

test('rotation maintains exposure over successive short pages and does not privilege first position', () => {
  const totals = [0, 0, 0, 0, 0];
  const first = new Set();
  let seed = 16;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let page = 0; page < 500; page++) {
    const { selected } = rankDiscovery(authors, settings, 20, totals, random);
    first.add(selected[0].bucket);
    for (const { bucket } of selected) totals[bucket]++;
  }
  assert.deepEqual(totals, [300, 700, 1500, 2500, 5000]);
  assert.ok(first.size > 1);
});

test('availability constrains allocation and newcomers get turns regardless of publication volume', () => {
  assert.deepEqual(feasibleShares([30, 30, 30, 30, 0], 100), [12, 28, 30, 30, 0]);
  const posts = [
    ...authors.slice(0, 10),
    ...authors.slice(0, 40).map((p) => ({ ...p, id: 'duplicate' + p.id, authorId: 'same', level: null })),
  ];
  const { selected } = rankDiscovery(posts, settings, 10);
  assert.equal(new Set(selected.map((t) => t.row.authorId)).size, 10);
  assert.equal(rankDiscovery([authors[4], authors[4]], settings, 10).selected.length, 1);
});

test('reader exclusions take precedence, priorities are stable and signals unrelated to relevance are inert', () => {
  const prefs = discoveryOptions({
    mode: 'strict',
    interests: ['Marine', 'Birds'],
    favourites: ['Birds'],
    languages: ['en'],
    regions: ['ZA'],
    formats: ['text'],
    hiddenAuthors: ['@user2'],
    excluded: ['sponsored'],
  });
  const items = [
    authors[1],
    authors[2],
    { ...authors[3], terms: 'Birds' },
    { ...authors[4], terms: 'birds sponsored' },
    { ...authors[5], terms: 'arts' },
    { ...authors[6], language: 'de' },
    { ...authors[7], format: 'image' },
  ];
  const ranked = (rows) => rankDiscovery(rows, prefs, 20, undefined, () => 0.2).selected.map((p) => p.row.id);
  assert.deepEqual(ranked(items), ['3', '1']);
  assert.deepEqual(
    ranked(items.map((row) => ({ ...row, angry: 500, likes: 999, partner: true, role: 'fellow' }))),
    ['3', '1'],
  );
  assert.throws(() => discoveryOptions({ mode: 'strict' }));
  assert.throws(() => discoveryOptions({ interests: ['arts'], excluded: ['ARTS'] }));
  assert.throws(() => discoveryOptions({ history: ['secret'] }));
  assert.deepEqual(
    rankDiscovery(items, discoveryOptions({ mode: 'newest' }), 2).selected.map((p) => p.row.id),
    ['1', '2'],
  );
});
