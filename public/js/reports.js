/**
 * Report & deck builders. Produce self-contained files (Markdown, printable
 * HTML report, HTML slide deck) from the analysis, plan and story. In
 * shareable mode, private insights and anything citing private records are
 * left out, and raw evidence text is never included.
 */

const KIND_LABEL = { pattern: 'Patterns', turning_point: 'Turning points', blind_spot: 'Blind spots' };

/** Escape text for safe insertion into generated HTML files. */
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/**
 * Select the content a report may contain.
 * @param {{analysis: any, plan?: any, story?: any, records: any[], shareable: boolean}} input
 */
export function reportContent({ analysis, plan, story, records, shareable }) {
  const privateIds = new Set(records.filter((r) => r.private).map((r) => r.id));
  const insights = analysis.insights.filter((i) => !i.withdrawn
    && (!shareable || (!i.private && !i.evidence.some((id) => privateIds.has(id)))));
  const byKind = Object.keys(KIND_LABEL).map((kind) => ({ kind, label: KIND_LABEL[kind], items: insights.filter((i) => i.kind === kind) }));
  const monthly = analysis.coverage.monthly ?? [];
  const sorted = [...analysis.months].sort((a, b) => a.energy - b.energy);
  return {
    summary: analysis.summary,
    stats: {
      entries: shareable ? records.length - privateIds.size : records.length,
      sources: analysis.coverage.sources.length,
      months: monthly.length,
      lowest: sorted[0],
      highest: sorted.at(-1),
    },
    byKind,
    gaps: analysis.gaps,
    plan,
    story, // already privacy-filtered server-side when generated
    excludedInsights: analysis.insights.length - insights.length,
  };
}

/** @param {ReturnType<typeof reportContent>} c */
export function reportMarkdown(c, title) {
  const lines = [`# ${title}`, '', c.summary, '', '## At a glance',
    `- ${c.stats.entries} entries from ${c.stats.sources} sources across ${c.stats.months} months`];
  if (c.stats.highest) lines.push(`- Most energising month: ${c.stats.highest.month} (${c.stats.highest.label})`);
  if (c.stats.lowest) lines.push(`- Most draining month: ${c.stats.lowest.month} (${c.stats.lowest.label})`);
  for (const group of c.byKind) {
    if (!group.items.length) continue;
    lines.push('', `## ${group.label}`);
    for (const i of group.items) lines.push(`- **${i.title}** (${i.period}, ${i.confidence} confidence): ${i.detail}`);
  }
  if (c.plan) {
    lines.push('', '## Plan for next year', `**${c.plan.headline}**`, '', `_${c.plan.capacityNote}_`);
    for (const q of c.plan.quarters) {
      lines.push('', `### ${q.quarter}: ${q.focus}`, ...q.commitments.map((x) => `- ${x.action} (measure: ${x.measure})`));
    }
  }
  if (c.gaps.length) lines.push('', '## Limits of this analysis', ...c.gaps.map((g) => `- ${g}`));
  return lines.join('\n');
}

const REPORT_CSS = `body{font-family:system-ui,Segoe UI,Roboto,sans-serif;max-width:860px;margin:2rem auto;padding:0 1rem;color:#1b1f24;line-height:1.55}
h1{font-size:2rem;margin-bottom:.25rem}h2{border-bottom:2px solid #1a56db;padding-bottom:.25rem;margin-top:2rem}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:.75rem}.stat{background:#f1f5fb;border-radius:8px;padding:.75rem}
.stat b{display:block;font-size:1.4rem}.card{border:1px solid #d5dae1;border-radius:8px;padding:.75rem 1rem;margin:.5rem 0;break-inside:avoid}
.meta{color:#555e69;font-size:.9rem}.charts svg{max-width:100%;height:auto}.charts figure{margin:1rem 0;break-inside:avoid}
.grid{stroke:#e3e7ec}.tick{font-size:11px;fill:#555e69}.bar-a{fill:#1a56db}.bar-b{fill:#d97706}.bar-c{fill:#059669}.line{fill:none;stroke:#1a56db;stroke-width:2.5}.dot{fill:#1a56db}
@media print{body{margin:0}h2{break-after:avoid}}`;

