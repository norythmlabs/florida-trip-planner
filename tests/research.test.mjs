/*
 * research.test.mjs: the server function, from an empty project to a scored trip.
 *
 * The database, Claude and the map service are replaced by small stand-ins, so the tests are free,
 * fast, and work on an aeroplane. The real services are checked by hand.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createClaude } from '../supabase/functions/research/claude.js';
import { createMaps } from '../supabase/functions/research/maps.js';
import { toScores } from '../supabase/functions/research/scoring.js';
import { coreOf, createResearch, edgesOf, filterSites, nameMatch, slug, travellersText, wantedSites } from '../supabase/functions/research/steps.js';
import { criteriaFor } from '../js/project-form.js';
import { bestPlans, combine, driveTimes } from '../js/planner.js';

// These tests make steps fail on purpose. The log would look alarming and mean nothing.
console.error = () => {};

const ID = '11111111-2222-4333-8444-555555555555';
const NOW = Date.parse('2030-01-01T12:00:00Z');
const airport = { code: 'OLB', name: 'Olbia Airport', city: 'Olbia', lat: 40.9, lng: 9.5 };
const input = {
  name: 'Test trip', region: { label: 'Sardinia, Italy', country: 'Italy', lat: 40.5, lng: 9.4, radius: 150 },
  start: '2030-06-01', end: '2030-06-08', arrival: airport, departure: airport, terminals: {}, tripType: 'family',
  voters: ['Ana', 'Ben'], adults: 2, children: [7], criteria: criteriaFor('family'), extraRatio: 100,
};
const area = { North: [40.9, 9.4], South: [40.3, 9.5] };
const site = (name, more = {}) => ({
  name, town: 'Town', url: `https://example.com/${slug(name, new Set(), 'x')}`, status: 'open', type: 'main', full_day: false, hours: 3, cost: 20,
  cost_basis: 'official', tags: ['nature'], queue: 'low', thrill: 'none', book: false, description: 'Nice.', tip: 'Go early.', ...more,
});

function fakeDb() {
  const t = { projects: {}, jobs: {}, activities: {}, places: {} };
  return { t,
    getProject: async id => structuredClone(t.projects[id] ?? null),
    insertProject: async row => { t.projects[row.id] ??= { end_date: '2030-06-08', ...row }; },
    updateProject: async (id, f) => { Object.assign(t.projects[id], f); },
    getJob: async id => structuredClone(t.jobs[id] ?? null),
    insertJob: async row => { t.jobs[row.project_id] ??= { state: {}, usage: {}, error: null, lease_until: null, progress: '', ...row }; },
    replaceJob: async row => { t.jobs[row.project_id] = { usage: {}, ...t.jobs[row.project_id], ...row }; },
    // Through JSON, like the real database: Infinity and undefined do not survive the journey.
    saveJob: async (id, f) => { Object.assign(t.jobs[id], JSON.parse(JSON.stringify(f))); },
    claimJob: async (id, now, ms) => {
      const j = t.jobs[id];
      if (!j || j.step === 'done' || j.error || (j.lease_until && Date.parse(j.lease_until) >= now)) return null;
      j.lease_until = new Date(now + ms).toISOString();
      return structuredClone(j);
    },
    getActivities: async id => t.activities[id].filter(a => !a.removed),
    saveTrip: async (id, data, ai, rows) => { t.places[id] = JSON.parse(JSON.stringify({ data, ai })); t.activities[id] = rows; },
    saveScores: async (id, ai, scores) => { t.places[id].ai = ai; for (const a of t.activities[id]) if (scores[a.id]) a.ai = scores[a.id]; },
  };
}

/** Straight roads everywhere: one degree is 100 minutes. Italian drivers may disagree. */
const fakeMaps = () => ({
  searches: [],
  async search(text, { near } = {}) {
    this.searches.push(text);
    const name = text.split(',')[0];
    if (/Atlantis/.test(name)) return [];
    if (/Faraway/.test(name)) return [{ name, label: name, country: '', kind: 'tourism', lat: 48, lng: 2 }];
    if (area[name]) return [{ name, label: name, country: 'Italy', kind: 'place', lat: area[name][0], lng: area[name][1] }];
    const n = [...name].reduce((s, c) => (s * 31 + c.charCodeAt(0)) % 997, 7);
    return [{ name, label: name, country: 'Italy', kind: 'highway', lat: near.lat, lng: near.lng },
      { name, label: name, country: 'Italy', kind: 'tourism', lat: near.lat + n / 5000, lng: near.lng + (n % 89) / 1000 }];
  },
  matrix: async pts => pts.map(a => pts.map(b => Math.hypot(a.lat - b.lat, a.lng - b.lng) * 100)),
});

