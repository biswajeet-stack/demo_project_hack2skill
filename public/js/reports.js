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
  if (c.stats.highest) lines.push(`- Most energising month: ${fmtMonth(c.stats.highest.month)} (${c.stats.highest.label})`);
  if (c.stats.lowest) lines.push(`- Most draining month: ${fmtMonth(c.stats.lowest.month)} (${c.stats.lowest.label})`);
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

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-03" → "Mar 2026" (leaves anything else unchanged). */
export function fmtMonth(value) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(value ?? ''));
  return m ? `${MONTHS_SHORT[Number(m[2]) - 1]} ${m[1]}` : String(value ?? '');
}

/** Accept either a bare SVG string (older callers) or {title, subtitle, takeaway, svg}. */
const asChart = (c) => (typeof c === 'string' ? { title: '', subtitle: '', takeaway: '', svg: c } : c);

/** Complete chart styling for exported files (the app's CSS isn't included there). */
const CHART_CSS = `.chart-svg{width:100%;height:auto;display:block}
.chart-svg .grid{stroke:#e4e1f5;stroke-dasharray:4 4}
.chart-svg .tick{font:12px system-ui,Segoe UI,Roboto,sans-serif;fill:#5b5878}
.chart-svg .tick-x{font-weight:600}
.chart-svg .val-label{font:700 13px system-ui,Segoe UI,Roboto,sans-serif;fill:#1e1b3a}
.chart-svg .bar-a{fill:#7c3aed}.chart-svg .bar-b{fill:#f97316}.chart-svg .bar-c{fill:#14b8a6}
.chart-svg .area{fill:#7c3aed;fill-opacity:.14}
.chart-svg .line{fill:none;stroke:#7c3aed;stroke-width:3.5;stroke-linecap:round;stroke-linejoin:round}
.chart-svg .dot{fill:#7c3aed;stroke:#fff;stroke-width:2}
.chart-svg .dot-1{fill:#dc2626}.chart-svg .dot-2{fill:#f97316}.chart-svg .dot-3{fill:#94a3b8}.chart-svg .dot-4{fill:#22c55e}.chart-svg .dot-5{fill:#059669}`;

const REPORT_CSS = `*{box-sizing:border-box}body{font-family:system-ui,Segoe UI,Roboto,sans-serif;margin:0;color:#1e1b3a;line-height:1.6;background:#f6f5ff}
.wrap{max-width:900px;margin:0 auto;padding:0 1.25rem 3rem}
header{background:linear-gradient(120deg,#4f46e5,#7c3aed 48%,#be185d);color:#fff;padding:2.2rem 1.25rem;margin-bottom:1.5rem}
header .inner{max-width:900px;margin:0 auto}header h1{font-size:2.2rem;margin:.2rem 0}header .meta{color:rgba(255,255,255,.85)}
.brand{font-weight:800;letter-spacing:.08em;text-transform:uppercase;font-size:.8rem;opacity:.9}
h2{font-size:1.35rem;margin:2.2rem 0 .8rem;padding-left:.7rem;border-left:5px solid #7c3aed}
.summary{font-size:1.1rem;background:#fff;border-radius:14px;padding:1rem 1.25rem;box-shadow:0 8px 24px -14px rgba(30,27,58,.25)}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:.75rem;margin-top:1rem}
.stat{background:#fff;border-radius:14px;padding:.9rem 1rem;border-top:4px solid #7c3aed;box-shadow:0 8px 24px -14px rgba(30,27,58,.25)}
.stat:nth-child(2){border-top-color:#0f766e}.stat:nth-child(3){border-top-color:#f97316}.stat:nth-child(4){border-top-color:#dc2626}.stat:nth-child(5){border-top-color:#059669}
.stat b{display:block;font-size:1.5rem}.stat span{color:#5b5878;font-size:.9rem}
figure{margin:1rem 0;background:#fff;border-radius:14px;padding:1.1rem 1.25rem;box-shadow:0 8px 24px -14px rgba(30,27,58,.25);break-inside:avoid}
figcaption{font-weight:800;font-size:1.1rem}.sub{color:#5b5878;margin:.1rem 0 .7rem;font-size:.92rem}
.takeaway{margin:.7rem 0 0;padding:.6rem .85rem;background:#ede9fe;border-radius:10px;font-weight:600}
.card{background:#fff;border-radius:14px;padding:.9rem 1.15rem;margin:.6rem 0;border-left:5px solid #7c3aed;box-shadow:0 8px 24px -14px rgba(30,27,58,.25);break-inside:avoid}
.card.turning_point{border-left-color:#0f766e}.card.blind_spot{border-left-color:#d97706}
.card h3{margin:.1rem 0 .3rem}.meta{color:#5b5878;font-size:.9rem}
.gaps li{background:#fef3c7;border-radius:10px;padding:.5rem .8rem;margin:.4rem 0;list-style:none}.gaps{padding:0}
${CHART_CSS}
@media print{body{background:#fff}header{-webkit-print-color-adjust:exact;print-color-adjust:exact}h2{break-after:avoid}}`;

