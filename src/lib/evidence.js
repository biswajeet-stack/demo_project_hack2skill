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

/**
 * Pick the records the model sees. Narrative records (journal, retro, project)
 * carry the most meaning, so they are kept first; high-volume rows (expenses,
 * calendar) are sampled evenly because their totals already live in the aggregates.
 * @param {any[]} records
 * @param {number} [maxRecords]
 */
export function selectRecords(records, maxRecords = DEFAULT_MAX_CONTEXT_RECORDS) {
  if (records.length <= maxRecords) return { selected: records, omitted: 0 };
  const narrative = records.filter((r) => NARRATIVE_TYPES.has(r.type)).slice(0, maxRecords);
  const rest = records.filter((r) => !NARRATIVE_TYPES.has(r.type));
  const slots = maxRecords - narrative.length;
  const step = rest.length / Math.max(slots, 1);
  const sampled = slots > 0 ? Array.from({ length: slots }, (_, i) => rest[Math.floor(i * step)]) : [];
  const selected = [...narrative, ...sampled].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));
  return { selected, omitted: records.length - selected.length };
}

/** Strip fields the model does not need, to save tokens. */
function compact(r) {
  const out = { id: r.id, date: r.date, type: r.type, source: r.source, text: r.text };
  if (r.amount !== undefined) out.amount = r.amount;
  if (r.category) out.category = r.category;
  if (r.durationMin !== undefined) out.durationMin = r.durationMin;
  return out;
}

/**
 * Build the JSON block placed inside the prompt.
 * @param {any[]} records
 * @param {{maxRecords?: number}} [options]
 */
export function buildContext(records, { maxRecords } = {}) {
  const { selected, omitted } = selectRecords(records, maxRecords);
  return {
    aggregates: buildAggregates(records),
    sampling: omitted > 0
      ? `${omitted} of ${records.length} records were omitted for length (high-volume rows sampled evenly). Aggregates cover all records.`
      : 'All records included.',
    records: selected.map(compact),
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
