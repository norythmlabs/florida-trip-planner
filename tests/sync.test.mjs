/*
 * sync.test.mjs: checks the rules for sharing votes between computers.
 *
 * Only the decision logic in js/sync.js is tested here, because it is pure. Sign-in, uploads and
 * the rest need the real database or a browser, and are checked separately.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { plan, rowsOf } from '../js/sync.js';
import { blank } from '../js/store.js';

/** A device state with some votes, for building the rows. */
function device(p1 = {}, p2 = {}) {
  return { ...blank(), votes: { p1, p2 } };
}

/** The rows as the database would return them: the same shape as rowsOf(). */
const online = s => rowsOf(s);

test('the very first upload puts this device\'s rows online when nothing is there yet', () => {
  const mine = device({ gatorland: 2 });
  const p = plan(mine, null, {});
  assert.deepEqual(p.push.sort(), ['p1', 'p2', 'settings']);
  assert.deepEqual(p.take, []);
});

test('a device that has never synced takes the family\'s votes, and does not upload its own', () => {
  const theirs = device({ anhinga: -2 }, { gatorland: 1 });
  const p = plan(device({ kelly: 1 }), null, online(theirs));
  assert.deepEqual(p.push, []);
  assert.deepEqual(p.take.sort(), ['p1', 'p2', 'settings']);
  assert.deepEqual(p.next.votes.p1, { anhinga: -2 });
  assert.deepEqual(p.next.votes.p2, { gatorland: 1 });
});

test('a row changed on this device goes up, and the other rows come down', () => {
  const before = device({ gatorland: 2 }, { anhinga: 0 });
  const base = online(before);
  // This device changes the first parent's vote; the other parent's row changed online meanwhile.
  const here = device({ gatorland: 2, anhinga: 1 }, { anhinga: 0 });
  const remote = { ...base, p2: { name: 'Moon', votes: { anhinga: -1 } } };
  const p = plan(here, base, remote);
  assert.deepEqual(p.push, ['p1']);
  assert.deepEqual(p.take.sort(), ['p2', 'settings']);
  assert.deepEqual(p.next.votes.p2, { anhinga: -1 }, 'the other parent\'s change arrives');
  assert.deepEqual(p.next.votes.p1, { gatorland: 2, anhinga: 1 }, 'this device\'s own change is kept');
});

test('a removed vote counts as a change, so it is uploaded', () => {
  const base = online(device({ gatorland: 2 }));
  const p = plan(device({}), base, online(device({ gatorland: 2 })));
  assert.deepEqual(p.push, ['p1']);
});

test('two parents on two devices never overwrite each other', () => {
  const base = online(device({ gatorland: 2 }, { gatorland: 0 }));
  // Each device changes only its own parent's row.
  const deviceOne = plan(device({ gatorland: 1 }, { gatorland: 0 }), base, base);
  const deviceTwo = plan(device({ gatorland: 2 }, { gatorland: -1 }), base, base);
  assert.deepEqual(deviceOne.push, ['p1']);
  assert.deepEqual(deviceTwo.push, ['p2']);
});

test('settings changed on this device are uploaded as one row', () => {
  const base = online(device());
  const here = { ...device(), threshold: 80 };
  const p = plan(here, base, base);
  assert.deepEqual(p.push, ['settings']);
});

test('odd data from the database is cleaned before it reaches the page', () => {
  const junk = {
    p1: { name: '   ', votes: { gatorland: 9, anhinga: 1, alligator: 'no' } },
    p2: { name: 'Moon', votes: 'nonsense' },
    settings: { criteria: { weights: { city: 99 } }, threshold: 3, startDate: 'someday' },
  };
  const p = plan(device(), online(device()), junk);
  assert.equal(p.next.names.p1, 'Parent 1', 'a blank name falls back to the default');
  assert.deepEqual(p.next.votes.p1, { anhinga: 1 }, 'votes outside -2..2 and non-numbers are dropped');
  assert.deepEqual(p.next.votes.p2, {}, 'votes that are not an object are dropped');
  assert.equal(p.next.criteria, null, 'broken criteria are ignored');
  assert.equal(p.next.threshold, 90, 'an out-of-range threshold falls back to the default');
  assert.equal(p.next.startDate, '', 'a bad date is dropped');
});
