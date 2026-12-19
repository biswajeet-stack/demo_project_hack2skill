/**
 * The Year-in-Review engine. Each use case: build a compact context, ask
 * Gemini for structured JSON, then verify the output against the real
 * records before anything is returned to the user.
 */
import { HttpError } from '../lib/errors.js';
import { LruCache, cacheKey } from '../lib/cache.js';
import { buildContext, filterPrivate, redact, verifyCitations } from '../lib/evidence.js';
import * as prompts from './prompts.js';
import * as schemas from './schemas.js';

export const STORY_TONES = Object.freeze(['reflective', 'upbeat', 'professional', 'candid']);
const MONTH_PATTERN = /^\d{4}-\d{2}$/;
/**
 * Output budget per operation: enough for each schema, no more. A chat reply
 * or challenge verdict needs a fraction of a full-year analysis, and smaller
 * budgets mean faster, cheaper calls.
 */
export const OUTPUT_TOKENS = Object.freeze({ analyze: 8192, plan: 4096, ask: 2048, challenge: 2048, story: 2048 });

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(n) || 3)));

/** Replace inline [E12] citations that do not exist with [?]. */
function scrubInlineCitations(text, knownIds) {
  return String(text ?? '').replace(/\[(E\d+)\]/g, (match, id) => (knownIds.has(id) ? match : '[?]'));
}

const stripCitations = (text) => String(text ?? '').replace(/\s?\[E\d+(?:,\s*E\d+)*\]/g, '');

/**
 * @param {{ai: import('./gemini.js').AiClient, cache?: LruCache}} deps
 */