/**
 * Printable HTML report (use the browser's Print → Save as PDF).
 * @param {ReturnType<typeof reportContent>} c
 * @param {string} title
 * @param {string[]} chartSvgs Serialised SVG charts.
 */
export function reportHtml(c, title, chartSvgs = []) {
  const e = escapeHtml;
  const stat = (label, value) => `<div class="stat"><b>${e(value)}</b>${e(label)}</div>`;
  const sections = c.byKind.filter((g) => g.items.length).map((g) => `<h2>${e(g.label)}</h2>${g.items.map((i) => `
    <div class="card"><h3>${e(i.title)}</h3><p class="meta">${e(i.period)} · ${e(i.confidence)} confidence</p><p>${e(i.detail)}</p></div>`).join('')}`).join('');
  const plan = c.plan ? `<h2>Plan for next year</h2><p><strong>${e(c.plan.headline)}</strong></p><p class="meta">${e(c.plan.capacityNote)}</p>
    ${c.plan.quarters.map((q) => `<div class="card"><h3>${e(q.quarter)}: ${e(q.focus)}</h3><ul>${q.commitments.map((x) => `<li><strong>${e(x.action)}</strong> — ${e(x.why)} <span class="meta">(Measure: ${e(x.measure)})</span></li>`).join('')}</ul></div>`).join('')}` : '';
  const story = c.story ? `<h2>${e(c.story.title)}</h2><p class="meta">${e(c.story.subtitle)}</p>${c.story.sections.map((s) => `<h3>${e(s.heading)}</h3><p>${e(s.body)}</p>`).join('')}<p><em>${e(c.story.closing)}</em></p>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)}</title><style>${REPORT_CSS}</style></head><body>
<h1>${e(title)}</h1><p class="meta">Generated ${e(new Date().toISOString().slice(0, 10))} by Year-in-Review Analyst (Gemini). Every insight is backed by cited records in the app.</p>
<h2>Executive summary</h2><p>${e(c.summary)}</p>
<div class="stats">${stat('entries analysed', c.stats.entries)}${stat('sources', c.stats.sources)}${stat('months covered', c.stats.months)}${c.stats.lowest ? stat('most draining month', c.stats.lowest.month) : ''}${c.stats.highest ? stat('most energising month', c.stats.highest.month) : ''}</div>
${chartSvgs.length ? `<h2>The year in charts</h2><div class="charts">${chartSvgs.join('')}</div>` : ''}
${sections}${plan}${story}
${c.gaps.length ? `<h2>Limits of this analysis</h2><ul>${c.gaps.map((g) => `<li>${e(g)}</li>`).join('')}</ul>` : ''}
</body></html>`;
}

const DECK_CSS = `*{box-sizing:border-box}body{margin:0;font-family:system-ui,Segoe UI,Roboto,sans-serif;background:#0f172a;color:#f1f5f9}
.slide{display:none;min-height:100vh;padding:6vh 8vw;flex-direction:column;justify-content:center}.slide.active{display:flex}
h1{font-size:clamp(2rem,5vw,3.5rem);margin:0 0 1rem}h2{font-size:clamp(1.5rem,3.5vw,2.4rem);margin:0 0 .5rem;color:#93c5fd}
.insight{font-size:clamp(1rem,2vw,1.35rem);opacity:.9;margin:0 0 1.5rem}ul{font-size:clamp(1rem,2vw,1.3rem);line-height:1.6}li{margin:.4rem 0}
.meta{color:#94a3b8}.stats{display:flex;gap:2rem;flex-wrap:wrap}.stats b{display:block;font-size:2.5rem;color:#fbbf24}
.rec{border-left:4px solid #fbbf24;padding-left:1rem;margin-top:1.5rem;font-size:1.1rem}
nav{position:fixed;bottom:1rem;right:1.5rem;display:flex;gap:.5rem;align-items:center;color:#94a3b8}
button{background:#1e293b;color:#f1f5f9;border:1px solid #334155;border-radius:6px;padding:.4rem .8rem;font:inherit;cursor:pointer}
button:focus-visible{outline:3px solid #fbbf24}svg{max-width:100%;height:auto;max-height:55vh;background:#fff;border-radius:8px;padding:.5rem}
.grid{stroke:#e3e7ec}.tick{font-size:11px;fill:#555e69}.bar-a{fill:#1a56db}.bar-b{fill:#d97706}.bar-c{fill:#059669}.line{fill:none;stroke:#1a56db;stroke-width:2.5}.dot{fill:#1a56db}
@media print{.slide{display:flex;page-break-after:always;min-height:auto;height:100vh}nav{display:none}}`;

