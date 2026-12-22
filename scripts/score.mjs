// Scores every activity with Claude Sonnet. Run by .github/workflows/score.yml.
// Reads ISSUE_BODY, FAMILY_CONTEXT and ANTHROPIC_API_KEY from the environment.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const MODEL = 'claude-sonnet-5-6';
const file = name => new URL(`../data/${name}`, import.meta.url);
const load = name => JSON.parse(readFileSync(file(name)));

/** Extract and check the criteria that the app put in the issue. */
export function parseCriteria(body, defaults) {
  const block = /```json\s*([\s\S]*?)```/.exec(body ?? '');
  if (!block) throw new Error('No criteria found in the issue.');
  const c = JSON.parse(block[1]);
  const weight = w => Number.isInteger(w) && w >= 0 && w <= 5;
  const keys = Object.keys(defaults.weights);
  if (!c.weights || Object.keys(c.weights).length !== keys.length || !keys.every(k => weight(c.weights[k]))) {
    throw new Error('Criteria weights must be whole numbers from 0 to 5.');
  }
  if (!Array.isArray(c.custom) || c.custom.length > 10
    || !c.custom.every(x => typeof x?.label === 'string' && x.label.trim() && x.label.length <= 60 && weight(x.weight))) {
    throw new Error('Custom criteria are not valid.');
  }
  if (!['low', 'medium', 'high'].includes(c.maxQueue)) throw new Error('Queue limit is not valid.');
  if (!['none', 'mild', 'high'].includes(c.maxThrill)) throw new Error('Thrill limit is not valid.');
  return {
    weights: Object.fromEntries(keys.map(k => [k, c.weights[k]])),
    custom: c.custom.map(x => ({ label: x.label.trim(), weight: x.weight })),
    maxQueue: c.maxQueue,
    maxThrill: c.maxThrill,
  };
}

export const SYSTEM = `You help a family choose activities for a February holiday in Florida.
Score every activity in the list exactly once, using its id:
2 = must do, 1 = good fit, 0 = neutral, -1 = poor fit, -2 = avoid.

How to judge:
- Weights run from 0 (ignore) to 5 (very important). Apply them, including the custom criteria.
- Consider every child's age. An activity that leaves one child out is a weaker fit.
- Mark down activities above the family's queue or thrill limit. Theme parks deserve a good score only if the children would enjoy them without hours of queuing or intense rides.
- Use the whole scale. The family can only fit about half of the list, so do not call most of it a good fit.
- Do not use price as a reason to raise or lower a score.

For each one, write a reason of at most 25 words, in plain English, specific to this family's criteria.
Add a warning of at most 20 words only for something practical they must check, such as minimum age, sea conditions or booking. Otherwise use an empty string.
The results are published on a public website: never mention the children's ages, names, travel dates or anything else from the private family notes. A venue's own age rule is fine to mention.`;

export function buildPrompt(activities, criteria, family) {
  const list = activities.map(({ id, name, area, type, hours, tags, queue, thrill, description, tip }) =>
    ({ id, name, area, type, hours, tags, queue, thrill, description, tip }));
  return `Private family notes:\n${family || 'Two adults and three primary-school children who swim well.'}\n\n`
    + `Criteria:\n${JSON.stringify(criteria, null, 2)}\n\nActivities:\n${JSON.stringify(list, null, 1)}`;
}

/** Check that the reply covers each activity exactly once. */
export function toScores(output, activities) {
  const rows = output?.scores;
  if (!Array.isArray(rows)) throw new Error('Sonnet returned no scores.');
  const scores = {};
  for (const { id, score, reason, warning } of rows) {
    if (!activities.some(a => a.id === id)) throw new Error(`Unknown activity in the reply: ${id}`);
    if (scores[id]) throw new Error(`Activity scored twice: ${id}`);
    if (!Number.isInteger(score) || score < -2 || score > 2) throw new Error(`Invalid score for ${id}`);
    if (!reason?.trim()) throw new Error(`Missing reason for ${id}`);
    scores[id] = { score, reason: reason.trim(), warning: (warning ?? '').trim() };
  }
  const missing = activities.filter(a => !scores[a.id]).map(a => a.id);
  if (missing.length) throw new Error(`Activities not scored: ${missing.join(', ')}`);
  return scores;
}

/** Call Sonnet. A reply that is unusable is retried once; nothing is saved unless it passes every check. */
export async function scoreAll({ client, format, activities, criteria, family }) {
  let last;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const response = await client.beta.messages.parse({
        model: MODEL,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: SYSTEM,
        messages: [{ role: 'user', content: buildPrompt(activities, criteria, family) }],
        output_config: { effort: 'medium', format },
      });
      if (response.stop_reason !== 'end_turn') throw new Error(`Sonnet stopped early: ${response.stop_reason}`);
      return { model: response.model, scores: toScores(response.parsed_output, activities) };
    } catch (error) {
      // API errors (bad key, no credit, rate limit) are already retried by the SDK when that helps.
      if (error.status) throw error;
      last = error;
    }
  }
  throw last;
}

async function main() {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const { betaZodOutputFormat } = await import('@anthropic-ai/sdk/helpers/beta/zod');
  const { z } = await import('zod');
  const activities = load('activities.json');
  const criteria = parseCriteria(process.env.ISSUE_BODY, load('criteria.json'));
  const format = betaZodOutputFormat(z.object({
    scores: z.array(z.object({
      id: z.enum(activities.map(a => a.id)),
      score: z.union([z.literal(-2), z.literal(-1), z.literal(0), z.literal(1), z.literal(2)]),
      reason: z.string(),
      warning: z.string(),
    })),
  }));
  const { model, scores } = await scoreAll({
    client: new Anthropic(), format, activities, criteria, family: process.env.FAMILY_CONTEXT,
  });
  const result = { model, generatedAt: new Date().toISOString(), criteria, scores };
  writeFileSync(file('ai-scores.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(`Scored ${activities.length} activities with ${model}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exit(1); });
}
