/**
 * Deterministic evidence handling: compact context for the model, citation
 * verification, and privacy filtering. Keeping this out of the model is what
 * makes the assistant's honesty checkable.
 */

const NARRATIVE_TYPES = new Set(['journal', 'project', 'retro', 'note']);
export const DEFAULT_MAX_CONTEXT_RECORDS = 400;
const CONFIDENCE = Object.freeze(['high', 'medium', 'low']);

/** @param {string|null} date */
export const monthOf = (date) => (typeof date === 'string' ? date.slice(0, 7) : null);

function monthRange(first, last) {
  const out = [];
  let [y, m] = first.split('-').map(Number);
  const [ly, lm] = last.split('-').map(Number);
  while (y < ly || (y === ly && m <= lm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

const round = (n) => Math.round(n * 100) / 100;

/**
 * A short profile of every uploaded file, computed over ALL its rows: what it
 * is, how many entries, the dates it covers, its main categories and its
 * amount total. This is how the model understands the user's own files even
 * when only a sample of their rows fits in the prompt.
 * @param {any[]} records
 */
export function profileFiles(records) {
  const bySource = new Map();
  for (const r of records) {
    if (!bySource.has(r.source)) bySource.set(r.source, []);
    bySource.get(r.source).push(r);
  }
  return [...bySource.entries()].map(([source, rows]) => {
    const dates = rows.map((r) => r.date).filter(Boolean).sort();
    const types = [...new Set(rows.map((r) => r.type))];
    const categories = {};
    for (const r of rows) if (r.category) categories[r.category] = (categories[r.category] ?? 0) + 1;
    const amounts = rows.filter((r) => typeof r.amount === 'number');
    const minutes = rows.filter((r) => typeof r.durationMin === 'number');
    return {
      source,
      type: types.length === 1 ? types[0] : types,
      entries: rows.length,
      dated: dates.length,
      from: dates[0] ?? null,
      to: dates.at(-1) ?? null,
      ...(Object.keys(categories).length ? {
        topCategories: Object.entries(categories).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, count]) => ({ name, count })),
      } : {}),
      ...(amounts.length ? { amountTotal: round(amounts.reduce((sum, r) => sum + r.amount, 0)), amountRows: amounts.length } : {}),
      ...(minutes.length ? { hoursTotal: round(minutes.reduce((sum, r) => sum + r.durationMin, 0) / 60) } : {}),
    };
  });
}

/**
 * Per-month totals computed by code, so the model never has to count.
 * @param {import('../../public/js/parsers.js').EvidenceRecord[]} records
 */
export function buildAggregates(records) {
  const byMonth = new Map();
  let undated = 0;

  for (const r of records) {
    const month = monthOf(r.date);
    if (!month) { undated += 1; continue; }
    if (!byMonth.has(month)) {
      byMonth.set(month, { month, records: 0, byType: {}, spend: 0, scheduledHours: 0 });
    }
    const agg = byMonth.get(month);
    agg.records += 1;
    agg.byType[r.type] = (agg.byType[r.type] ?? 0) + 1;
    if (r.type === 'expense' && typeof r.amount === 'number') agg.spend += r.amount;
    if (r.type === 'calendar' && typeof r.durationMin === 'number') agg.scheduledHours += r.durationMin / 60;
  }

  const months = [...byMonth.keys()].sort();
  const covered = months.length ? monthRange(months[0], months.at(-1)) : [];
  return {
    files: profileFiles(records),
    months: covered.map((m) => {
      const agg = byMonth.get(m) ?? { month: m, records: 0, byType: {}, spend: 0, scheduledHours: 0 };
      return { ...agg, spend: round(agg.spend), scheduledHours: round(agg.scheduledHours) };
    }),
    emptyMonths: covered.filter((m) => !byMonth.has(m)),
    undated,
    totalRecords: records.length,
    sources: [...new Set(records.map((r) => r.source))],
  };
}

/** Pick `n` items spread evenly across a list. */
const spread = (list, n) => {
  if (n >= list.length) return list;
  const step = list.length / n;
  return Array.from({ length: n }, (_, i) => list[Math.floor(i * step)]);
};

/**
 * Split `slots` across groups in proportion to their size (largest remainder),
 * giving every group at least one slot when there are enough to go round, so a
 * large file can never crowd a small one out of the sample.
 */
