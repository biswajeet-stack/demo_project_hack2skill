/**
 * Dependency-free, accessible SVG charts. Each chart is a <figure> with a
 * readable summary subtitle, direct value labels, aria-label summary, and an
 * expandable data table for screen-reader and keyboard users.
 * Text is set via textContent, so labels cannot inject markup.
 */
import { el } from './dom.js';

const NS = 'http://www.w3.org/2000/svg';
const W = 720;
const H = 300;
const PAD = { top: 34, right: 28, bottom: 46, left: 58 };

function s(tag, attrs = {}, text) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = String(text);
  return node;
}

function niceMax(max) {
  if (max <= 0) return 1;
  const mag = 10 ** Math.floor(Math.log10(max));
  return Math.ceil(max / mag) * mag;
}

function fmtNum(v) {
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (v >= 1000) return `${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}k`;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

function dataTable(caption, data, unit) {
  return el('details', { class: 'chart-data' },
    el('summary', {}, 'Show data table'),
    el('table', {},
      el('caption', { class: 'visually-hidden' }, caption),
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Label'), el('th', { scope: 'col' }, unit))),
      el('tbody', {}, data.map((d) => el('tr', {}, el('th', { scope: 'row' }, d.label), el('td', {}, d.value))))));
}

function frame(title, summary) {
  return s('svg', {
    viewBox: `0 0 ${W} ${H}`,
    role: 'img',
    'aria-label': `${title}. ${summary}`,
    class: 'chart-svg',
  });
}

function axes(svg, maxValue, labels, xFor, minValue = 0) {
  const plotH = H - PAD.top - PAD.bottom;
  for (let i = 0; i <= 4; i += 1) {
    const v = minValue + ((maxValue - minValue) / 4) * i;
    const y = PAD.top + plotH - ((v - minValue) / (maxValue - minValue)) * plotH;
    svg.append(s('line', { x1: PAD.left, x2: W - PAD.right, y1: y, y2: y, class: 'grid' }));
    svg.append(s('text', { x: PAD.left - 10, y: y + 5, 'text-anchor': 'end', class: 'tick' }, fmtNum(v)));
  }
  const every = Math.ceil(labels.length / 12);
  labels.forEach((label, i) => {
    if (i % every === 0) {
      svg.append(s('text', { x: xFor(i), y: H - 14, 'text-anchor': 'middle', class: 'tick tick-x' }, label));
    }
  });
}

/**
 * @param {{title: string, subtitle?: string, data: {label: string, value: number}[], unit: string, variant?: string, fixedMax?: number, wide?: boolean}} opts
 */
export function barChart({ title, subtitle, data, unit, variant = 'a', fixedMax, wide = false, takeaway = '' }) {
  const max = fixedMax ?? niceMax(Math.max(0, ...data.map((d) => d.value)));
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const slot = plotW / Math.max(data.length, 1);
  const barW = Math.min(64, slot * 0.62);
  const peak = data.reduce((a, b) => (b.value > a.value ? b : a), data[0] ?? { label: '-', value: 0 });
  const summary = subtitle || `Highest: ${peak.label} at ${peak.value} ${unit}.`;
  const svg = frame(title, summary);
  const xFor = (i) => PAD.left + slot * i + slot / 2;

  axes(svg, max, data.map((d) => d.label), xFor);
  data.forEach((d, i) => {
    const h = (d.value / max) * plotH;
    const x = xFor(i) - barW / 2;
    const y = PAD.top + plotH - h;
    const bar = s('rect', { x, y, width: barW, height: Math.max(h, 2), rx: 6, class: `bar bar-${variant}` });
    bar.append(s('title', {}, `${d.label}: ${d.value} ${unit}`));
    svg.append(bar);
    if (data.length <= 14) {
      svg.append(s('text', { x: xFor(i), y: Math.max(PAD.top - 8, y - 8), 'text-anchor': 'middle', class: 'val-label' }, fmtNum(d.value)));
    }
  });

  return el('figure', { class: wide ? 'chart chart-wide' : 'chart' },
    el('figcaption', {}, title),
    el('p', { class: 'chart-sub' }, summary),
    svg,
    takeaway ? el('p', { class: 'chart-takeaway' }, el('strong', {}, 'Key takeaway: '), takeaway) : null,
    dataTable(title, data, unit));
}

/**
 * @param {{title: string, subtitle?: string, data: {label: string, value: number}[], unit: string, min?: number, max?: number, wide?: boolean}} opts
 */
export function lineChart({ title, subtitle, data, unit, min = 0, max, wide = false, takeaway = '' }) {
  const top = max ?? niceMax(Math.max(...data.map((d) => d.value)));
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const step = plotW / Math.max(data.length - 1, 1);
  const xFor = (i) => PAD.left + (data.length === 1 ? plotW / 2 : step * i);
  const yFor = (v) => PAD.top + plotH - ((v - min) / (top - min)) * plotH;
  const low = data.reduce((a, b) => (b.value < a.value ? b : a), data[0] ?? { label: '-', value: 0 });
  const high = data.reduce((a, b) => (b.value > a.value ? b : a), data[0] ?? { label: '-', value: 0 });
  const summary = subtitle || `Low: ${low.label} (${low.value}/5) · Peak: ${high.label} (${high.value}/5).`;
  const svg = frame(title, summary);

  axes(svg, top, data.map((d) => d.label), xFor, min);

  if (data.length > 1) {
    const baseY = PAD.top + plotH;
    const pts = data.map((d, i) => `${xFor(i)},${yFor(d.value)}`).join(' ');
    svg.append(s('polygon', {
      points: `${xFor(0)},${baseY} ${pts} ${xFor(data.length - 1)},${baseY}`,
      class: 'area',
    }));
    svg.append(s('polyline', { points: pts, class: 'line' }));
  }

  data.forEach((d, i) => {
    const cx = xFor(i);
    const cy = yFor(d.value);
    const dot = s('circle', { cx, cy, r: 7, class: `dot dot-${d.value}` });
    dot.append(s('title', {}, `${d.label}: ${d.value} ${unit}`));
    svg.append(dot);
    if (data.length <= 14) {
      svg.append(s('text', { x: cx, y: Math.max(16, cy - 14), 'text-anchor': 'middle', class: 'val-label' }, `${d.value}`));
    }
  });

  return el('figure', { class: wide ? 'chart chart-wide' : 'chart' },
    el('figcaption', {}, title),
    el('p', { class: 'chart-sub' }, summary),
    svg,
    takeaway ? el('p', { class: 'chart-takeaway' }, el('strong', {}, 'Key takeaway: '), takeaway) : null,
    dataTable(title, data, unit));
}

/**
 * Build the year dashboard from analysis results.
 * @param {{months: any[], coverage: {monthly: any[]}}} analysis
 * @param {(m: string) => string} fmt Month formatter.
 */
/** Join labels naturally: "Mar", "Mar and Apr", "Mar, Apr and Sep". */
function listLabels(labels) {
  if (labels.length <= 1) return labels[0] ?? '';
  return `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}`;
}

/** Plain-English takeaways, computed in code (never by the model). */
export function energyTakeaway(data) {
  if (!data.length) return '';
  const lo = Math.min(...data.map((d) => d.value));
  const hi = Math.max(...data.map((d) => d.value));
  const lows = data.filter((d) => d.value === lo).map((d) => d.label);
  const highs = data.filter((d) => d.value === hi).map((d) => d.label);
  return `Lowest point: ${listLabels(lows)} (${lo}/5). Highest: ${listLabels(highs)} (${hi}/5).`;
}

export function totalTakeaway(data, { unit, noun }) {
  const total = data.reduce((sum, d) => sum + d.value, 0);
  if (!total) return '';
  const peak = data.reduce((a, b) => (b.value > a.value ? b : a));
  const empty = data.filter((d) => d.value === 0).length;
  const share = Math.round((peak.value / total) * 100);
  return `${fmtNum(total)} ${unit} in total. Biggest: ${peak.label} (${fmtNum(peak.value)}, ${share}% of the year)${empty ? `. ${empty} month${empty === 1 ? '' : 's'} had no tracked ${noun}` : ''}.`;
}

export function buildDashboard(analysis, fmt) {
  const short = (m) => fmt(m).split(' ')[0];
  const monthly = analysis.coverage.monthly ?? [];
  const typeTotals = {};
  for (const m of monthly) for (const [t, n] of Object.entries(m.byType)) typeTotals[t] = (typeTotals[t] ?? 0) + n;

  const charts = [];
  if (analysis.months.length) {
    charts.push(lineChart({
      title: 'Energy by month',
      subtitle: '1 = draining · 5 = energising, scored from your notes and workload',
      unit: 'out of 5',
      min: 1,
      max: 5,
      wide: true,
      data: analysis.months.map((m) => ({ label: short(m.month), value: m.energy })),
      takeaway: energyTakeaway(analysis.months.map((m) => ({ label: short(m.month), value: m.energy }))),
    }));
  }
  if (monthly.some((m) => m.spend > 0)) {
    charts.push(barChart({
      title: 'Spending by month',
      subtitle: 'Total of the amounts in your expense files',
      unit: 'spent',
      variant: 'b',
      data: monthly.map((m) => ({ label: short(m.month), value: Math.round(m.spend) })),
      takeaway: totalTakeaway(monthly.map((m) => ({ label: short(m.month), value: Math.round(m.spend) })), { unit: 'spent', noun: 'spend' }),
    }));
  }
  if (monthly.some((m) => m.scheduledHours > 0)) {
    charts.push(barChart({
      title: 'Calendar time by month',
      subtitle: 'Hours of meetings and scheduled blocks in your calendar files',
      unit: 'hours',
      variant: 'c',
      data: monthly.map((m) => ({ label: short(m.month), value: Math.round(m.scheduledHours) })),
      takeaway: totalTakeaway(monthly.map((m) => ({ label: short(m.month), value: Math.round(m.scheduledHours) })), { unit: 'hours', noun: 'time' }),
    }));
  }
  charts.push(barChart({
    title: 'Where your evidence comes from',
    subtitle: 'Entries per type of file you uploaded',
    unit: 'entries',
    variant: 'a',
    wide: charts.length % 2 === 1,
    data: Object.entries(typeTotals).map(([label, value]) => ({ label, value })),
    takeaway: (() => {
      const entries = Object.entries(typeTotals).sort((x, y) => y[1] - x[1]);
      const total = entries.reduce((sum, [, n]) => sum + n, 0);
      return entries.length ? `Most evidence comes from ${entries[0][0]} records (${entries[0][1]} of ${total}).` : '';
    })(),
  }));
  return charts;
}