/**
 * Printable HTML report (use the browser's Print → Save as PDF).
 * @param {ReturnType<typeof reportContent>} c
 * @param {string} title
 * @param {Array<string|{title: string, subtitle: string, takeaway: string, svg: string}>} charts
 */
export function reportHtml(c, title, charts = []) {
  const e = escapeHtml;
  const stat = (label, value) => `<div class="stat"><b>${e(value)}</b><span>${e(label)}</span></div>`;
  const figure = (raw) => {
    const ch = asChart(raw);
    return `<figure>${ch.title ? `<figcaption>${e(ch.title)}</figcaption>` : ''}${ch.subtitle ? `<p class="sub">${e(ch.subtitle)}</p>` : ''}${ch.svg}${ch.takeaway ? `<p class="takeaway">Key takeaway: ${e(ch.takeaway)}</p>` : ''}</figure>`;
  };
  const sections = c.byKind.filter((g) => g.items.length).map((g) => `<h2>${e(g.label)}</h2>${g.items.map((i) => `
    <div class="card ${e(g.kind)}"><h3>${e(i.title)}</h3><p class="meta">${e(i.period)} · ${e(i.confidence)} confidence · backed by ${e(i.evidence?.length ?? 0)} record(s)</p><p>${e(i.detail)}</p></div>`).join('')}`).join('');
  const plan = c.plan ? `<h2>Plan for next year</h2><p><strong>${e(c.plan.headline)}</strong></p><p class="meta">${e(c.plan.capacityNote)}</p>
    ${c.plan.quarters.map((q) => `<div class="card"><h3>${e(q.quarter)}: ${e(q.focus)}</h3><ul>${q.commitments.map((x) => `<li><strong>${e(x.action)}</strong> — ${e(x.why)} <span class="meta">(Measure: ${e(x.measure)})</span></li>`).join('')}</ul></div>`).join('')}` : '';
  const story = c.story ? `<h2>${e(c.story.title)}</h2><p class="meta">${e(c.story.subtitle)}</p>${c.story.sections.map((s) => `<h3>${e(s.heading)}</h3><p>${e(s.body)}</p>`).join('')}<p><em>${e(c.story.closing)}</em></p>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)}</title><style>${REPORT_CSS}</style></head><body>
<header><div class="inner"><span class="brand">Rearview · Year in review</span><h1>${e(title)}</h1><p class="meta">Generated ${e(new Date().toISOString().slice(0, 10))} with Gemini. Every insight is backed by cited records in the app.</p></div></header>
<main class="wrap">
<h2>Executive summary</h2><p class="summary">${e(c.summary)}</p>
<div class="stats">${stat('entries analysed', c.stats.entries)}${stat('sources', c.stats.sources)}${stat('months covered', c.stats.months)}${c.stats.lowest ? stat(`most draining month · ${c.stats.lowest.energy ?? ''}/5`, fmtMonth(c.stats.lowest.month)) : ''}${c.stats.highest ? stat(`most energising month · ${c.stats.highest.energy ?? ''}/5`, fmtMonth(c.stats.highest.month)) : ''}</div>
${charts.length ? `<h2>The year in charts</h2>${charts.map(figure).join('')}` : ''}
${sections}${plan}${story}
${c.gaps.length ? `<h2>Limits of this analysis</h2><ul class="gaps">${c.gaps.map((g) => `<li>${e(g)}</li>`).join('')}</ul>` : ''}
</main></body></html>`;
}

