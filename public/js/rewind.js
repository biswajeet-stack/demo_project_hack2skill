/**
 * Rearview "Rewind": story-style recap slides built from the analysis.
 *
 * Each slide is a self-contained 1080×1920 SVG string (portrait, story size).
 * The same markup is shown in the in-app player and exported as a PNG, so
 * what people share is exactly what they saw. Styling uses SVG presentation
 * attributes only (no inline CSS), so it works under the strict CSP.
 *
 * Privacy: only shareable content is used. Insights that are private,
 * withdrawn or cite a private record are skipped, money amounts are never
 * shown, and the user's redaction terms are applied to every line of text.
 *
 * Pure functions, no DOM access: imported unchanged by the Node test-suite.
 */

export const W = 1080;
export const H = 1920;
const FONT = "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif";

const THEMES = Object.freeze({
  violet: ['#4f46e5', '#7c3aed', '#be185d'],
  teal: ['#0f766e', '#0e7490', '#4338ca'],
  sunset: ['#b45309', '#be185d', '#7c3aed'],
  night: ['#1e1b4b', '#4c1d95', '#0f766e'],
  rose: ['#9d174d', '#7c3aed', '#1d4ed8'],
  lime: ['#15803d', '#0f766e', '#1e3a8a'],
});

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Escape text for SVG/XML. */
export function escapeXml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
}

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Replace user-listed private words with "[private]" (case-insensitive). */
export function redactText(text, terms = []) {
  return terms
    .map((t) => String(t).trim())
    .filter((t) => t.length >= 2)
    .sort((a, b) => b.length - a.length)
    .reduce((acc, term) => acc.replace(new RegExp(escapeRegExp(term), 'gi'), '[private]'), String(text ?? ''));
}

/** Remove "[E12]"-style citation markers from text shown on slides. */
const stripCitations = (text) => String(text ?? '').replace(/\s?\[E\d+(?:,\s*E\d+)*\]/g, '');

/**
 * Greedy word-wrap into at most `maxLines` lines of ~`maxChars` characters,
 * adding an ellipsis when text is cut.
 */
export function wrapText(text, maxChars, maxLines) {
  const words = String(text ?? '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (next.length <= maxChars) { line = next; continue; }
    if (line) lines.push(line);
    line = word.length > maxChars ? `${word.slice(0, maxChars - 1)}…` : word;
    if (lines.length === maxLines) break;
  }
  if (line && lines.length < maxLines) lines.push(line);
  const used = lines.join(' ').length;
  if (lines.length === maxLines && used < words.join(' ').length) {
    lines[maxLines - 1] = `${lines[maxLines - 1].replace(/[.,;:!?…]*$/, '').slice(0, maxChars - 1)}…`;
  }
  return lines;
}

const monthName = (ym) => MONTH_NAMES[Number(String(ym).slice(5, 7)) - 1] ?? String(ym);

/* ---------- SVG building blocks ---------- */

function frame(theme, id, label, body) {
  const [a, b, c] = THEMES[theme] ?? THEMES.violet;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-labelledby="t-${id}">`
    + `<title id="t-${id}">${escapeXml(label)}</title>`
    + `<defs><linearGradient id="g-${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset=".55" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></linearGradient>`
    + `<radialGradient id="r-${id}" cx=".8" cy=".15" r=".6"><stop offset="0" stop-color="#ffffff" stop-opacity=".35"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient></defs>`
    + `<rect width="${W}" height="${H}" fill="url(#g-${id})"/>`
    + `<rect width="${W}" height="${H}" fill="url(#r-${id})"/>`
    + `<circle class="rw-float" cx="980" cy="1640" r="320" fill="#ffffff" fill-opacity=".07"/>`
    + `<circle class="rw-float rw-d2" cx="90" cy="380" r="190" fill="#ffffff" fill-opacity=".06"/>`
    + `<g class="rw-float rw-d3"><rect x="700" y="230" width="260" height="260" rx="60" transform="rotate(18 830 360)" fill="#ffffff" fill-opacity=".06"/></g>`
    + body
    + `<g fill="#ffffff" fill-opacity=".85" font-family="${FONT}" font-size="34" font-weight="700">`
    + `<circle cx="104" cy="1826" r="26" fill="none" stroke="#ffffff" stroke-opacity=".85" stroke-width="5"/><path d="M104 1810v16l11 8" fill="none" stroke="#ffffff" stroke-opacity=".85" stroke-width="5" stroke-linecap="round"/>`
    + `<text x="146" y="1838">Rearview Rewind</text></g>`
    + '</svg>';
}

