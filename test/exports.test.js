/**
 * Exported report/deck charts must be readable on their own: every chart
 * class styled (the missing .area rule painted a black block), titles and
 * takeaways kept, months human-readable.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reportHtml, deckHtml, fmtMonth } from '../public/js/reports.js';
import { energyTakeaway, totalTakeaway } from '../public/js/charts.js';

const content = {
  summary: 'A year of two halves.',
  stats: { entries: 30, sources: 7, months: 10, lowest: { month: '2026-03', energy: 1, label: 'Crunch' }, highest: { month: '2026-10', energy: 5, label: 'Peak' } },
  byKind: [{ kind: 'pattern', label: 'Patterns', items: [{ title: 'T', detail: 'D', period: 'Mar', confidence: 'high', evidence: ['E1', 'E2'] }] }],
  gaps: ['No data for November.'],
  plan: null,
  story: null,
  excludedInsights: 0,
};
const chart = { title: 'Energy by Month', subtitle: '1 = draining · 5 = energising', takeaway: 'Lowest point: Mar (1/5).', svg: '<svg class="chart-svg"><polygon class="area"/></svg>' };

test('report keeps chart titles and takeaways and styles every chart class', () => {
  const html = reportHtml(content, 'My Year', [chart]);
  for (const cls of ['.area', '.line', '.dot-1', '.dot-5', '.val-label', '.bar-a', '.bar-b', '.bar-c', '.tick']) {
    assert.ok(html.includes(cls), `missing CSS for ${cls}`);
  }
  assert.match(html, /<figcaption>Energy by Month<\/figcaption>/);
  assert.match(html, /Key takeaway: Lowest point: Mar \(1\/5\)\./);
  assert.match(html, /Mar 2026/);
  assert.ok(!html.includes('>2026-03<'), 'raw month ids should be formatted');
});

test('deck gives every chart its own slide headed by the takeaway', () => {
  const html = deckHtml(content, 'My Year', [chart, { ...chart, title: 'Spend', takeaway: 'Biggest: Mar.' }]);
  assert.match(html, /<h2>Lowest point: Mar \(1\/5\)\.<\/h2>/);
  assert.match(html, /<h2>Biggest: Mar\.<\/h2>/);
  assert.ok(html.includes('.chart-svg .area{fill:#7c3aed;fill-opacity:.14}'));
  assert.match(deckHtml(content, 'x', ['<svg></svg>']), /<svg><\/svg>/, 'bare SVG strings still accepted');
});

test('takeaways are computed in code', () => {
  assert.equal(fmtMonth('2026-10'), 'Oct 2026');
  assert.equal(energyTakeaway([{ label: 'Jan', value: 3 }, { label: 'Mar', value: 1 }, { label: 'Sep', value: 5 }, { label: 'Oct', value: 5 }]),
    'Lowest point: Mar (1/5). Highest: Sep and Oct (5/5).');
  assert.equal(totalTakeaway([{ label: 'Jan', value: 4200 }, { label: 'Feb', value: 0 }, { label: 'Mar', value: 4900 }], { unit: 'spent', noun: 'spend' }),
    '9.1k spent in total. Biggest: Mar (4.9k, 54% of the year). 1 month had no tracked spend.');
  assert.equal(totalTakeaway([{ label: 'Jan', value: 0 }], { unit: 'hours', noun: 'time' }), '');
});