function allocate(groups, slots) {
  const total = groups.reduce((sum, g) => sum + g.length, 0);
  const floor = slots >= groups.length ? 1 : 0;
  const shares = groups.map((g) => Math.min(g.length, Math.max(floor, Math.floor((g.length / total) * slots))));
  let left = slots - shares.reduce((a, b) => a + b, 0);
  const order = groups.map((g, i) => i).sort((a, b) => ((groups[b].length / total) * slots % 1) - ((groups[a].length / total) * slots % 1));
  for (let k = 0; left > 0 && k < order.length * 2; k += 1) {
    const i = order[k % order.length];
    if (shares[i] < groups[i].length) { shares[i] += 1; left -= 1; }
  }
  while (shares.reduce((a, b) => a + b, 0) > slots) shares[shares.indexOf(Math.max(...shares))] -= 1;
  return shares;
}

/**
 * Pick the records the model sees. Narrative records (journal, retro, project)
 * carry the most meaning, so they are kept first; high-volume rows (CSV,
 * calendar) are sampled evenly *within each source file*, with every file
 * represented in proportion to its size. Aggregates always cover all records.
 * @param {any[]} records
 * @param {number} [maxRecords]
 */
export function selectRecords(records, maxRecords = DEFAULT_MAX_CONTEXT_RECORDS) {
  if (records.length <= maxRecords) return { selected: records, omitted: 0, perSource: [] };
  const narrative = records.filter((r) => NARRATIVE_TYPES.has(r.type)).slice(0, maxRecords);
  const rest = records.filter((r) => !NARRATIVE_TYPES.has(r.type));
  const bySource = new Map();
  for (const r of rest) {
    if (!bySource.has(r.source)) bySource.set(r.source, []);
    bySource.get(r.source).push(r);
  }
  const groups = [...bySource.values()];
  const slots = Math.max(0, maxRecords - narrative.length);
  const shares = slots > 0 ? allocate(groups, slots) : groups.map(() => 0);
  const sampled = groups.flatMap((g, i) => spread(g, shares[i]));
  const perSource = groups.map((g, i) => ({ source: g[0].source, shown: shares[i], total: g.length })).filter((p) => p.shown < p.total);
  const selected = [...narrative, ...sampled].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));
  return { selected, omitted: records.length - selected.length, perSource };
}

/* ---------- token-lean prompt encoding ---------- */

const HEADER_KEY = /^[\w .()/#%-]{1,40}$/;

/** Column names of a CSV-derived record ("a: 1; b: 2" → ["a", "b"]), or null. */
function columnsOf(text) {
  const parts = String(text ?? '').split('; ');
  if (parts.length < 2) return null;
  const keys = parts.map((p) => (p.includes(': ') ? p.slice(0, p.indexOf(': ')) : p.endsWith(':') ? p.slice(0, -1) : null));
  return keys.every((k) => k !== null && HEADER_KEY.test(k)) ? keys : null;
}

/**
 * A file's columns: the most common column list across its first rows (ties →
 * shortest), so a value that happens to contain "; x: " can't invent a column.
 */
function fileColumns(rows) {
  const counts = new Map();
  for (const r of rows.slice(0, 25)) {
    const cols = columnsOf(r.text);
    if (cols) counts.set(cols.join('\u0000'), (counts.get(cols.join('\u0000')) ?? 0) + 1);
  }
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0];
  return best ? best[0].split('\u0000') : null;
}

/** Index of "; col: " after pos, also matching an empty value at the very end ("; col:"). */
function findColumn(t, col, pos) {
  const idx = t.indexOf(`; ${col}: `, pos);
  if (idx !== -1) return idx;
  const tail = `; ${col}:`;
  return t.endsWith(tail) && t.length - tail.length >= pos ? t.length - tail.length : -1;
}

/**
 * "a: 1; b: 2" with columns [a, b] → "1 | 2". Walks the known column prefixes in
 * order (values may themselves contain "; " or ": "). Returns null if the text
 * does not follow the columns, so the original text is sent instead.
 */
export function stripColumns(text, columns) {
  const t = String(text ?? '');
  if (!t.startsWith(`${columns[0]}: `)) return null;
  const values = [];
  let pos = columns[0].length + 2;
  for (let i = 0; i < columns.length; i += 1) {
    const last = i === columns.length - 1;
    const next = last ? -1 : findColumn(t, columns[i + 1], pos);
    if (!last && next === -1) {
      values.push(t.slice(pos)); // text was clipped before this column
      return values.join(' | ');
    }
    values.push(last ? t.slice(pos) : t.slice(pos, next));
    if (!last) pos = next + columns[i + 1].length + 4;
  }
  return values.map((v) => v.trim()).join(' | ');
}

