/**
 * HTTP layer: validate input, call the analyst, return JSON. No business
 * logic lives here.
 */
import { Router } from 'express';
import { HttpError } from '../lib/errors.js';
import {
  LIMITS, cleanString, validateHistory, validateInsights, validateRecords, validateTerms,
} from '../lib/validate.js';

/** Forward async errors to the error middleware. */
const handle = (fn) => (req, res, next) => fn(req, res).then((body) => res.json(body)).catch(next);

/** @param {ReturnType<import('../services/analyst.js').createAnalyst>} analyst */
export function createApiRouter(analyst) {
  const router = Router();

  router.post('/analyze', handle(async (req) => {
    const records = validateRecords(req.body?.records);
    const focus = cleanString(req.body?.focus, 'focus', { max: LIMITS.maxQuestion });
    return analyst.analyze(records, focus);
  }));

  router.post('/ask', handle(async (req) => {
    const records = validateRecords(req.body?.records);
    const question = cleanString(req.body?.question, 'question', { max: LIMITS.maxQuestion, required: true });
    return analyst.ask(records, validateInsights(req.body?.insights), validateHistory(req.body?.history), question);
  }));

  router.post('/challenge', handle(async (req) => {
    const records = validateRecords(req.body?.records);
    const [insight] = validateInsights([req.body?.insight]);
    if (!insight?.title) throw new HttpError(400, 'Choose an insight to challenge.');
    const objection = cleanString(req.body?.objection, 'objection', { max: LIMITS.maxObjection, required: true });
    return analyst.challenge(records, insight, objection);
  }));

  router.post('/plan', handle(async (req) => {
    const records = validateRecords(req.body?.records);
    const goals = cleanString(req.body?.goals, 'goals', { max: LIMITS.maxGoals });
    return analyst.plan(records, validateInsights(req.body?.insights), goals);
  }));

  router.post('/story', handle(async (req) => {
    const records = validateRecords(req.body?.records);
    const tone = cleanString(req.body?.tone, 'tone', { max: 20 });
    return analyst.story(records, validateInsights(req.body?.insights), tone, validateTerms(req.body?.privateTerms));
  }));

  return router;
}
