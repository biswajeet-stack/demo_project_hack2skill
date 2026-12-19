/**
 * Structured-output schemas for Gemini. Forcing JSON keeps every answer
 * machine-checkable, which is how citations get verified server-side.
 */
import { Type } from '@google/genai';

const str = (description) => ({ type: Type.STRING, description });
const evidence = {
  type: Type.ARRAY,
  description: 'Evidence record ids (e.g. "E12") that directly support the claim.',
  items: { type: Type.STRING },
};
const confidence = { type: Type.STRING, enum: ['high', 'medium', 'low'] };
const evidenceNote = str('Plain statement of how strong or thin the evidence is, including gaps.');

export const analysisSchema = {
  type: Type.OBJECT,
  properties: {
    summary: str('Three to four sentence honest overview of the year.'),
    insights: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          kind: { type: Type.STRING, enum: ['pattern', 'turning_point', 'blind_spot'] },
          title: str('Short, specific headline.'),
          detail: str('Two to four sentences explaining the insight, referring to evidence.'),
          period: str('When it applies, e.g. "Apr–Jun 2026" or "2026-09".'),
          evidence,
          confidence,
          evidenceNote,
        },
        required: ['kind', 'title', 'detail', 'period', 'evidence', 'confidence', 'evidenceNote'],
      },
    },
    months: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          month: str('YYYY-MM'),
          energy: { type: Type.INTEGER, description: '1 = very draining, 5 = very energising' },
          label: str('Two to five word description of the month.'),
          evidence,
        },
        required: ['month', 'energy', 'label', 'evidence'],
      },
    },
    gaps: { type: Type.ARRAY, items: str('Where the data is missing or too thin to judge.') },
    memoryCheck: {
      type: Type.OBJECT,
      description: 'Only when the user described how they remember their year: their memory compared with the records.',
      properties: {
        verdict: { type: Type.STRING, enum: ['matches', 'partly', 'differs', 'cannot_tell'] },
        detail: str('Two to four sentences: where memory and records agree and differ, citing ids inline like [E12].'),
        evidence,
      },
      required: ['verdict', 'detail', 'evidence'],
    },
  },
  required: ['summary', 'insights', 'months', 'gaps'],
};

export const answerSchema = {
  type: Type.OBJECT,
  properties: {
    answer: str('Conversational reply, with a blank line between paragraphs. When it states facts about the user\'s year, cite ids inline like [E12]. If you wrote a draft, keep this to one short sentence introducing it.'),
    draft: str('Only when the user asks you to write something (a LinkedIn post, message, email, goal, summary): the ready-to-use text, exactly as they would paste it. No citation markers, no preamble like "Here is a draft". Empty string otherwise.'),
    mode: { type: Type.STRING, enum: ['data', 'chat'], description: '"data" when the reply makes claims about the user\'s records; "chat" for greetings, thanks, help with the app or general advice that makes no claim about their data.' },
    evidence,
    confidence,
    evidenceNote,
    followUps: { type: Type.ARRAY, items: str('A useful follow-up question.') },
  },
  required: ['answer', 'draft', 'mode', 'evidence', 'confidence', 'evidenceNote', 'followUps'],
};

export const challengeSchema = {
  type: Type.OBJECT,
  properties: {
    verdict: { type: Type.STRING, enum: ['upheld', 'revised', 'withdrawn'] },
    response: str('Respectful explanation of why the insight stands, changes or is withdrawn.'),
    insight: {
      type: Type.OBJECT,
      properties: {
        title: str('Updated headline (same as before if upheld).'),
        detail: str('Updated detail.'),
        period: str('Updated period.'),
        evidence,
        confidence,
        evidenceNote,
      },
      required: ['title', 'detail', 'period', 'evidence', 'confidence', 'evidenceNote'],
    },
  },
  required: ['verdict', 'response', 'insight'],
};

export const planSchema = {
  type: Type.OBJECT,
  properties: {
    headline: str('One-sentence theme for next year.'),
    capacityNote: str('Realistic capacity statement grounded in this year (e.g. how many big pushes were sustainable).'),
    quarters: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          quarter: str('Q1, Q2, Q3 or Q4'),
          focus: str('Single focus for the quarter.'),
          commitments: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                action: str('Concrete, small, schedulable action.'),
                why: str('Why, tied to a finding from this year.'),
                measure: str('How the user will know it is working.'),
                basedOn: { type: Type.ARRAY, items: str('Insight id (e.g. "I3") this responds to.') },
                evidence,
              },
              required: ['action', 'why', 'measure', 'basedOn', 'evidence'],
            },
          },
        },
        required: ['quarter', 'focus', 'commitments'],
      },
    },
    stopDoing: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: { action: str('Something to stop or reduce.'), why: str('Why.'), evidence },
        required: ['action', 'why', 'evidence'],
      },
    },
    risks: { type: Type.ARRAY, items: str('A risk to this plan, based on this year.') },
  },
  required: ['headline', 'capacityNote', 'quarters', 'stopDoing', 'risks'],
};

export const storySchema = {
  type: Type.OBJECT,
  properties: {
    title: str('Story title.'),
    subtitle: str('One-line subtitle.'),
    sections: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: { heading: str('Section heading.'), body: str('One or two short paragraphs.') },
        required: ['heading', 'body'],
      },
    },
    closing: str('Closing line looking ahead.'),
  },
  required: ['title', 'subtitle', 'sections', 'closing'],
};