/**
 * Compact legend for the prompt: each file gets a short key (S1, S2…) and, for
 * CSV files, its column names once. Rows then carry only the key and their
 * values instead of repeating the file name and every column name on every
 * row: far fewer tokens for the same information.
 */
function fileLegend(records) {
  const bySource = new Map();
  for (const r of records) {
    if (!bySource.has(r.source)) bySource.set(r.source, []);
    bySource.get(r.source).push(r);
  }
  const legend = new Map();
  for (const [source, rows] of bySource) {
    const columns = fileColumns(rows);
    const fits = columns && rows.filter((x) => stripColumns(x.text, columns) !== null).length >= rows.length * 0.8;
    legend.set(source, { key: `S${legend.size + 1}`, name: source, ...(fits ? { columns } : {}) });
  }
  return legend;
}

/** One record in compact form (short keys, explained by FORMAT_NOTE). */
function compact(r, legend) {
  const file = legend.get(r.source);
  const values = file?.columns ? stripColumns(r.text, file.columns) : null;
  const out = { id: r.id, d: r.date, s: file?.key ?? r.source, t: values ?? r.text };
  if (r.type !== 'note') out.k = r.type;
  if (r.amount !== undefined) out.a = r.amount;
  if (r.category) out.c = r.category;
  if (r.durationMin !== undefined) out.m = r.durationMin;
  return out;
}

export const FORMAT_NOTE = 'Each record: id (cite this), d=date, s=file key (see files), t=text, k=kind, a=amount, c=category, m=minutes. For files with "columns", t lists that row\'s values in column order, separated by " | ".';

/**
 * Build the JSON block placed inside the prompt.
 * @param {any[]} records
 * @param {{maxRecords?: number}} [options]
 */
export function buildContext(records, { maxRecords } = {}) {
  const { selected, omitted, perSource } = selectRecords(records, maxRecords);
  const legend = fileLegend(selected);
  return {
    aggregates: buildAggregates(records),
    sampling: omitted > 0
      ? `${omitted} of ${records.length} records were omitted for length; rows were sampled evenly within each file (${perSource.map((p) => `${p.source}: ${p.shown} of ${p.total}`).join('; ')}). Aggregates cover all records. Treat counts from sampled files as approximate.`
      : 'All records included.',
    format: FORMAT_NOTE,
    files: [...legend.values()],
    records: selected.map((r) => compact(r, legend)),
  };
}

/**
 * Keep only citations that point at real records and downgrade any claim left
 * without support. Returns a new object; the input is not mutated.
 * @template {{evidence?: string[], confidence?: string, evidenceNote?: string}} T
 * @param {T} item
 * @param {Set<string>} knownIds
 * @returns {T & {evidence: string[], unsupported: boolean, droppedCitations: number}}
 */
export function verifyCitations(item, knownIds) {
  const cited = Array.isArray(item.evidence) ? item.evidence : [];
  const evidence = [...new Set(cited.filter((id) => knownIds.has(id)))];
  const unsupported = evidence.length === 0;
  const confidence = CONFIDENCE.includes(item.confidence) ? item.confidence : 'low';
  return {
    ...item,
    evidence,
    unsupported,
    droppedCitations: cited.length - evidence.length,
    confidence: unsupported ? 'low' : confidence,
    evidenceNote: unsupported
      ? 'No verifiable evidence was cited for this; treat it as a hunch, not a finding.'
      : item.evidenceNote ?? '',
  };
}

/**
 * Remove private records and any insight that is private or leans on private
 * evidence. This runs before the story prompt is built, so private material
 * never reaches the model at all.
 * @param {any[]} records
 * @param {any[]} insights
 */
export function filterPrivate(records, insights = []) {
  const privateIds = new Set(records.filter((r) => r.private).map((r) => r.id));
  const publicRecords = records.filter((r) => !r.private);
  const publicInsights = insights.filter(
    (i) => !i.private && !(i.evidence ?? []).some((id) => privateIds.has(id)),
  );
  return {
    records: publicRecords,
    insights: publicInsights,
    excluded: {
      records: records.length - publicRecords.length,
      insights: insights.length - publicInsights.length,
    },
  };
}

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Replace user-listed private terms (names, places…) with "[private]".
 * @param {string} text
 * @param {string[]} terms
 */
export function redact(text, terms = []) {
  return terms
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)
    .sort((a, b) => b.length - a.length)
    .reduce((acc, term) => acc.replace(new RegExp(escapeRegExp(term), 'gi'), '[private]'), text);
}
