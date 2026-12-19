/**
 * Request validation. Everything from the client is untrusted: shapes are
 * checked, strings are clipped and control characters are stripped before any
 * value reaches a prompt.
 */
import { HttpError } from './errors.js';
import { RECORD_TYPES, MAX_TEXT_LENGTH } from '../../public/js/parsers.js';

export const LIMITS = Object.freeze({
  maxRecords: 5000,
  maxQuestion: 1000,
  maxObjection: 1500,
  maxGoals: 2000,
  maxMemory: 1000,
  maxHistoryTurns: 6,
  maxInsights: 40,
  maxTerms: 30,
});

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const ID_PATTERN = /^[EI]\d{1,6}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * @param {unknown} value
 * @param {string} name
 * @param {{max: number, required?: boolean}} opts
 * @returns {string}
 */
export function cleanString(value, name, { max, required = false }) {
  if (value === undefined || value === null || value === '') {
    if (required) throw new HttpError(400, `${name} is required.`);
    return '';
  }
  if (typeof value !== 'string') throw new HttpError(400, `${name} must be text.`);
  const cleaned = value.replace(CONTROL_CHARS, '').trim();
  if (required && !cleaned) throw new HttpError(400, `${name} is required.`);
  return cleaned.slice(0, max);
}

const finiteOrUndefined = (n) => (typeof n === 'number' && Number.isFinite(n) ? n : undefined);

/** @param {unknown} raw */
export function validateRecords(raw) {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new HttpError(400, 'Add at least one file or note before running this step.');
  }
  if (raw.length > LIMITS.maxRecords) {
    throw new HttpError(413, `Too many records (max ${LIMITS.maxRecords}). Split the year into smaller uploads.`);
  }
  const seen = new Set();
  return raw.map((r, index) => {
    if (!r || typeof r !== 'object') throw new HttpError(400, `Record ${index} is malformed.`);
    if (typeof r.id !== 'string' || !ID_PATTERN.test(r.id) || seen.has(r.id)) {
      throw new HttpError(400, `Record ${index} has an invalid or duplicate id.`);
    }
    seen.add(r.id);
    return {
      id: r.id,
      source: cleanString(r.source, 'source', { max: 120 }) || 'unknown',
      type: RECORD_TYPES.includes(r.type) ? r.type : 'note',
      date: typeof r.date === 'string' && DATE_PATTERN.test(r.date) ? r.date : null,
      text: cleanString(r.text, 'text', { max: MAX_TEXT_LENGTH }),
      amount: finiteOrUndefined(r.amount),
      category: r.category ? cleanString(r.category, 'category', { max: 60 }) : undefined,
      durationMin: finiteOrUndefined(r.durationMin),
      private: r.private === true,
    };
  });
}

/** Validate insights echoed back by the client (for plan/story/challenge). */
export function validateInsights(raw) {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new HttpError(400, 'insights must be a list.');
  return raw.slice(0, LIMITS.maxInsights).map((i) => ({
    id: typeof i?.id === 'string' && ID_PATTERN.test(i.id) ? i.id : 'I0',
    kind: cleanString(i?.kind, 'kind', { max: 20 }),
    title: cleanString(i?.title, 'title', { max: 200 }),
    detail: cleanString(i?.detail, 'detail', { max: 1500 }),
    period: cleanString(i?.period, 'period', { max: 60 }),
    confidence: cleanString(i?.confidence, 'confidence', { max: 10 }),
    evidence: Array.isArray(i?.evidence) ? i.evidence.filter((id) => typeof id === 'string' && ID_PATTERN.test(id)).slice(0, 30) : [],
    private: i?.private === true,
  }));
}

/** Chat history: alternating user/assistant turns, newest last. */
export function validateHistory(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(-LIMITS.maxHistoryTurns).map((t) => ({
    role: t?.role === 'assistant' ? 'assistant' : 'user',
    text: cleanString(t?.text, 'history', { max: 1500 }),
  }));
}

export function validateTerms(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, LIMITS.maxTerms).map((t) => cleanString(t, 'term', { max: 60 })).filter(Boolean);
}
