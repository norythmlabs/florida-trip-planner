import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCriteria, scoreAll, toScores } from '../scripts/score.mjs';

const load = f => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url)));
const activities = load('activities.json');
const defaults = load('criteria.json');
const good = () => ({ scores: activities.map(a => ({ id: a.id, score: 1, reason: 'Fits.', warning: '' })) });
const issue = c => 'Hello\n\n```json\n' + JSON.stringify(c) + '\n```\n';

const client = replies => {
  const calls = [];
  return { calls, beta: { messages: { parse: async req => {
    calls.push(req);
    const r = replies.shift();
    if (r instanceof Error) throw r;
    return { model: 'claude-sonnet-5-6', stop_reason: 'end_turn', ...r };
  } } } };
};
const run = c => scoreAll({ client: c, format: {}, activities, criteria: defaults, family: '' });

test('criteria survive the trip through an issue', () => {
  const c = { ...defaults, custom: [{ label: 'Dolphins', weight: 3 }] };
  assert.deepEqual(parseCriteria(issue(c), defaults), c);
});

test('invalid criteria are refused', () => {
  assert.throws(() => parseCriteria('nothing here', defaults));
  assert.throws(() => parseCriteria(issue({ ...defaults, weights: { ...defaults.weights, keys: 9 } }), defaults));
  assert.throws(() => parseCriteria(issue({ ...defaults, custom: [{ label: 'x'.repeat(61), weight: 1 }] }), defaults));
  assert.throws(() => parseCriteria(issue({ ...defaults, maxQueue: 'none' }), defaults));
});

test('missing, repeated or unknown activities are refused', () => {
  const short = good(); short.scores.pop();
  const twice = good(); twice.scores.push(twice.scores[0]);
  const odd = good(); odd.scores[0].id = 'moon';
  for (const o of [short, twice, odd, null]) assert.throws(() => toScores(o, activities));
});

test('a good reply is accepted, from Sonnet', async () => {
  const c = client([{ parsed_output: good() }]);
  const r = await run(c);
  assert.equal(Object.keys(r.scores).length, activities.length);
  assert.equal(c.calls[0].model, 'claude-sonnet-5-6');
});

test('an unusable reply is retried once', async () => {
  const c = client([{ stop_reason: 'schema_enforcement_failed', parsed_output: null }, { parsed_output: good() }]);
  await run(c);
  assert.equal(c.calls.length, 2);
});

test('repeated refusals and API errors fail', async () => {
  await assert.rejects(run(client([{ stop_reason: 'refusal' }, { stop_reason: 'refusal' }])), /refusal/);
  const c = client([Object.assign(new Error('bad key'), { status: 401 })]);
  await assert.rejects(run(c), /bad key/);
  assert.equal(c.calls.length, 1);
});
