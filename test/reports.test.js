import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, reportContent, reportMarkdown, reportHtml, deckHtml } from '../public/js/reports.js';

const analysis = {
  summary: 'Two halves <b>.',
  insights: [
    { id: 'I1', kind: 'pattern', title: 'Crunch <script>', detail: 'd', period: 'Mar', confidence: 'high', evidence: ['E1'] },
    { id: 'I2', kind: 'blind_spot', title: 'Family', detail: 'd', period: 'Mar', confidence: 'medium', evidence: ['E2'] },
    { id: 'I3', kind: 'turning_point', title: 'Mine only', detail: 'd', period: 'Sep', confidence: 'high', evidence: ['E1'], private: true },
    { id: 'I4', kind: 'pattern', title: 'Withdrawn one', detail: 'd', period: 'Jan', confidence: 'low', evidence: ['E1'], withdrawn: true },
  ],
  months: [{ month: '2026-03', energy: 1, label: 'Crunch' }, { month: '2026-07', energy: 5, label: 'Holiday' }],
  gaps: ['No February data'],
  coverage: { sources: ['a', 'b'], monthly: [{ month: '2026-03' }, { month: '2026-07' }] },
};
const records = [{ id: 'E1', private: false }, { id: 'E2', private: true }];

test('escapeHtml neutralises markup', () => {
  assert.equal(escapeHtml('<a href="x">&\''), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
});

test('shareable reports exclude private, private-evidence and withdrawn insights', () => {
  const shared = reportContent({ analysis, records, shareable: true });
  const titles = shared.byKind.flatMap((g) => g.items.map((i) => i.title));
  assert.deepEqual(titles, ['Crunch <script>']);
  assert.equal(shared.excludedInsights, 3);
  assert.equal(shared.stats.entries, 1);

  const full = reportContent({ analysis, records, shareable: false });
  assert.equal(full.byKind.flatMap((g) => g.items).length, 3);
  assert.equal(full.stats.lowest.month, '2026-03');
  assert.equal(full.stats.highest.month, '2026-07');
});

test('HTML report and deck escape AI text', () => {
  const content = reportContent({ analysis, records, shareable: true });
  for (const html of [reportHtml(content, 'T'), deckHtml(content, 'T')]) {
    assert.ok(!html.includes('<script>C') && !html.includes('Crunch <script>'));
    assert.ok(html.includes('Crunch &lt;script&gt;'));
  }
  assert.match(deckHtml(content, 'T'), /class="slide"/);
  assert.match(reportMarkdown(content, 'T'), /## Limits of this analysis/);
});