/** A Claude that answers by looking at the shape it is asked for. */
function fakeClaude(sitesFor = a => Array.from({ length: 10 }, (_, i) => site(`${a} sight ${i}`, { type: i % 2 ? 'light' : 'main' }))) {
  return { asked: [], async ask(q, usage, check) {
    const kind = q.schema.required[0];
    this.asked.push({ kind, ...q });
    if (this.fail) { const e = this.fail; this.fail = null; throw e; }
    usage.output += 10;
    if (kind === 'areas') return { result: check({ areas: [{ name: 'North', town: 'North' }, { name: 'South', town: 'South' }] }), urls: [] };
    if (kind === 'sites') {
      const sites = sitesFor(/Area to research: (\w+)/.exec(q.prompt)[1]);
      return { result: check({ sites }), urls: sites.map(s => s.url) };
    }
    return { result: check({ scores: q.schema.properties.scores.items.properties.id.enum.map(id => ({ id, score: 1, reason: 'Fits.', warning: '' })) }), urls: [] };
  } };
}

function setup(sitesFor) {
  const db = fakeDb(), maps = fakeMaps(), claude = fakeClaude(sitesFor);
  let clock = NOW;
  return { db, maps, claude, later: ms => { clock += ms; }, r: createResearch({ db, maps, claude, now: () => clock }) };
}
/** Run every step, as the function does by calling itself. */
async function runAll(r) { let n = 1; while (await r.run(ID)) if (++n > 20) throw new Error('It never ends.'); return n; }

test('a new project becomes a scored trip that the planner can use', async () => {
  const { db, r } = setup();
  await r.create(ID, input);
  assert.equal(db.t.projects[ID].status, 'researching');
  assert.equal(await runAll(r), 5, 'areas, two times sites, locate, score');
  const { data, ai } = db.t.places[ID];
  assert.equal(db.t.projects[ID].status, 'ready');
  assert.equal(db.t.jobs[ID].step, 'done');
  assert.deepEqual(data.bases, { north: 'North', south: 'South' });
  assert.equal(ai.criteria.weights.play, 5);
  const rows = db.t.activities[ID];
  assert.ok(rows.length >= 10 && rows.length <= wantedSites(7, 100));
  assert.ok(rows.every(x => /^[\w-]+$/.test(x.id) && x.ai.score === 1 && x.data.url.startsWith('https://') && Number.isFinite(x.data.lat)));

  const [best] = bestPlans(rows.map(x => combine(x.data, { ai: 1, p1: 2, p2: 1 })), data, driveTimes(data.edges));
  assert.equal(best.nights.reduce((a, b) => a + b), 7);
  assert.ok(best.chosen.length >= 5);
});

test('a failed step keeps the finished work, and "Try again" continues from there', async () => {
  const { db, claude, r } = setup();
  await r.create(ID, input);
  await r.run(ID); await r.run(ID);
  claude.fail = Object.assign(new Error('busy'), { claude: true, status: 529 });
  assert.equal(await r.run(ID), false);
  assert.equal(db.t.projects[ID].status, 'failed');
  assert.match(db.t.jobs[ID].error, /too busy/);
  assert.equal(await r.run(ID), false, 'a failed job waits for "Try again"');
  await r.resume(ID);
  await runAll(r);
  assert.equal(db.t.projects[ID].status, 'ready');
  assert.equal(claude.asked.filter(q => q.kind === 'areas').length, 1);
  assert.equal(claude.asked.filter(q => q.kind === 'sites').length, 3, 'one per area, and the failed one again');
});

test('two runs at the same time do not pay twice, and a dead run can be replaced', async () => {
  const { claude, r, db, later } = setup();
  await r.create(ID, input);
  await r.create(ID, { ...input, name: 'Second click' });
  assert.equal(db.t.projects[ID].name, 'Test trip');
  await Promise.all([r.run(ID), r.run(ID)]);
  assert.equal(claude.asked.length, 1);
  db.t.jobs[ID].lease_until = new Date(NOW + 60_000).toISOString();
  await assert.rejects(r.resume(ID), /still running/);
  later(11 * 60_000);
  await r.resume(ID);
  assert.equal(await r.run(ID), true);
});

test('too few places: a clear message, and the next try searches again', async () => {
  const { db, r, claude } = setup(a => [site(`${a} Atlantis`), site(`${a} Faraway`), site(`${a} real`)]);
  await r.create(ID, input);
  await runAll(r);
  assert.match(db.t.jobs[ID].error, /Only 2 suitable places/);
  assert.equal(db.t.jobs[ID].step, 'sites');
  await r.resume(ID);
  await r.run(ID);
  assert.match(claude.asked.at(-1).prompt, /do not repeat them:\nNorth Atlantis/);
});