export function createAnalyst({ ai, cache = new LruCache() }) {
  // Per-dataset memos. A registered dataset is the same array object on every
  // request, so its context, id set and hash are computed once, not per call.
  const contexts = new WeakMap();
  const idSets = new WeakMap();
  const hashes = new WeakMap();
  const memo = (map, key, make) => {
    if (!map.has(key)) map.set(key, make());
    return map.get(key);
  };
  const contextOf = (records) => memo(contexts, records, () => buildContext(records));
  const idsOf = (records) => memo(idSets, records, () => new Set(records.map((r) => r.id)));
  const hashOf = (records) => memo(hashes, records, () => cacheKey(records));

  /** Memoise a model call on its full input (records are keyed by their hash). */
  async function cached(op, input, run) {
    const key = cacheKey({ op, ...input, records: input.records ? hashOf(input.records) : undefined });
    const hit = cache.get(key);
    if (hit) return hit;
    const value = await run();
    cache.set(key, value);
    return value;
  }

  async function analyze(records, focus = '', { memory = '' } = {}) {
    return cached('analyze', { records, focus, memory }, async () => {
      const context = contextOf(records);
      const raw = await ai.generateJson({
        system: prompts.BASE_SYSTEM,
        prompt: prompts.analysisPrompt(context, focus, memory),
        schema: schemas.analysisSchema,
        maxOutputTokens: OUTPUT_TOKENS.analyze,
      });
      const known = idsOf(records);
      const insights = (raw.insights ?? []).map((insight, i) => ({
        id: `I${i + 1}`,
        ...verifyCitations(insight, known),
      }));
      const months = (raw.months ?? [])
        .filter((m) => MONTH_PATTERN.test(m?.month ?? ''))
        .map((m) => ({
          month: m.month,
          energy: clamp(m.energy, 1, 5),
          label: String(m.label ?? ''),
          evidence: (m.evidence ?? []).filter((id) => known.has(id)),
        }))
        .sort((a, b) => a.month.localeCompare(b.month));

      return {
        summary: String(raw.summary ?? ''),
        insights,
        months,
        gaps: Array.isArray(raw.gaps) ? raw.gaps.map(String) : [],
        memoryCheck: memory && raw.memoryCheck ? {
          ...verifyCitations(raw.memoryCheck, known),
          verdict: ['matches', 'partly', 'differs', 'cannot_tell'].includes(raw.memoryCheck.verdict) ? raw.memoryCheck.verdict : 'cannot_tell',
          detail: scrubInlineCitations(raw.memoryCheck.detail, known),
          memory,
        } : null,
        coverage: {
          totalRecords: context.aggregates.totalRecords,
          sources: context.aggregates.sources,
          emptyMonths: context.aggregates.emptyMonths,
          monthly: context.aggregates.months,
          undated: context.aggregates.undated,
          sampling: context.sampling,
        },
      };
    });
  }

  async function ask(records, insights, history, question) {
    return cached('ask', { records, insights, history, question }, async () => {
      const raw = await ai.generateJson({
        system: prompts.BASE_SYSTEM,
        prompt: prompts.askPrompt(contextOf(records), insights, history, question),
        schema: schemas.answerSchema,
        maxOutputTokens: OUTPUT_TOKENS.ask,
        temperature: 0.3,
      });
      const known = idsOf(records);
      const followUps = (raw.followUps ?? []).slice(0, 3).map(String);
      // Small talk and how-to replies make no claim about the user's data, so
      // they are not flagged as thin evidence. Data answers are verified as usual.
      const answer = scrubInlineCitations(raw.answer, known);
      // A draft is text the user will paste (a post, a message): citation markers
      // are removed in code, whatever the model did; its sources stay in `evidence`.
      const draft = stripCitations(raw.draft).trim();
      if (raw.mode === 'chat' && !(raw.evidence ?? []).length && !/\[E\d+\]/.test(raw.answer ?? '')) {
        return { mode: 'chat', answer, draft, evidence: [], confidence: '', evidenceNote: '', unsupported: false, droppedCitations: 0, followUps };
      }
      const verified = verifyCitations(raw, known);
      return { ...verified, mode: 'data', answer, draft, followUps };
    });
  }

  async function challenge(records, insight, objection) {
    return cached('challenge', { records, insight, objection }, async () => {
      const raw = await ai.generateJson({
        system: prompts.BASE_SYSTEM,
        prompt: prompts.challengePrompt(contextOf(records), insight, objection),
        schema: schemas.challengeSchema,
        maxOutputTokens: OUTPUT_TOKENS.challenge,
        temperature: 0.3,
      });
      const verdict = ['upheld', 'revised', 'withdrawn'].includes(raw.verdict) ? raw.verdict : 'upheld';
      const revised = verifyCitations({ ...insight, ...raw.insight }, idsOf(records));
      return {
        verdict,
        response: String(raw.response ?? ''),
        insight: {
          ...revised,
          id: insight.id,
          kind: insight.kind,
          confidence: verdict === 'withdrawn' ? 'low' : revised.confidence,
          withdrawn: verdict === 'withdrawn',
        },
      };
    });
  }

  async function plan(records, insights, goals) {
    return cached('plan', { records, insights, goals }, async () => {
      const raw = await ai.generateJson({
        system: prompts.BASE_SYSTEM,
        prompt: prompts.planPrompt(contextOf(records), insights, goals),
        schema: schemas.planSchema,
        maxOutputTokens: OUTPUT_TOKENS.plan,
      });
      const known = idsOf(records);
      const insightIds = new Set(insights.map((i) => i.id));
      return {
        headline: String(raw.headline ?? ''),
        capacityNote: String(raw.capacityNote ?? ''),
        quarters: (raw.quarters ?? []).slice(0, 4).map((q) => ({
          quarter: String(q.quarter ?? ''),
          focus: String(q.focus ?? ''),
          commitments: (q.commitments ?? []).slice(0, 3).map((c) => ({
            action: String(c.action ?? ''),
            why: String(c.why ?? ''),
            measure: String(c.measure ?? ''),
            basedOn: (c.basedOn ?? []).filter((id) => insightIds.has(id)),
            evidence: (c.evidence ?? []).filter((id) => known.has(id)),
          })),
        })),
        stopDoing: (raw.stopDoing ?? []).map((s) => ({
          action: String(s.action ?? ''),
          why: String(s.why ?? ''),
          evidence: (s.evidence ?? []).filter((id) => known.has(id)),
        })),
        risks: (raw.risks ?? []).map(String),
      };
    });
  }

  async function story(records, insights, tone, privateTerms) {
    const safeTone = STORY_TONES.includes(tone) ? tone : 'reflective';
    const filtered = filterPrivate(records, insights);
    if (filtered.records.length === 0) {
      throw new HttpError(400, 'Everything is marked private, so there is nothing left to share.');
    }
    // Redact private terms before the model sees the text, then again on output.
    const publicRecords = filtered.records.map((r) => ({ ...r, text: redact(r.text, privateTerms) }));
    const publicInsights = filtered.insights.map(({ id, kind, title, detail, period }) => ({
      id, kind, title: redact(title, privateTerms), detail: redact(detail, privateTerms), period,
    }));

    const result = await cached('story', { publicRecords, publicInsights, safeTone }, async () => ai.generateJson({
      system: prompts.BASE_SYSTEM,
      prompt: prompts.storyPrompt(buildContext(publicRecords), publicInsights, safeTone),
      schema: schemas.storySchema,
        maxOutputTokens: OUTPUT_TOKENS.story,
      temperature: 0.7,
    }));

    const clean = (text) => redact(stripCitations(text), privateTerms);
    return {
      story: {
        title: clean(result.title),
        subtitle: clean(result.subtitle),
        sections: (result.sections ?? []).map((s) => ({ heading: clean(s.heading), body: clean(s.body) })),
        closing: clean(result.closing),
      },
      excluded: filtered.excluded,
    };
  }

  return { analyze, ask, challenge, plan, story };
}
