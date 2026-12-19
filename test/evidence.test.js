import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAggregates, buildContext, selectRecords, verifyCitations, filterPrivate, redact,
} from '../src/lib/evidence.js';
import { LruCache, cacheKey } from '../src/lib/cache.js';
import { validateRecords } from '../src/lib/validate.js';
import { HttpError } from '../src/lib/errors.js';

const rec = (id, date, type = 'journal', extra = {}) => ({ id, date, type, source: 's', text: `entry ${id}`, private: false, ...extra });

test('buildAggregates totals by month and reports empty months', () => {
  const agg = buildAggregates([
    rec('E1', '2026-01-03', 'expense', { amount: 10.5 }),
    rec('E2', '2026-01-09', 'calendar', { durationMin: 90 }),
    rec('E3', '2026-03-01'),
    rec('E4', null),
  ]);
  assert.deepEqual(agg.months.map((m) => m.month), ['2026-01', '2026-02', '2026-03']);
  assert.equal(agg.months[0].spend, 10.5);
  assert.equal(agg.months[0].scheduledHours, 1.5);
  assert.deepEqual(agg.emptyMonths, ['2026-02']);
  assert.equal(agg.undated, 1);
});

test('selectRecords keeps narrative records and samples the rest', () => {
  const records = [
    ...Array.from({ length: 5 }, (_, i) => rec(`E${i + 1}`, '2026-01-01')),
    ...Array.from({ length: 100 }, (_, i) => rec(`E${i + 6}`, '2026-02-01', 'expense')),
  ];
  const { selected, omitted } = selectRecords(records, 20);
  assert.equal(selected.length, 20);
  assert.equal(omitted, 85);
  assert.equal(selected.filter((r) => r.type === 'journal').length, 5);
  assert.match(buildContext(records, { maxRecords: 20 }).sampling, /85 of 105/);
});

test('verifyCitations drops invented ids and downgrades unsupported claims', () => {
  const known = new Set(['E1', 'E2']);
  const ok = verifyCitations({ evidence: ['E1', 'E99', 'E1'], confidence: 'high' }, known);
  assert.deepEqual(ok.evidence, ['E1']);
  assert.equal(ok.droppedCitations, 2);
  assert.equal(ok.confidence, 'high');

  const bad = verifyCitations({ evidence: ['E42'], confidence: 'high' }, known);
  assert.equal(bad.unsupported, true);
  assert.equal(bad.confidence, 'low');
  assert.match(bad.evidenceNote, /hunch/);
});

test('filterPrivate removes private records and insights citing them', () => {
  const records = [rec('E1', '2026-01-01'), rec('E2', '2026-01-02', 'journal', { private: true })];
  const insights = [
    { id: 'I1', evidence: ['E1'] },
    { id: 'I2', evidence: ['E1', 'E2'] },
    { id: 'I3', evidence: ['E1'], private: true },
  ];
  const out = filterPrivate(records, insights);
  assert.deepEqual(out.records.map((r) => r.id), ['E1']);
  assert.deepEqual(out.insights.map((i) => i.id), ['I1']);
  assert.deepEqual(out.excluded, { records: 1, insights: 2 });
});

test('redact is case-insensitive and regex-safe', () => {
  assert.equal(redact('Met Meera and meera.co (c++)', ['Meera', 'c++']), 'Met [private] and [private].co ([private])');
  assert.equal(redact('unchanged', ['a']), 'unchanged'); // terms shorter than 2 chars ignored
});

test('LruCache evicts oldest entries and expires by TTL', () => {
  let now = 0;
  const cache = new LruCache({ maxEntries: 2, ttlMs: 100, now: () => now });
  cache.set('a', 1); cache.set('b', 2); cache.get('a'); cache.set('c', 3);
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('a'), 1);
  now = 500;
  assert.equal(cache.get('a'), undefined);
  assert.equal(cacheKey({ x: 1 }), cacheKey({ x: 1 }));
});

test('validateRecords sanitises and rejects bad input', () => {
  const [r] = validateRecords([{ id: 'E1', type: 'bogus', date: 'not-a-date', text: 'hi\u0000 there', private: 'yes' }]);
  assert.equal(r.type, 'note');
  assert.equal(r.date, null);
  assert.equal(r.text, 'hi there');
  assert.equal(r.private, false);
  assert.throws(() => validateRecords([]), HttpError);
  assert.throws(() => validateRecords([{ id: 'E1' }, { id: 'E1' }]), /duplicate/);
  assert.throws(() => validateRecords([{ id: '<script>' }]), HttpError);
});
