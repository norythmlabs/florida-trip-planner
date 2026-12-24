/*
 * sync.test.mjs: checks the rules for sharing a trip between computers.
 *
 * Only the decision logic in js/sync.js is tested here, because it is pure. Sign-in, uploads and the
 * rest need the real database or a browser, and are checked separately.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { plan, rowsOf } from '../js/sync.js';
import { blank } from '../js/store.js';

/** A device state with some votes, for building the parts. */
function device(p1 = {}, p2 = {}) {
  return { ...blank(), votes: { p1, p2 } };
}

/** The parts as the database would return them: the same shape as rowsOf(), with every voter present. */
const online = s => rowsOf(s);

test('the very first upload puts this device\'s parts online when nothing is there yet', () => {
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
  assert.deepEqual(p.next.votes.p1, { anhinga: -2 }, 'this device\'s own vote is replaced');
  assert.deepEqual(p.next.votes.p2, { gatorland: 1 });
});

test('a voter with no votes online, on a first sync, keeps this device\'s votes and uploads them', () => {
  const online_ = { settings: online(device()).settings, p1: { gatorland: 2 } };
  const p = plan(device({}, { anhinga: 1 }), null, online_);
  assert.deepEqual(p.push, ['p2']);
  assert.deepEqual(p.take.sort(), ['p1', 'settings']);
});

test('a part changed on this device goes up, and the other parts come down', () => {
  const before = device({ gatorland: 2 }, { anhinga: 0 });
  const base = online(before);
  // This device changes the first parent's vote; the other parent's part changed online meanwhile.
  const here = device({ gatorland: 2, anhinga: 1 }, { anhinga: 0 });
  const remote = { ...base, p2: { anhinga: -1 } };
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

test('votes deleted online stay deleted here, and are not uploaded again', () => {
  // The other device removed every vote of the first parent. This device still holds the old ones,
  // but has not changed them, so it must take the empty set. Uploading would bring them back.
  const base = online(device({ gatorland: 2 }));
  const remote = { ...base, p1: {} };
  const p = plan(device({ gatorland: 2 }), base, remote);
  assert.deepEqual(p.push, []);
  assert.deepEqual(p.next.votes.p1, {});
});

test('two parents on two devices never overwrite each other', () => {
  const base = online(device({ gatorland: 2 }, { gatorland: 0 }));
  // Each device changes only its own parent's votes.
  const deviceOne = plan(device({ gatorland: 1 }, { gatorland: 0 }), base, base);
  const deviceTwo = plan(device({ gatorland: 2 }, { gatorland: -1 }), base, base);
  assert.deepEqual(deviceOne.push, ['p1']);
  assert.deepEqual(deviceTwo.push, ['p2']);
});

test('settings changed on this device are uploaded as one part', () => {
  const base = online(device());
  const here = { ...device(), threshold: 80 };
  const p = plan(here, base, base);
  assert.deepEqual(p.push, ['settings']);
});

test('a missing settings row is uploaded again, even when nothing changed here', () => {
  const base = online(device());
  const p = plan(device(), base, { p1: {}, p2: {} });
  assert.deepEqual(p.push, ['settings']);
});

test('the names are kept in the settings part, one per parent', () => {
  const s = { ...device(), names: { p1: 'Ana', p2: 'Ben' } };
  assert.deepEqual(rowsOf(s).settings.voters, [{ id: 'p1', name: 'Ana' }, { id: 'p2', name: 'Ben' }]);
});

test('odd data from the database is cleaned before it reaches the page', () => {
  const junk = {
    settings: {
      voters: [{ id: 'p1', name: '   ' }, { id: 'p2', name: 'Moon' }, { id: 'intruder', name: 'Eve' }],
      criteria: { weights: { city: 99 } },
      threshold: 3,
      startDate: 'someday',
    },
    p1: { gatorland: 9, anhinga: 1, alligator: 'no' },
    p2: 'nonsense',
  };
  const p = plan(device(), online(device()), junk);
  assert.equal(p.next.names.p1, 'Voter 1', 'a blank name falls back to the default');
  assert.equal(p.next.names.p2, 'Moon');
  assert.deepEqual(p.next.votes.p1, { anhinga: 1 }, 'votes outside -2..2 and non-numbers are dropped');
  assert.deepEqual(p.next.votes.p2, {}, 'a votes part that is not an object is dropped');
  assert.equal(p.next.criteria, null, 'broken criteria are ignored');
  assert.equal(p.next.threshold, 90, 'an out-of-range threshold falls back to the default');
  assert.equal(p.next.startDate, '', 'a bad date is dropped');
});

test('a trip with four voters syncs four votes parts', () => {
  const voters = ['Ana', 'Ben', 'Cleo', 'Dan'].map((name, i) => ({ id: `p${i + 1}`, name }));
  const remote = { settings: { ...online(device()).settings, voters }, p3: { reef: 2 } };
  const { next } = plan(blank(), null, remote);
  assert.deepEqual(Object.keys(next.votes), ['p1', 'p2', 'p3', 'p4']);
  assert.equal(next.names.p4, 'Dan');
  assert.deepEqual(next.votes.p3, { reef: 2 });
});
