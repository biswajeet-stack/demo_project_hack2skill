/**
 * Analysis lenses, from the user research: a person, an engineering team,
 * sales, marketing, HR and leadership read the same year for different
 * things. A lens changes what Gemini looks for, the suggested questions,
 * what the plan emphasises and who the story is written for. The evidence
 * rules (cite records, admit thin data) never change.
 *
 * Shared by the browser (UI) and the server (prompts + validation).
 */
export const LENSES = Object.freeze({
  personal: {
    label: 'Personal',
    blurb: 'Your own year: energy, habits, time, money and goals',
    focus: 'energy and wellbeing over the year; habits started or dropped; where time and money actually went versus stated priorities; relationships; goals set versus goals finished',
    plan: 'personal habits and boundaries that protect energy; at most one stretch goal per quarter',
    audience: 'friends and a professional network (LinkedIn), first person',
    questions: ['Which months drained me most, and why?', 'What did I say mattered but never made time for?', 'What was the biggest turning point of my year?', 'Draft a short LinkedIn post about my year'],
  },
  engineering: {
    label: 'Engineering / IT',
    blurb: 'Delivery, incidents, releases, on-call and retros',
    focus: 'delivery against plan; incidents and regressions around releases; unplanned work eating sprint capacity; whether on-call load is shared fairly and signs of burnout; retro actions that keep carrying over; reliability versus roadmap trade-offs',
    plan: 'reliability and delivery practices (testing, release gates, on-call rotation, capacity reserved for unplanned work)',
    audience: 'the engineering team and its leadership',
    questions: ['Which releases caused the most incidents?', 'Which retro actions kept carrying over?', 'Is on-call load shared fairly?', 'How much capacity went to unplanned work?'],
  },
  sales: {
    label: 'Sales',
    blurb: 'Pipeline, win rate, cycle time, losses and churn',
    focus: 'pipeline created versus closed by quarter; win rate, deal size and cycle time trends; where deals stall and for how long; common loss reasons; discounting; churn and renewals; whether a miss was a demand problem or a conversion problem',
    plan: 'pipeline health, conversion at the stage where deals stall, and retention',
    audience: 'the sales team and revenue leadership',
    questions: ['Was our weakest quarter a demand or a conversion problem?', 'Where do deals stall longest?', 'What do our loss reasons have in common?', 'Which accounts are at churn risk?'],
  },
  marketing: {
    label: 'Marketing',
    blurb: 'Spend vs results by channel, campaigns, gaps',
    focus: 'spend versus outcomes by channel and campaign; cost per qualified lead; which campaigns sourced real pipeline; spend that outran results; months or channels with missing tracking data',
    plan: 'budget reallocation towards channels with proven return, and measurement gaps to close',
    audience: 'the marketing team and leadership',
    questions: ['Which channels gave the best return?', 'Where did spend outrun results?', 'Which campaigns should we stop?', 'Which months have no campaign data?'],
  },
  people: {
    label: 'People / HR',
    blurb: 'Attrition, workload, time off and engagement',
    focus: 'headcount, hiring and attrition by team and why people left (in aggregate, never naming individuals in anything shareable); overtime and time off not taken; engagement trends; early burnout signals and which teams carry them',
    plan: 'retention, workload balance and time-off norms, with team-level measures',
    audience: 'the people team and leadership (aggregate only, no individual names)',
    questions: ['Which teams show burnout risk?', 'What do exit reasons have in common?', 'When did engagement drop, and why?', 'Are people taking their time off?'],
  },
  leadership: {
    label: 'Leadership & Board',
    blurb: 'Plan vs actual, cross-team causes, risks, decisions',
    focus: 'results against plan; cause-and-effect chains that connect departments; risks that were raised early; decisions made, deferred or reversed; where what was reported upward differs from what the records show',
    plan: 'a few company-level priorities with owners, plus explicit decisions to make early in the year',
    audience: 'the leadership team and the board',
    questions: ['Where did we fall short of plan, and why?', 'What chain of events links our departments this year?', 'Where does what we reported differ from the data?', 'Which decisions are still pending?'],
  },
});

export const LENS_IDS = Object.freeze(Object.keys(LENSES));
export const DEFAULT_LENS = 'personal';

/** Return a valid lens id (falls back to the default). */
export const lensOrDefault = (id) => (LENS_IDS.includes(id) ? id : DEFAULT_LENS);