function textBlock(lines, { x = 90, y, size, weight = 700, fill = '#ffffff', opacity = 1, gap = 1.18, cls = 'rw-a', anchor = 'start' }) {
  const tspans = lines.map((line, i) => `<tspan x="${x}" dy="${i === 0 ? 0 : Math.round(size * gap)}">${escapeXml(line)}</tspan>`).join('');
  return `<text class="${cls}" x="${x}" y="${y}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${fill}" fill-opacity="${opacity}" text-anchor="${anchor}">${tspans}</text>`;
}

const eyebrow = (text, y = 300) => textBlock([text.toUpperCase()], { y, size: 38, weight: 800, opacity: 0.8, cls: 'rw-a' });

function pill(text, x, y, cls = 'rw-a rw-d3') {
  const w = Math.round(text.length * 21 + 64);
  return `<g class="${cls}"><rect x="${x}" y="${y}" width="${w}" height="68" rx="34" fill="#ffffff" fill-opacity=".18" stroke="#ffffff" stroke-opacity=".45" stroke-width="2"/>`
    + `<text x="${x + 32}" y="${y + 45}" font-family="${FONT}" font-size="34" font-weight="700" fill="#ffffff">${escapeXml(text)}</text></g>`;
}

function energyDots(energy, y) {
  return Array.from({ length: 5 }, (_, i) => `<circle class="rw-a rw-d${Math.min(i + 2, 5)}" cx="${120 + i * 92}" cy="${y}" r="30" fill="#ffffff" fill-opacity="${i < energy ? 1 : 0.22}"/>`).join('');
}

/* ---------- slide builders ---------- */

function insightSlide(id, theme, kicker, insight, terms) {
  const clean = (t) => redactText(stripCitations(t), terms);
  const title = wrapText(clean(insight.title), 22, 4);
  const detail = wrapText(clean(insight.detail), 34, 7);
  const titleY = 520;
  const detailY = titleY + title.length * 102 + 90;
  const n = insight.evidence?.length ?? 0;
  const conf = `${insight.confidence ?? 'low'} confidence`;
  return {
    id,
    label: `${kicker}: ${clean(insight.title)}`,
    svg: frame(theme, id, `${kicker}: ${clean(insight.title)}`,
      eyebrow(kicker)
      + textBlock(title, { y: titleY, size: 86, weight: 800, cls: 'rw-a rw-d1' })
      + textBlock(detail, { y: detailY, size: 46, weight: 500, opacity: 0.92, gap: 1.35, cls: 'rw-a rw-d2' })
      + pill(conf, 90, 1560)
      + pill(`backed by ${n} record${n === 1 ? '' : 's'}`, 90 + conf.length * 21 + 90, 1560, 'rw-a rw-d4')),
  };
}

/**
 * Build the Rewind slides.
 * @param {{analysis: any, plan?: any, records?: any[], privateTerms?: string[]}} input
 * @returns {{id: string, label: string, svg: string}[]}
 */