const DECK_CSS = `*{box-sizing:border-box}body{margin:0;font-family:system-ui,Segoe UI,Roboto,sans-serif;background:#0f0c1d;color:#f1efff}
.slide{display:none;min-height:100vh;padding:6vh 8vw 10vh;flex-direction:column;justify-content:center;background:radial-gradient(900px 500px at 90% -10%,rgba(124,58,237,.35),transparent 70%),#0f0c1d}
.slide.active{display:flex}.slide.hero{background:linear-gradient(120deg,#4f46e5,#7c3aed 48%,#be185d)}
.kicker{font-weight:800;letter-spacing:.1em;text-transform:uppercase;font-size:.85rem;color:#c4b5fd;margin:0 0 .6rem}
.hero .kicker{color:rgba(255,255,255,.85)}
h1{font-size:clamp(2.2rem,5.5vw,4rem);margin:0 0 1rem;line-height:1.1}h2{font-size:clamp(1.5rem,3.4vw,2.5rem);margin:0 0 .8rem;line-height:1.2}
.insight{font-size:clamp(1rem,2vw,1.35rem);opacity:.92;margin:0 0 1.2rem;max-width:62ch}ul{font-size:clamp(1rem,2vw,1.3rem);line-height:1.6}li{margin:.4rem 0}
.meta{color:#b4afd6}.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:1rem;margin-top:1rem}
.stats div{background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.15);border-radius:16px;padding:1rem 1.2rem}
.stats b{display:block;font-size:2.4rem;color:#fbbf24}
.rec{border-left:5px solid #f472b6;padding:.6rem 1rem;margin-top:1.5rem;font-size:1.15rem;background:rgba(255,255,255,.06);border-radius:0 12px 12px 0}
.chart-card{background:#fff;color:#1e1b3a;border-radius:18px;padding:1rem 1.4rem 1.2rem;max-width:1100px}
.chart-card .title{font-weight:800;margin:0}.chart-card .sub{color:#5b5878;margin:.1rem 0 .5rem;font-size:.95rem}
.chart-card .chart-svg{max-height:52vh}
.pill{display:inline-block;padding:.2rem .7rem;border-radius:999px;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.25);font-size:.85rem;margin-right:.4rem}
nav{position:fixed;bottom:1rem;right:1.5rem;display:flex;gap:.5rem;align-items:center;color:#b4afd6}
button{background:rgba(255,255,255,.1);color:#fff;border:1px solid rgba(255,255,255,.3);border-radius:999px;padding:.45rem .9rem;font:inherit;cursor:pointer}
button:focus-visible{outline:3px solid #fbbf24}
${CHART_CSS}
@media print{.slide{display:flex;page-break-after:always;min-height:auto;height:100vh;-webkit-print-color-adjust:exact;print-color-adjust:exact}nav{display:none}}`;

