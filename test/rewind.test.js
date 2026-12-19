import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRewindSlides, wrapText, escapeXml, redactText } from '../public/js/rewind.js';

const months = ['01', '02', '03', '04', '05', '06'].map((m, i) => ({
  month: `2026-${m}`, energy: [4, 3, 2, 1, 3, 5][i], label: ['Fresh start', 'Steady', 'Crunch', 'Burnout', 'Recovery', 'Best month'][i], evidence: ['E1'],
}));
const analysis = {
  summary: 'A year of two halves.',
  insights: [
    { id: 'I1', kind: 'pattern', title: 'Crunch after launches with Meera', detail: 'Weekend work followed launches [E1].', confidence: 'high', evidence: ['E1'] },
    { id: 'I2', kind: 'turning_point', title: 'SECRET family move', detail: 'From private notes.', confidence: 'high', evidence: ['E2'] },
    { id: 'I3', kind: 'blind_spot', title: 'Hidden by user', detail: 'x', confidence: 'medium', evidence: ['E1'], private: true },
    { id: 'I4', kind: 'turning_point', title: 'Withdrawn claim', detail: 'x', confidence: 'high', evidence: ['E1'], withdrawn: true },
    { id: 'I5', kind: 'blind_spot', title: 'Spend <outran> results & "leads"', detail: 'Ads doubled.', confidence: 'medium', evidence: ['E1'] },
  ],
  months,
  gaps: ['No CRM export was provided.'],
  coverage: { totalRecords: 2, sources: ['j.md', 'f.md'], monthly: months.map((m) => ({ month: m.month, records: 3, spend: 1234.5, scheduledHours: 10 })) },
};
const records = [
  { id: 'E1', source: 'j.md', private: false, text: 'ok' },
  { id: 'E2', source: 'f.md', private: true, text: 'SECRET' },
];

test('builds the full story sequence when data allows', () => {
  const slides = buildRewindSlides({ analysis, records });
  assert.deepEqual(slides.map((s) => s.id), ['intro', 'numbers', 'best', 'toughest', 'arc', 'pattern', 'blind', 'honest', 'next', 'outro']);
  for (const s of slides) {
    assert.match(s.svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 1080 1920"/);
    assert.ok(!/style=/.test(s.svg), 'no inline styles (strict CSP)');
  }
  const best = slides.find((s) => s.id === 'best');
  assert.match(best.svg, /June/);
  assert.match(slides.find((s) => s.id === 'toughest').svg, /April/);
});

test('never includes private, withdrawn or private-evidence insights, money or citations', () => {
  const all = buildRewindSlides({ analysis, records }).map((s) => s.svg).join('\n');
  assert.ok(!all.includes('SECRET'), 'insight citing a private record leaked');
  assert.ok(!all.includes('Hidden by user'), 'private insight leaked');
  assert.ok(!all.includes('Withdrawn claim'), 'withdrawn insight leaked');
  assert.ok(!all.includes('1234') && !all.includes('$'), 'money leaked');
  assert.ok(!all.includes('[E1]'), 'citation markers should be stripped');
  assert.match(all, /backed by 1 record</);
});

test('applies redaction terms and escapes markup', () => {
  const all = buildRewindSlides({ analysis, records, privateTerms: ['meera'] }).map((s) => s.svg).join('\n');
  assert.ok(!/meera/i.test(all));
  assert.match(all, /\[private\]/);
  assert.match(all, /Spend &lt;outran&gt;/);
  assert.match(all, /&amp; &quot;leads&quot;/);
});

test('uses the plan when there is one, and copes with thin data', () => {
  const withPlan = buildRewindSlides({ analysis, records, plan: { headline: 'Fewer heroics', quarters: [{ quarter: 'Q1', focus: 'Rest and reset' }] } });
  assert.match(withPlan.find((s) => s.id === 'next').svg, /Fewer heroics/);
  const thin = buildRewindSlides({ analysis: { insights: [], months: [], gaps: [], coverage: {} } });
  assert.deepEqual(thin.map((s) => s.id), ['intro', 'numbers', 'next', 'outro']);
  assert.deepEqual(buildRewindSlides({ analysis: null }), []);
});

test('helpers wrap, escape and redact', () => {
  assert.deepEqual(wrapText('one two three four five', 9, 2), ['one two', 'three…']);
  assert.deepEqual(wrapText('short', 20, 3), ['short']);
  assert.equal(escapeXml('<a & "b">'), '&lt;a &amp; &quot;b&quot;&gt;');
  assert.equal(redactText('Met Meera and meera.', ['Meera']), 'Met [private] and [private].');
});