const DECK_JS = `const s=[...document.querySelectorAll('.slide')];let i=0;const c=document.getElementById('count');
function go(n){s[i].classList.remove('active');i=Math.max(0,Math.min(s.length-1,n));s[i].classList.add('active');c.textContent=(i+1)+' / '+s.length;}
document.getElementById('prev').onclick=()=>go(i-1);document.getElementById('next').onclick=()=>go(i+1);
document.addEventListener('keydown',e=>{if(['ArrowRight','PageDown',' '].includes(e.key)){e.preventDefault();go(i+1)}if(['ArrowLeft','PageUp'].includes(e.key))go(i-1);if(e.key==='Home')go(0);if(e.key==='End')go(s.length-1)});go(0);`;

/**
 * HTML slide deck: each slide has a headline, supporting insight and a recommendation.
 * Arrow keys navigate; Print → Save as PDF gives one slide per page.
 */
export function deckHtml(c, title, chartSvgs = []) {
  const e = escapeHtml;
  const slides = [];
  const slide = (body) => slides.push(`<section class="slide" aria-roledescription="slide">${body}</section>`);

  slide(`<h1>${e(title)}</h1><p class="insight">${e(c.summary)}</p><p class="meta">Evidence-backed review generated with Gemini</p>`);
  slide(`<h2>The year at a glance</h2><div class="stats"><div><b>${e(c.stats.entries)}</b>entries</div><div><b>${e(c.stats.sources)}</b>sources</div><div><b>${e(c.stats.months)}</b>months</div></div>
    ${c.stats.lowest ? `<p class="rec">Most draining: <strong>${e(c.stats.lowest.month)}</strong>, ${e(c.stats.lowest.label)}. Most energising: <strong>${e(c.stats.highest.month)}</strong>, ${e(c.stats.highest.label)}.</p>` : ''}`);
  chartSvgs.slice(0, 2).forEach((svg) => slide(`<h2>The year in data</h2>${svg}`));
  for (const group of c.byKind) {
    for (const i of group.items.slice(0, 3)) {
      slide(`<p class="meta">${e(group.label.replace(/s$/, ''))} · ${e(i.period)} · ${e(i.confidence)} confidence</p><h2>${e(i.title)}</h2><p class="insight">${e(i.detail)}</p>`);
    }
  }
  if (c.plan) {
    slide(`<h2>Next year: ${e(c.plan.headline)}</h2><p class="insight">${e(c.plan.capacityNote)}</p><ul>${c.plan.quarters.map((q) => `<li><strong>${e(q.quarter)}</strong>: ${e(q.focus)}</li>`).join('')}</ul>`);
    if (c.plan.stopDoing.length) slide(`<h2>Stop doing</h2><ul>${c.plan.stopDoing.map((x) => `<li><strong>${e(x.action)}</strong> — ${e(x.why)}</li>`).join('')}</ul>`);
  }
  slide(`<h2>What the data can't tell us</h2><ul>${(c.gaps.length ? c.gaps : ['No major gaps reported.']).map((g) => `<li>${e(g)}</li>`).join('')}</ul>`);

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)}</title><style>${DECK_CSS}</style></head><body>
<main>${slides.join('\n')}</main>
<nav aria-label="Slide navigation"><button id="prev" aria-label="Previous slide">◀</button><span id="count" aria-live="polite"></span><button id="next" aria-label="Next slide">▶</button></nav>
<script>${DECK_JS}</script></body></html>`;
}