test('refreshing the scores changes only the scores, and a failure leaves the trip alone', async () => {
  const { db, r, claude } = setup();
  await r.create(ID, input);
  await runAll(r);
  const before = db.t.activities[ID].map(a => a.id);
  db.t.projects[ID].criteria = { ...criteriaFor('family'), custom: [{ label: 'Dolphins', weight: 5 }] };
  await r.rescore(ID);
  claude.fail = Object.assign(new Error('x'), { claude: true });
  await r.run(ID);
  assert.equal(db.t.projects[ID].status, 'ready');
  assert.ok(db.t.jobs[ID].error);
  await assert.rejects(r.resume(ID), /nothing to continue/);
  await r.rescore(ID);
  assert.equal(await r.run(ID), false);
  assert.equal(db.t.jobs[ID].step, 'done');
  assert.match(claude.asked.at(-1).prompt, /Dolphins/);
  assert.deepEqual(db.t.activities[ID].map(a => a.id), before);
});

test('the server refuses a bad form and a bad id', async () => {
  const { db, r } = setup();
  await assert.rejects(r.create(ID, { ...input, name: '' }), e => e.friendly && Boolean(e.errors.name));
  await assert.rejects(r.create("x' or 1=1", input), e => e.friendly);
  assert.deepEqual(db.t.projects, {});
});

test('sites need a link from the search results, and must not be closed or repeated', () => {
  const urls = ['https://www.park.it/en/visit/', 'https://museum.it/', 'http://old.it/'];
  const kept = filterSites([
    site('Park', { url: 'https://park.it/en/visit' }),
    site('Museum', { url: 'https://museum.it/invented/page', status: 'unsure' }),
    site('Invented', { url: 'https://nowhere.example/' }), site('Not secure', { url: 'http://old.it/' }),
    site('Shut', { url: 'https://museum.it/', status: 'closed' }), site('PÁRK', { url: 'https://park.it/en/visit' }),
    site('Known already', { url: 'https://museum.it/' }), site('No link', { url: 'none' }), null,
  ], urls, [{ name: 'Known Already' }], ['nature']);
  assert.deepEqual(kept.map(s => [s.name, s.url]), [['Park', urls[0]], ['Museum', urls[1]]]);
  assert.match(kept[1].tip, /^Check that it is open/);
});

test('a map result must have the right name', () => {
  // All of these come from real answers of the map service.
  for (const [wanted, found] of [['Pena Palace', 'Pena National Palace'], ['Spiaggia La Pelosa', 'La Pelosa'], ['Grotte di Nettuno', 'Grotta di Nettuno'],
    ['Cabo da Roca', 'Cabo da Roca Lighthouse'], ['National Tile Museum', 'National Ceramic Tile Museum'], ['Tiscali', 'Tiscali'], ['清水寺', '清水寺']]) assert.ok(nameMatch(wanted, found) > 0, wanted);
  for (const [wanted, found] of [['Isola di Caprera', 'Isola Bocca di Porto'], ['Spiaggia La Pelosa', 'Spiaggia La Frana'], ['Aquafantasy Water Park', 'Water Gardens'],
    ['Pena Palace', 'Monserrate Palace'], ['Museum', '']]) assert.equal(nameMatch(wanted, found), 0, wanted);
  assert.ok(nameMatch('Pena Palace', 'Pena Palace') > nameMatch('Pena Palace', 'Viewpoint of Pena Palace'));
});

test('the distinctive part of a name, unless that is only the town', () => {
  assert.equal(coreOf('Spiaggia di Pittulongu', 'Olbia'), 'Pittulongu');
  assert.equal(coreOf('Spiaggia La Cinta', 'San Teodoro'), 'La Cinta');
  assert.equal(coreOf('Oasi di Biderosa', 'Orosei'), 'Biderosa');
  assert.equal(coreOf('Stagno di San Teodoro', 'San Teodoro'), '');
  assert.equal(coreOf('Museum', 'Olbia'), '');
});

test('small helpers', () => {
  const taken = new Set(['arrival']);
  assert.equal(slug('Château d’If!', taken, 'site-1'), 'chateau-dif');
  assert.equal(slug('Chateau dIf', taken, 'site-2'), 'chateau-dif-2');
  assert.equal(slug('東京', taken, 'site-3'), 'site-3');
  assert.equal(wantedSites(2, 0), 3);
  assert.equal(wantedSites(21, 300), 60);
  assert.deepEqual(edgesOf(['a', 'b', 'c'], [[0, 10, null], [20, 0, 5], [null, 5, 0]]), [['a', 'b', 25], ['b', 'c', 10]]);
  assert.equal(travellersText({ adults: 2, children: [null, null, null] }), '2 adults and 3 children');
  assert.equal(travellersText({ adults: 1, children: [4] }), '1 adult and 1 child (age 4)');
});

