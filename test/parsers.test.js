import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  normalizeDate, parseCsv, csvToRecords, icsToRecords, textToRecords, inferType, parseFile, cleanText, MAX_TEXT_LENGTH,
} from '../public/js/parsers.js';

test('normalizeDate handles common formats', () => {
  assert.equal(normalizeDate('2026-03-14 notes'), '2026-03-14');
  assert.equal(normalizeDate('20260314T090000Z'), '2026-03-14');
  assert.equal(normalizeDate('3/14/2026'), '2026-03-14');
  assert.equal(normalizeDate('March 14, 2026'), '2026-03-14');
  assert.equal(normalizeDate('14th March 2026'), '2026-03-14');
  assert.equal(normalizeDate('## September 2026'), '2026-09-01');
});

test('normalizeDate rejects invalid dates', () => {
  assert.equal(normalizeDate('2026-02-31'), null);
  assert.equal(normalizeDate('no date here'), null);
  assert.equal(normalizeDate(''), null);
  assert.equal(normalizeDate(undefined), null);
});

test('parseCsv handles quotes, escaped quotes and CRLF', () => {
  const rows = parseCsv('a,b\r\n"x, y","say ""hi"""\r\n\r\n1,2');
  assert.deepEqual(rows, [['a', 'b'], ['x, y', 'say "hi"'], ['1', '2']]);
});

test('csvToRecords detects date, amount, category and duration', () => {
  const records = csvToRecords('date,description,category,amount,duration_minutes\n2026-01-02,Gym,Health,"$480.00",30', { source: 'e.csv', type: 'expense' });
  assert.equal(records.length, 1);
  assert.equal(records[0].date, '2026-01-02');
  assert.equal(records[0].amount, 480);
  assert.equal(records[0].category, 'Health');
  assert.equal(records[0].durationMin, 30);
});

test('icsToRecords unfolds lines and computes duration', () => {
  const ics = 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20260210T170000Z\nDTEND:20260210T190000Z\nSUMMARY:Scope\n  review\nEND:VEVENT\nEND:VCALENDAR';
  const [record] = icsToRecords(ics, { source: 'c.ics' });
  assert.equal(record.date, '2026-02-10');
  assert.equal(record.durationMin, 120);
  assert.equal(record.text, 'Scope review');
});

test('textToRecords splits dated entries and inherits month headings', () => {
  const text = '## March 2026\nFelt tired all week and skipped the gym.\n\n2026-04-02 Shipped the beta to customers.';
  const records = textToRecords(text, { source: 'j.md', type: 'journal' });
  assert.equal(records.length, 2);
  assert.equal(records[0].date, '2026-03-01');
  assert.equal(records[1].date, '2026-04-02');
});

test('inferType and cleanText', () => {
  assert.equal(inferType('calendar.ics'), 'calendar');
  assert.equal(inferType('Q2-retro.md'), 'retro');
  assert.equal(inferType('expenses.csv'), 'expense');
  assert.equal(cleanText('x'.repeat(MAX_TEXT_LENGTH + 50)).length, MAX_TEXT_LENGTH);
});

test('every demo file parses into dated records', async () => {
  for (const name of ['journal-2026.md', 'calendar-2026.ics', 'expenses-2026.csv', 'gym-activity.csv', 'project-log.md', 'q2-retro.md', 'family-notes.md']) {
    const text = await readFile(new URL(`../public/demo/${name}`, import.meta.url), 'utf8');
    const records = parseFile(name, text);
    assert.ok(records.length > 0, `${name} produced no records`);
    assert.ok(records.every((r) => r.date), `${name} has undated records`);
  }
});
