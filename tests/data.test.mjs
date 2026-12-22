import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { driveTimes } from '../js/planner.js';

const load = f => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url)));
const activities = load('activities.json');
const places = load('places.json');
const criteria = load('criteria.json');
const t = driveTimes(places.edges);

test('the catalogue has 36 unique, complete activities', () => {
  assert.equal(activities.length, 36);
  assert.equal(new Set(activities.map(a => a.id)).size, 36);
  for (const a of activities) {
    assert.ok(['main', 'light'].includes(a.type), a.id);
    assert.ok(['low', 'medium', 'high'].includes(a.queue), a.id);
    assert.ok(['none', 'mild', 'high'].includes(a.thrill), a.id);
    assert.ok(['official', 'third-party', 'estimate'].includes(a.costBasis), a.id);
    assert.ok(a.name && a.description && a.tip && a.checked && a.cost >= 0 && a.hours > 0, a.id);
    assert.match(a.url, /^https:\/\//);
    assert.ok(a.tags.length && a.tags.every(x => x in criteria.weights), a.id);
  }
});

test('all six areas and every default criterion are covered', () => {
  assert.equal(new Set(activities.map(a => a.area)).size, 6);
  for (const c of Object.keys(criteria.weights)) assert.ok(activities.some(a => a.tags.includes(c)), c);
});

test('every place is connected and every activity is within reach of a hotel area', () => {
  for (const a of activities) {
    assert.ok(t[a.place], a.place);
    assert.ok(Object.keys(places.bases).some(b => 2 * t[b][a.place] <= places.limits.dayTrip), a.id);
  }
  for (const a of Object.keys(t)) for (const b of Object.keys(t)) assert.ok(Number.isFinite(t[a][b]));
});