test('scores: missing, repeated or unknown activities are refused', () => {
  const list = [{ id: 'a' }, { id: 'b' }];
  const row = (id, score = 1) => ({ id, score, reason: 'Fits.', warning: '' });
  assert.deepEqual(Object.keys(toScores({ scores: [row('a'), row('b')] }, list)), ['a', 'b']);
  for (const scores of [undefined, [row('a')], [row('a'), row('a'), row('b')], [row('a'), row('moon')], [row('a'), row('b', 3)]]) {
    assert.throws(() => toScores({ scores }, list));
  }
});

/** An Anthropic client that gives prepared answers. */
function client(...replies) {
  const calls = [];
  return { calls, beta: { messages: { stream: req => ({ finalMessage: async () => {
    calls.push(structuredClone(req));
    const r = replies.shift();
    if (r instanceof Error) throw r;
    return { stop_reason: 'end_turn', usage: { input_tokens: 5, output_tokens: 2 }, content: [], ...r };
  } }) } } };
}
const words = text => ({ type: 'text', text });
const question = { system: 's', prompt: 'p', schema: {}, searches: 3, maxTokens: 100, effort: 'low' };
const usage = () => ({ input: 0, output: 0, searches: 0 });

test('Claude: a paused search is continued, and links come from the search results', async () => {
  const c = client(
    { stop_reason: 'pause_turn', content: [words('Let me look.'), { type: 'web_search_tool_result', content: [{ url: 'https://a.it' }] }] },
    { content: [{ type: 'web_search_tool_result', content: { error_code: 'unavailable' } }, words('Done:'), words('{"ok":1}')] });
  const u = usage();
  assert.deepEqual(await createClaude(c).ask(question, u), { result: { ok: 1 }, urls: ['https://a.it'] });
  assert.equal(u.input, 10);
  assert.equal(c.calls[1].messages.at(-1).role, 'assistant');
  assert.equal(c.calls[0].model, 'claude-sonnet-5-6');
});

test('Claude: an unusable answer is retried once, an API error is not', async () => {
  const ok = { content: [words('{"ok":1}')] };
  assert.ok(await createClaude(client({ stop_reason: 'schema_enforcement_failed' }, ok)).ask(question, usage()));
  assert.ok(await createClaude(client({ content: [words('{"ok":')] }, ok)).ask(question, usage()));
  await assert.rejects(createClaude(client({ stop_reason: 'refusal' }, { stop_reason: 'refusal' })).ask(question, usage()), /refusal/);
  const c = client(Object.assign(new Error('bad key'), { status: 401 }), ok);
  await assert.rejects(createClaude(c).ask(question, usage()), e => e.claude && e.status === 401);
  assert.equal(c.calls.length, 1);
});

test('maps: when the service says "too fast", the request waits and is asked again', async () => {
  let n = 0;
  const maps = createMaps({ key: 'k', gap: 0, pause: 5, fetch: async () => (++n < 4 ? new Response('', { status: 429 }) : Response.json({ features: [] })) });
  assert.deepEqual(await maps.search('x'), []);
  assert.equal(n, 4);
  // But not for ever: when the day's limit is used up, waiting does not help.
  await assert.rejects(createMaps({ key: 'k', gap: 0, pause: 1, fetch: async () => new Response('', { status: 429 }) }).search('x'), e => e.map && e.status === 429);
});

test('a long list of places is looked up in several runs, each place once', async () => {
  const { db, r, maps } = setup(a => Array.from({ length: 15 }, (_, i) => site(`${a} sight ${i}`)));
  await r.create(ID, { ...input, end: '2030-06-20', extraRatio: 300 });
  assert.equal(await runAll(r), 6, 'locate takes two runs for 30 places');
  assert.equal(db.t.projects[ID].status, 'ready');
  const asked = maps.searches.filter(s => /sight/.test(s));
  assert.equal(new Set(asked).size, asked.length);
});

test('maps: large tables are split, and missing roads stay missing', async () => {
  const calls = [];
  const maps = createMaps({ key: 'k', gap: 0, fetch: async (url, init) => {
    const { locations, sources } = JSON.parse(init.body);
    calls.push(sources.length);
    assert.ok(sources.length * locations.length <= 3500);
    return Response.json({ durations: sources.map(() => locations.map((_, i) => (i ? 120 : null))) });
  } });
  const table = await maps.matrix(Array.from({ length: 90 }, (_, i) => ({ lat: i / 10, lng: 0 })));
  assert.equal(table.length, 90);
  assert.ok(calls.length > 1);
  assert.deepEqual(table[0].slice(0, 2), [null, 2]);
  await assert.rejects(createMaps({ key: 'k', fetch: async () => new Response('', { status: 403 }) }).search('x'), e => e.map && e.status === 403);
});