export function buildRewindSlides({ analysis, plan = null, records = [], privateTerms = [] }) {
  if (!analysis) return [];
  const terms = privateTerms ?? [];
  const clean = (t) => redactText(stripCitations(t), terms);
  const privateIds = new Set(records.filter((r) => r.private).map((r) => r.id));
  const shareable = (analysis.insights ?? []).filter((i) => !i.private && !i.withdrawn
    && !(i.evidence ?? []).some((e) => privateIds.has(e)));
  const months = [...(analysis.months ?? [])].filter((m) => /^\d{4}-\d{2}$/.test(m.month)).sort((a, b) => a.month.localeCompare(b.month));
  const coverage = analysis.coverage ?? {};
  const monthly = coverage.monthly ?? [];
  const year = (months[0]?.month ?? monthly[0]?.month ?? String(new Date().getFullYear())).slice(0, 4);
  const shareableRecords = records.filter((r) => !r.private).length || coverage.totalRecords || 0;
  const sourceCount = new Set(records.filter((r) => !r.private).map((r) => r.source)).size || (coverage.sources ?? []).length;
  const slides = [];

  // 1. Intro
  slides.push({
    id: 'intro',
    label: `Your ${year} Rewind`,
    svg: frame('violet', 'intro', `Your ${year} Rewind`,
      textBlock(['Your'], { y: 640, size: 120, weight: 800, cls: 'rw-a' })
      + textBlock([year], { y: 900, size: 300, weight: 900, cls: 'rw-a rw-d1' })
      + textBlock(['Rewind'], { y: 1060, size: 120, weight: 800, cls: 'rw-a rw-d2' })
      + textBlock(wrapText(`Built from ${shareableRecords} records across ${sourceCount} source${sourceCount === 1 ? '' : 's'}. Every claim is backed by evidence.`, 36, 3), { y: 1260, size: 44, weight: 500, opacity: 0.9, gap: 1.35, cls: 'rw-a rw-d3' })),
  });

  // 2. By the numbers (no money: shareable)
  const busiest = [...monthly].sort((a, b) => (b.records ?? 0) - (a.records ?? 0))[0];
  const hours = Math.round(monthly.reduce((sum, m) => sum + (m.scheduledHours ?? 0), 0));
  const stats = [
    [String(shareableRecords), 'moments recorded'],
    [String(monthly.filter((m) => m.records > 0).length || months.length), 'months with data'],
    ...(hours > 0 ? [[hours.toLocaleString('en'), 'hours on the calendar']] : []),
    ...(busiest?.records ? [[monthName(busiest.month), 'your busiest month']] : []),
  ].slice(0, 4);
  slides.push({
    id: 'numbers',
    label: `${year} by the numbers`,
    svg: frame('teal', 'numbers', `${year} by the numbers`,
      eyebrow(`${year} by the numbers`)
      + stats.map(([value, label], i) => textBlock([value], { y: 560 + i * 300, size: value.length > 7 ? 120 : 150, weight: 900, cls: `rw-a rw-d${i + 1}` })
        + textBlock([label], { y: 640 + i * 300, size: 44, weight: 600, opacity: 0.85, cls: `rw-a rw-d${i + 1}` })).join('')),
  });

  // 3 & 4. Brightest and toughest month
  if (months.length >= 2) {
    const byEnergy = [...months].sort((a, b) => b.energy - a.energy || a.month.localeCompare(b.month));
    const best = byEnergy[0];
    const worst = byEnergy.at(-1);
    for (const [id, theme, kicker, m] of [['best', 'lime', 'Your brightest month', best], ['toughest', 'sunset', 'Your toughest month', worst]]) {
      slides.push({
        id,
        label: `${kicker}: ${monthName(m.month)}`,
        svg: frame(theme, id, `${kicker}: ${monthName(m.month)}`,
          eyebrow(kicker)
          + textBlock(wrapText(monthName(m.month), 10, 1), { y: 640, size: 170, weight: 900, cls: 'rw-a rw-d1' })
          + energyDots(m.energy, 790)
          + textBlock([`Energy ${m.energy} of 5`], { y: 900, size: 44, weight: 600, opacity: 0.85, cls: 'rw-a rw-d3' })
          + textBlock(wrapText(`“${clean(m.label)}”`, 26, 4), { y: 1120, size: 72, weight: 700, gap: 1.2, cls: 'rw-a rw-d4' })),
      });
    }
  }

  // 5. Energy across the year
  if (months.length >= 3) {
    const x0 = 120;
    const x1 = 960;
    const yTop = 700;
    const yBottom = 1300;
    const step = (x1 - x0) / (months.length - 1);
    const pts = months.map((m, i) => [Math.round(x0 + i * step), Math.round(yBottom - ((m.energy - 1) / 4) * (yBottom - yTop))]);
    const path = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' ');
    const area = `${path} L${x1} ${yBottom + 60} L${x0} ${yBottom + 60} Z`;
    slides.push({
      id: 'arc',
      label: 'Your year in energy',
      svg: frame('night', 'arc', 'Your year in energy',
        eyebrow('Your year in energy')
        + textBlock(['The shape of your year'], { y: 470, size: 80, weight: 800, cls: 'rw-a rw-d1' })
        + `<path class="rw-a rw-d2" d="${area}" fill="#ffffff" fill-opacity=".12"/>`
        + `<path class="rw-draw" d="${path}" fill="none" stroke="#ffffff" stroke-width="12" stroke-linecap="round" stroke-linejoin="round" pathLength="1" stroke-dasharray="1" stroke-dashoffset="0"/>`
        + pts.map(([x, y], i) => `<circle class="rw-a rw-d3" cx="${x}" cy="${y}" r="20" fill="${['#f87171', '#fb923c', '#e2e8f0', '#4ade80', '#34d399'][months[i].energy - 1] ?? '#ffffff'}" stroke="#ffffff" stroke-width="6"/>`).join('')
        + months.map((m, i) => (months.length <= 12 ? `<text class="rw-a rw-d4" x="${pts[i][0]}" y="${yBottom + 130}" font-family="${FONT}" font-size="30" font-weight="700" fill="#ffffff" fill-opacity=".8" text-anchor="middle">${escapeXml(monthName(m.month).slice(0, 1))}</text>` : '')).join('')
        + textBlock(wrapText('Low points in red, high points in green. Every score links to the records behind it in the app.', 38, 3), { y: 1600, size: 40, weight: 500, opacity: 0.85, gap: 1.35, cls: 'rw-a rw-d5' })),
    });
  }

  // 6–8. One slide per insight kind
  const pick = (kind) => shareable.find((i) => i.kind === kind && i.confidence !== 'low') ?? shareable.find((i) => i.kind === kind);
  const pattern = pick('pattern');
  const turning = pick('turning_point');
  const blind = pick('blind_spot');
  if (pattern) slides.push(insightSlide('pattern', 'violet', 'A pattern that kept showing up', pattern, terms));
  if (turning) slides.push(insightSlide('turning', 'teal', 'The turning point', turning, terms));
  if (blind) slides.push(insightSlide('blind', 'rose', 'What you might have missed', blind, terms));

  // 9. Honesty: where the evidence was thin
  const gap = (analysis.gaps ?? [])[0];
  if (gap) {
    slides.push({
      id: 'honest',
      label: 'Where the evidence was thin',
      svg: frame('night', 'honest', 'Where the evidence was thin',
        eyebrow('Honest note')
        + textBlock(wrapText('Where the evidence was thin', 20, 3), { y: 560, size: 92, weight: 800, cls: 'rw-a rw-d1' })
        + textBlock(wrapText(clean(gap), 34, 6), { y: 960, size: 50, weight: 500, opacity: 0.92, gap: 1.35, cls: 'rw-a rw-d2' })
        + textBlock(wrapText('Rearview says so plainly instead of guessing.', 36, 2), { y: 1500, size: 40, weight: 600, opacity: 0.75, gap: 1.3, cls: 'rw-a rw-d3' })),
    });
  }

  // 10. Next year
  const next = plan?.headline
    ? { title: clean(plan.headline), body: clean(plan.quarters?.[0] ? `First up (${plan.quarters[0].quarter}): ${plan.quarters[0].focus}` : plan.capacityNote) }
    : { title: 'Your plan is one click away', body: 'Build a realistic plan for next year in step 4. It is sized to what this year showed you can carry.' };
  slides.push({
    id: 'next',
    label: `Next: ${next.title}`,
    svg: frame('sunset', 'next', `Next: ${next.title}`,
      eyebrow(`Next year: ${Number(year) + 1}`)
      + textBlock(wrapText(next.title, 22, 4), { y: 560, size: 86, weight: 800, cls: 'rw-a rw-d1' })
      + textBlock(wrapText(next.body, 34, 6), { y: 1080, size: 48, weight: 500, opacity: 0.92, gap: 1.35, cls: 'rw-a rw-d2' })),
  });

  // 11. Outro
  slides.push({
    id: 'outro',
    label: `That was your ${year}`,
    svg: frame('violet', 'outro', `That was your ${year}`,
      textBlock(['That was'], { y: 700, size: 110, weight: 800, cls: 'rw-a' })
      + textBlock([`your ${year}.`], { y: 840, size: 110, weight: 800, cls: 'rw-a rw-d1' })
      + textBlock(['Look back honestly.'], { y: 1100, size: 64, weight: 700, opacity: 0.92, cls: 'rw-a rw-d2' })
      + textBlock(['Plan forward clearly.'], { y: 1190, size: 64, weight: 700, opacity: 0.92, cls: 'rw-a rw-d3' })),
  });

  return slides;
}
