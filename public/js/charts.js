/**
 * Dependency-free, accessible SVG charts. Each chart is a <figure> with an
 * aria-label summary and a data table for screen-reader and keyboard users.
 * Text is set via textContent, so labels cannot inject markup.
 */
import { el } from './dom.js';

const NS = 'http://www.w3.org/2000/svg';
const W = 520;
const H = 220;
const PAD = { top: 16, right: 12, bottom: 34, left: 44 };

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

function dataTable(caption, data, unit) {
  return el('details', { class: 'chart-data' },
    el('summary', {}, 'Show data table'),
    el('table', {},
      el('caption', { class: 'visually-hidden' }, caption),
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Label'), el('th', { scope: 'col' }, unit))),
      el('tbody', {}, data.map((d) => el('tr', {}, el('th', { scope: 'row' }, d.label), el('td', {}, d.value))))));
}

function frame(title, summary) {
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${title}. ${summary}`, class: 'chart-svg' });
  return svg;
}

function axes(svg, maxValue, labels, xFor, minValue = 0) {
  const plotH = H - PAD.top - PAD.bottom;
  for (let i = 0; i <= 4; i += 1) {
    const v = minValue + ((maxValue - minValue) / 4) * i;
    const y = PAD.top + plotH - ((v - minValue) / (maxValue - minValue)) * plotH;
    svg.append(s('line', { x1: PAD.left, x2: W - PAD.right, y1: y, y2: y, class: 'grid' }));
    svg.append(s('text', { x: PAD.left - 6, y: y + 4, 'text-anchor': 'end', class: 'tick' }, Number.isInteger(v) ? v : v.toFixed(1)));
  }
  const every = Math.ceil(labels.length / 12);
  labels.forEach((label, i) => {
    if (i % every === 0) svg.append(s('text', { x: xFor(i), y: H - 12, 'text-anchor': 'middle', class: 'tick' }, label));
  });
}

/**
 * @param {{title: string, data: {label: string, value: number}[], unit: string, variant?: string, fixedMax?: number}} opts
 */
export function barChart({ title, data, unit, variant = 'a', fixedMax }) {
  const max = fixedMax ?? niceMax(Math.max(0, ...data.map((d) => d.value)));
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const slot = plotW / Math.max(data.length, 1);
  const peak = data.reduce((a, b) => (b.value > a.value ? b : a), data[0] ?? { label: '-', value: 0 });
  const svg = frame(title, `Highest: ${peak.label} at ${peak.value} ${unit}.`);
  const xFor = (i) => PAD.left + slot * i + slot / 2;
  axes(svg, max, data.map((d) => d.label), xFor);
  data.forEach((d, i) => {
    const h = (d.value / max) * plotH;
    const bar = s('rect', { x: xFor(i) - slot * 0.35, y: PAD.top + plotH - h, width: slot * 0.7, height: Math.max(h, 0), rx: 3, class: `bar bar-${variant}` });
    bar.append(s('title', {}, `${d.label}: ${d.value} ${unit}`));
    svg.append(bar);
  });
  return el('figure', { class: 'chart' }, el('figcaption', {}, title), svg, dataTable(title, data, unit));
}

/** @param {{title: string, data: {label: string, value: number}[], unit: string, min?: number, max?: number}} opts */
export function lineChart({ title, data, unit, min = 0, max }) {
  const top = max ?? niceMax(Math.max(...data.map((d) => d.value)));
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const step = plotW / Math.max(data.length - 1, 1);
  const xFor = (i) => PAD.left + (data.length === 1 ? plotW / 2 : step * i);
  const yFor = (v) => PAD.top + plotH - ((v - min) / (top - min)) * plotH;
  const low = data.reduce((a, b) => (b.value < a.value ? b : a), data[0] ?? { label: '-', value: 0 });
  const svg = frame(title, `Lowest: ${low.label} at ${low.value} ${unit}.`);
  axes(svg, top, data.map((d) => d.label), xFor, min);
  svg.append(s('polyline', { points: data.map((d, i) => `${xFor(i)},${yFor(d.value)}`).join(' '), class: 'line' }));
  data.forEach((d, i) => {
    const dot = s('circle', { cx: xFor(i), cy: yFor(d.value), r: 5, class: `dot dot-${d.value}` });
    dot.append(s('title', {}, `${d.label}: ${d.value} ${unit}`));
    svg.append(dot);
  });
  return el('figure', { class: 'chart' }, el('figcaption', {}, title), svg, dataTable(title, data, unit));
}

/**
 * Build the year dashboard from analysis results.
 * @param {{months: any[], coverage: {monthly: any[]}}} analysis
 * @param {(m: string) => string} fmt Month formatter.
 */
export function buildDashboard(analysis, fmt) {
  const short = (m) => fmt(m).split(' ')[0];
  const monthly = analysis.coverage.monthly ?? [];
  const typeTotals = {};
  for (const m of monthly) for (const [t, n] of Object.entries(m.byType)) typeTotals[t] = (typeTotals[t] ?? 0) + n;

  const charts = [];
  if (analysis.months.length) {
    charts.push(lineChart({ title: 'Energy by month (1 = draining, 5 = energising)', unit: 'out of 5', min: 1, max: 5, data: analysis.months.map((m) => ({ label: short(m.month), value: m.energy })) }));
  }
  if (monthly.some((m) => m.spend > 0)) {
    charts.push(barChart({ title: 'Spending by month', unit: 'spent', variant: 'b', data: monthly.map((m) => ({ label: short(m.month), value: Math.round(m.spend) })) }));
  }
  if (monthly.some((m) => m.scheduledHours > 0)) {
    charts.push(barChart({ title: 'Scheduled calendar hours by month', unit: 'hours', variant: 'c', data: monthly.map((m) => ({ label: short(m.month), value: Math.round(m.scheduledHours) })) }));
  }
  charts.push(barChart({ title: 'Entries by source type', unit: 'entries', variant: 'a', data: Object.entries(typeTotals).map(([label, value]) => ({ label, value })) }));
  return charts;
}
