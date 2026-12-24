/*
 * form.test.mjs: the rules of the "New project" form (js/project-form.js), and its copy on the server.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CRITERIA, TRIP_TYPES, criteriaFor, isDate, validateProject } from '../js/project-form.js';
import { source, target } from '../scripts/sync-function.mjs';

const TODAY = '2030-01-01';
const airport = { code: 'OLB', name: 'Olbia Airport', city: 'Olbia', lat: 40.9, lng: 9.52 };
/** A form filled in perfectly, which no human has ever managed at the first attempt. */
const good = (changes = {}) => ({
  name: ' Island  trip ', region: { label: 'Sardinia, Italy', country: 'Italy', lat: 40, lng: 9, radius: 150 },
  start: '2030-06-01', end: '2030-06-08', arrival: airport, departure: airport, terminals: { arrival: 'T1', departure: '' },
  tripType: 'family', voters: ['Ana', 'Ben', ''], adults: 2, children: [7], criteria: criteriaFor('family'), extraRatio: 100, ...changes,
});
const errorsOf = changes => Object.keys(validateProject(good(changes), TODAY).errors);

test('a complete form gives a clean project', () => {
  const { errors, value } = validateProject(good(), TODAY);
  assert.deepEqual(errors, {});
  assert.equal(value.name, 'Island trip');
  assert.equal(value.nights, 7);
  assert.deepEqual(value.voters, [{ id: 'p1', name: 'Ana' }, { id: 'p2', name: 'Ben' }]);
});

test('each required field is asked for, by name', () => {
  assert.deepEqual(Object.keys(validateProject({}, TODAY).errors).sort(),
    ['arrival', 'criteria', 'departure', 'destination', 'end', 'extraRatio', 'name', 'start', 'travellers', 'tripType', 'voters']);
  for (const junk of [null, 'text', [], 7]) assert.equal(validateProject(junk, TODAY).value, null);
});

test('dates must be real, in the future and 2 to 21 nights apart', () => {
  assert.equal(isDate('2030-02-30'), false);
  assert.deepEqual(errorsOf({ start: '2029-12-31' }), ['start']);
  for (const end of ['2030-05-01', '2030-06-01', '2030-06-02', '2030-06-23']) assert.deepEqual(errorsOf({ end }), ['end'], end);
  for (const end of ['2030-06-03', '2030-06-22']) assert.deepEqual(errorsOf({ end }), [], end);
});

test('one to six voters, all with different names', () => {
  assert.deepEqual(errorsOf({ voters: ['', ' '] }), ['voters']);
  assert.deepEqual(errorsOf({ voters: ['Ana', 'ana '] }), ['voters']);
  assert.deepEqual(errorsOf({ voters: [...'ABCDEFG'] }), ['voters']);
  assert.deepEqual(errorsOf({ voters: [...'ABCDEF'] }), []);
});

test('airports, travellers and the region have limits', () => {
  assert.deepEqual(errorsOf({ arrival: { ...airport, lat: -33, lng: 151 } }), ['arrival']);
  assert.deepEqual(errorsOf({ children: [null] }), ['travellers']);
  assert.deepEqual(errorsOf({ adults: 0 }), ['travellers']);
  assert.deepEqual(errorsOf({ region: { ...good().region, radius: 5000 } }), ['destination']);
  assert.deepEqual(errorsOf({ extraRatio: 301 }), ['extraRatio']);
});

test('every type of trip has valid criteria', () => {
  for (const type of Object.keys(TRIP_TYPES)) {
    assert.deepEqual(errorsOf({ tripType: type, criteria: criteriaFor(type) }), []);
    assert.ok(Object.keys(TRIP_TYPES[type].weights).every(k => k in CRITERIA));
  }
  assert.deepEqual(errorsOf({ criteria: { ...criteriaFor('family'), weights: { moon: 3 } } }), ['criteria']);
});

test('the server applies the same rules as the form', () => {
  assert.equal(readFileSync(target, 'utf8').replaceAll('\r\n', '\n'), source(), 'Run "npm run sync-function".');
});
