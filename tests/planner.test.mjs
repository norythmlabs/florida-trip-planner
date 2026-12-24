import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { averageLevel, bestPlans, buildPlan, combine, describePlans, driveTimes, isEligible, nightSplits, recommend, routes } from '../js/planner.js';

const load = f => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url)));
const places = load('places.json');
const activities = load('activities.json');
const t = driveTimes(places.edges);

// Repeatable pseudo-random votes.
function votes(seed) {
  let x = seed;
  const next = () => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor(x / 2147483648 * 5) - 2; };
  return activities.map(a => combine(a, { ai: next(), p1: next(), p2: next() }));
}

function checkRules(plan) {
  const { limits, airport } = places;
  assert.equal(plan.nights.reduce((a, b) => a + b, 0), places.nights);
  assert.ok(plan.nights.every(n => n >= limits.minNights));
  assert.equal(plan.days.length, places.nights + 1);
  assert.equal(new Set(plan.route).size, plan.route.length);
  assert.ok(t[airport][plan.route[0]] <= limits.airport);
  assert.ok(t[plan.route.at(-1)][airport] <= limits.airport);
  assert.equal(plan.days.filter(d => d.kind === 'rest').length, 1);
  for (const d of plan.days) {
    assert.ok(d.drive <= (d.kind === 'move' ? limits.transfer : limits.dayTrip), `${d.kind} ${d.drive}`);
    assert.ok(d.items.filter(a => a.type === 'main').length <= (d.kind === 'full' ? 1 : 0));
    assert.ok(d.items.length <= (d.kind === 'full' ? 2 : d.kind === 'move' ? 1 : 0));
    if (d.items.some(a => a.fullDay)) assert.equal(d.items.length, 1);
  }
  const ids = plan.chosen.map(a => a.id);
  assert.equal(new Set(ids).size, ids.length, 'no duplicates');
  assert.ok(plan.chosen.every(isEligible));
}

test('three opinions count equally', () => {
  assert.equal(combine({}, { ai: 2, p1: 1, p2: 0 }).score, 1);
  assert.equal(combine({}, { ai: 0, p1: 2, p2: 1 }).score, 1);
});

test('missing opinions are left out and flagged', () => {
  const c = combine({}, { ai: undefined, p1: 2, p2: 1 });
  assert.equal(c.score, 1.5);
  assert.equal(c.complete, false);
  assert.equal(isEligible(combine({}, {})), false);
});

test('a parent can veto, the AI cannot', () => {
  assert.equal(isEligible(combine({}, { ai: 2, p1: -2, p2: 2 })), false);
  assert.equal(isEligible(combine({}, { ai: 2, p1: 2, p2: -2 })), false);
  assert.equal(isEligible(combine({}, { ai: -2, p1: 2, p2: 2 })), true);
});

test('an average is rounded to the nearest level, the same way for likes and dislikes', () => {
  // The Compare page takes its colours from this: 1 and 2 green, 0 orange, -1 and -2 red.
  const third = combine({}, { ai: 1, p1: 0, p2: 0 }).score;
  for (const [score, level] of [[2, 2], [5 / 3, 2], [1, 1], [0.5, 1], [third, 0], [0, 0], [-0.5, -1], [-2 / 3, -1], [-2, -2]]) {
    assert.ok(averageLevel(score) === level, `${score} gives ${averageLevel(score)}`);
  }
  assert.equal(averageLevel(null), undefined);
  assert.equal(averageLevel(undefined), undefined);
});

test('night splits respect the minimum', () => {
  assert.equal(nightSplits(11, 1, 2).length, 1);
  assert.equal(nightSplits(11, 5, 2).length, 5);
  assert.deepEqual(nightSplits(3, 2, 2), []);
});

test('routes never exceed the transfer limit', () => {
  const all = routes(places, t);
  assert.ok(all.length > 100);
  for (const r of all) for (let i = 1; i < r.length; i++) assert.ok(t[r[i - 1]][r[i]] <= 240);
});

test('every best plan obeys the rules for varied votes', () => {
  for (const seed of [1, 7, 42]) {
    const plans = bestPlans(votes(seed), places);
    assert.equal(plans.length, 5);
    plans.forEach(checkRules);
  }
});