const DECK_JS = `const s=[...document.querySelectorAll('.slide')];let i=0;const c=document.getElementById('count');
function go(n){s[i].classList.remove('active');i=Math.max(0,Math.min(s.length-1,n));s[i].classList.add('active');c.textContent=(i+1)+' / '+s.length;}
document.getElementById('prev').onclick=()=>go(i-1);document.getElementById('next').onclick=()=>go(i+1);
document.addEventListener('keydown',e=>{if(['ArrowRight','PageDown',' '].includes(e.key)){e.preventDefault();go(i+1)}if(['ArrowLeft','PageUp'].includes(e.key))go(i-1);if(e.key==='Home')go(0);if(e.key==='End')go(s.length-1)});go(0);`;

/**
 * HTML slide deck: each slide has a headline, supporting insight and a recommendation.
 * Arrow keys navigate; Print → Save as PDF gives one slide per page.
 */
export function deckHtml(c, title, charts = []) {
  const e = escapeHtml;
  const slides = [];
  const slide = (body, cls = '') => slides.push(`<section class="slide${cls ? ` ${cls}` : ''}" aria-roledescription="slide">${body}</section>`);

  slide(`<p class="kicker">Rearview · Year in review</p><h1>${e(title)}</h1><p class="insight">${e(c.summary)}</p><p class="meta">Evidence-backed review generated with Gemini</p>`, 'hero');
  slide(`<p class="kicker">At a glance</p><h2>The year in numbers</h2><div class="stats"><div><b>${e(c.stats.entries)}</b>entries analysed</div><div><b>${e(c.stats.sources)}</b>sources</div><div><b>${e(c.stats.months)}</b>months covered</div></div>
    ${c.stats.lowest && c.stats.highest ? `<p class="rec">Most draining: <strong>${e(fmtMonth(c.stats.lowest.month))}</strong> (${e(c.stats.lowest.label)}). Most energising: <strong>${e(fmtMonth(c.stats.highest.month))}</strong> (${e(c.stats.highest.label)}).</p>` : ''}`);
  // One chart per slide; the headline is the takeaway, so the point is clear before reading the chart.
  charts.map(asChart).forEach((ch) => slide(`<p class="kicker">The year in data</p><h2>${e(ch.takeaway || ch.title)}</h2>
    <div class="chart-card"><p class="title">${e(ch.title)}</p>${ch.subtitle ? `<p class="sub">${e(ch.subtitle)}</p>` : ''}${ch.svg}</div>`));
  for (const group of c.byKind) {
    for (const i of group.items.slice(0, 3)) {
      slide(`<p class="kicker">${e(group.label.replace(/s$/, ''))}</p><h2>${e(i.title)}</h2><p class="insight">${e(i.detail)}</p><p><span class="pill">${e(i.period)}</span><span class="pill">${e(i.confidence)} confidence</span><span class="pill">backed by ${e(i.evidence?.length ?? 0)} record(s)</span></p>`);
    }
  }
  if (c.plan) {
    slide(`<p class="kicker">Next year</p><h2>${e(c.plan.headline)}</h2><p class="insight">${e(c.plan.capacityNote)}</p><ul>${c.plan.quarters.map((q) => `<li><strong>${e(q.quarter)}</strong>: ${e(q.focus)}</li>`).join('')}</ul>`);
    if (c.plan.stopDoing.length) slide(`<p class="kicker">Next year</p><h2>Stop doing</h2><ul>${c.plan.stopDoing.map((x) => `<li><strong>${e(x.action)}</strong> — ${e(x.why)}</li>`).join('')}</ul>`);
  }
  slide(`<p class="kicker">Honest limits</p><h2>What the data can't tell us</h2><ul>${(c.gaps.length ? c.gaps : ['No major gaps reported.']).map((g) => `<li>${e(g)}</li>`).join('')}</ul>`);

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)}</title><style>${DECK_CSS}</style></head><body>
<main>${slides.join('\n')}</main>
<nav aria-label="Slide navigation"><button id="prev" aria-label="Previous slide">◀</button><span id="count" aria-live="polite"></span><button id="next" aria-label="Next slide">▶</button></nav>
<script>${DECK_JS}</script></body></html>`;
}