test('the assignment is as good as trying every combination on a small case', () => {
  const pool = votes(5).filter(isEligible).filter(a => a.type === 'main').slice(0, 7).sort((a, b) => b.score - a.score);
  const route = ['miami', 'key-largo'];
  const plan = buildPlan(route, [2, 9], pool, { ...places, nights: 11 }, t);
  const cap = { miami: 1, 'key-largo': 8 };
  let best = 0;
  const walk = (i, left, sum) => {
    if (i === pool.length) { best = Math.max(best, sum); return; }
    walk(i + 1, left, sum);
    for (const b of route) if (left[b] && 2 * t[b][pool[i].place] <= 120) walk(i + 1, { ...left, [b]: left[b] - 1 }, sum + pool[i].score);
  };
  walk(0, cap, 0);
  assert.ok(Math.abs(plan.value - best) < 1e-9, `${plan.value} vs ${best}`);
});

test('recommends the fewest hotels that reach the threshold', () => {
  const p = (n, value) => ({ route: Array(n).fill('x'), value });
  const plans = [p(1, 10), p(2, 18.5), p(3, 20)];
  assert.equal(recommend(plans, 0.9).route.length, 2);
  assert.equal(recommend(plans, 1).route.length, 3);
  assert.equal(recommend(plans, 0.5).route.length, 1);
  assert.equal(recommend([], 0.9), null);
});

test('no plan when nothing is liked', () => {
  assert.deepEqual(bestPlans(activities.map(a => combine(a, { p1: -1 })), places), []);
});

/** A trip with only what describePlans() looks at: hotels, score, number of activities and driving. */
const trip = (hotels, value, activities, drive) => ({ route: Array(hotels).fill('x'), value, chosen: Array(activities).fill({}), drive });

test('the hotel options are explained in words, compared with the recommended trip', () => {
  // The real Florida example that nobody could read as a table.
  const plans = [trip(1, 51, 9, 525), trip(2, 64, 11, 735), trip(3, 100, 14, 1045), trip(4, 97, 14, 750), trip(5, 92, 13, 795)];
  const out = describePlans(plans, recommend(plans));
  assert.deepEqual(out.map(o => o.plan.route.length), [3, 1, 2, 4, 5], 'the recommended trip comes first');
  assert.deepEqual(out.filter(o => o.recommended).length, 1);
  assert.equal(out[0].match, 'The best match for your votes');
  assert.deepEqual(out[1].facts, ['5 fewer activities', 'About 8h30 less driving', '2 fewer hotel moves']);
  assert.equal(out[1].match, 'Misses many favourites');
  assert.deepEqual(out[3].facts, ['Same number of activities', 'About 5h less driving', '1 more hotel move']);
  assert.equal(out[3].match, 'Almost as good a match as the best trip');
  assert.equal(out[4].facts[0], '1 fewer activity');
  assert.deepEqual(out.filter(o => o.lessDriving).map(o => o.plan.route.length), [4], 'a poor match never gets the label');
});

test('one option, or two that drive the same, are described without odd wording', () => {
  const only = trip(2, 10, 5, 300);
  assert.deepEqual(describePlans([only], only).map(o => [o.recommended, o.lessDriving, o.facts]), [[true, false, []]]);
  const other = trip(3, 10, 6, 320);
  const [, second] = describePlans([only, other], only);
  assert.deepEqual(second.facts, ['1 more activity', 'About the same driving', '1 more hotel move']);
});

test('any number of voters: each counts once, and each can veto', () => {
  const all = { ai: -1, p1: 2, p2: 2, p3: 2, p4: 2, p5: 2 };
  assert.equal(combine({}, all).score, 1.5);
  assert.equal(isEligible(combine({}, { ...all, p5: -2 })), false);
  assert.equal(combine({}, { ai: 1, p1: 2 }).score, 1.5);
});

test('short and long trips, and leaving from another airport', () => {
  const rated = votes(5);
  for (const nights of [2, 3, 5, 21]) {
    const plans = bestPlans(rated, { ...places, nights }, t);
    assert.ok(plans.length && plans[0].chosen.length, `${nights} nights`);
    assert.equal(plans[0].nights.reduce((a, b) => a + b), nights);
  }
  // Marathon stands in for a second airport: the last hotel must be close to it, not to Miami.
  const [best] = bestPlans(rated, { ...places, departureAirport: 'marathon' }, t);
  assert.ok(t[best.route.at(-1)].marathon <= places.limits.airport);
  assert.ok(t[places.airport][best.route[0]] <= places.limits.airport);
});
