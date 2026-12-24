/*
 * sync.js: keeps each trip the same on every computer of the family.
 *
 * Talks to a Supabase database over plain HTTP, with no library. For one trip it uses two tables:
 * "projects" (the trip's name, its voters and its settings: criteria, threshold, start date) and
 * "votes" (one row per voter and activity). Each trip is synced as three parts: "settings", and
 * one votes part per voter. A device uploads only the parts it has changed since its last sync,
 * and downloads the rest, so two people voting on two computers cannot overwrite each other.
 *
 * Every page that shows a trip is signed in first (js/gate.js). js/store.js calls back into this
 * file whenever a trip is saved, and each page calls startSync() once. Nothing here runs unless
 * js/config.js is filled in and the family has signed in.
 */
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { VOTER_IDS, clean, load, onLocalSave, save, votersOf } from './store.js';

/**
 * Only the refresh token is kept on the device. It cannot be used after sign-out, or once Supabase
 * revokes it. One login serves the whole family, so there is one key for all trips.
 */
const SESSION = 'florida-planner-session';
/** Per trip: what the database looked like after this device last synced. Key: prefix + trip id. */
const SYNCED = 'florida-planner-synced:';
/** How long to wait after a vote before uploading it, so that quick clicks go up together. */
const QUIET_MS = 800;
/** How often to check for the others' votes while the page is open. */
const EVERY_MS = 60_000;
/**
 * Activity ids are plain words with dashes, such as "zoo-miami". Anything else is refused before it
 * goes into a URL, so nothing odd can change the query.
 */
const SAFE_ID = /^[\w-]+$/;

/** The access token, in memory only. Lost on reload, which is fine: a refresh token gets a new one. */
let access = null;
let running = null;   // the sync in progress, as a promise, or null
let again = false;    // a change came in while one was running, so run another afterwards
let timer = null;
let current = null;   // the trip the page is showing, set by startSync()
let onChange = () => {};   // called when the database brought in something new
let onStatus = () => {};   // called with a message for the user: (text, isProblem)

/** True if the site has a database to talk to. */
export const configured = () => Boolean(SUPABASE_URL && SUPABASE_KEY);

const session = () => {
  try { return JSON.parse(localStorage.getItem(SESSION)); } catch { return null; }
};
export const isSignedIn = () => Boolean(session()?.refresh);

/** When this device last synced this trip, as a Date, or null if it never has. */
export function lastSynced(projectId) {
  try { const at = JSON.parse(localStorage.getItem(SYNCED + projectId))?.at; return at ? new Date(at) : null; } catch { return null; }
}

/** The copy of the trip as it was at the last sync. Null means this device has never synced it. */
function readBase(projectId) {
  try { return JSON.parse(localStorage.getItem(SYNCED + projectId)); } catch { return null; }
}
function writeBase(projectId, base) {
  localStorage.setItem(SYNCED + projectId, JSON.stringify({ ...base, at: Date.now() }));
}

/**
 * Send one request to Supabase.
 *
 * The publishable key goes in every request. The access token, once signed in, says who is asking,
 * and the row-level rules in supabase/schema.sql check it. On a 401 the token has run out, so one
 * refresh and one retry follow.
 *
 * @throws {Error} With `status` set. A message from the server is in `detail`, and never shown to the user as is.
 */
export async function call(path, { method = 'GET', body, headers = {}, signedIn = true } = {}) {
  const send = async () => fetch(`${SUPABASE_URL}${path}`, {
    method,
    headers: {
      apikey: SUPABASE_KEY,
      'Content-Type': 'application/json',
      Authorization: `Bearer ${signedIn ? await bearer() : SUPABASE_KEY}`,
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let response = await send();
  if (response.status === 401 && signedIn) {
    await refresh();
    response = await send();
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw Object.assign(new Error(`Supabase answered ${response.status}`), { status: response.status, detail: detail.slice(0, 4000) });
  }
  // Some answers, such as an upload, have no body at all. Parsing an empty text would fail.
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function bearer() {
  if (!access) await refresh();
  return access;
}

/** Remember the new tokens. The access token stays in memory; only the refresh token is saved. */
function keep(reply) {
  access = reply.access_token;
  localStorage.setItem(SESSION, JSON.stringify({ refresh: reply.refresh_token }));
}

/**
 * The refresh in progress, if any. A refresh token works only once, so two requests that both
 * need a new access token must share one refresh. Otherwise the second would use a token that the
 * first has already spent, be refused, and sign the family out for no reason.
 */
let refreshing = null;

/** Get a new access token from the saved refresh token. A refused refresh means signed out. */
function refresh() {
  if (!refreshing) refreshing = doRefresh().finally(() => { refreshing = null; });
  return refreshing;
}

async function doRefresh() {
  const saved = session()?.refresh;
  if (!saved) throw Object.assign(new Error('Not signed in.'), { signedOut: true });
  try {
    keep(await call('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: saved }, signedIn: false }));
  } catch (error) {
    // 400 or 401 means the token was revoked, for example after a password change. Stop trying.
    if (error.status === 400 || error.status === 401) signOut();
    throw Object.assign(new Error('Sign-in has expired.'), { signedOut: true, cause: error });
  }
}

/**
 * Sign the device in with the family account.
 *
 * @throws {Error} With `status` 400 if the email or password is wrong.
 */
export async function signIn(email, password) {
  keep(await call('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password }, signedIn: false }));
}

/**
 * Forget the sign-in on this device. The trips stay in this browser's copy, but the pages will ask
 * for a sign-in again before showing them. The record of what was last synced is removed too, so
 * that a later sign-in, perhaps to a different family account, starts clean.
 */
export function signOut() {
  access = null;
  localStorage.removeItem(SESSION);
  // Every trip's record of its last sync, whichever trips this device has opened.
  for (const key of Object.keys(localStorage)) if (key.startsWith(SYNCED)) localStorage.removeItem(key);
}

/* ===== Deciding what to send and what to take ===== */

/**
 * The parts of a state, in the shape they are stored online. Pure.
 *
 * @param {object} s A state from store.js.
 * @returns {object} "settings", and one part per voter (p1 to p6) holding that voter's votes.
 */
export function rowsOf(s) {
  return {
    settings: {
      voters: votersOf(s).map(p => ({ id: p, name: s.names[p] })),
      criteria: s.criteria,
      threshold: s.threshold,
      startDate: s.startDate,
    },
    ...Object.fromEntries(votersOf(s).map(p => [p, s.votes[p]])),
  };
}

/** The same value with its keys sorted, all the way down. The database does not keep their order. */
const sorted = x => (Array.isArray(x) ? x.map(sorted)
  : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map(k => [k, sorted(x[k])])) : x);
const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

/**
 * Decide what each part should do. Pure: no network, no storage, so the rules can be tested alone.
 *
 * With no record of a previous sync (this device's first time with the trip):
 * - nothing online for that part: upload ours;
 * - something online: take it. This replaces the device's own votes, which is why sign-in asks first.
 *
 * With a record:
 * - the settings row is missing online: upload ours;
 * - changed on this device since the last sync: upload ours. Our change wins;
 * - otherwise take the online part. A voter whose votes were all removed online therefore stays
 *   empty here, instead of having the old votes uploaded again.
 *
 * @param {object} state  This device's state.
 * @param {object|null} base   The parts as they were at the last sync, or null if never synced.
 * @param {object} remote      The parts the database returned. A voter with no votes online is absent.
 * @returns {{ push: string[], take: string[], next: object }} Parts to upload, parts to take,
 *   and the state this device should hold afterwards (cleaned, so odd data cannot get in).
 */
export function plan(state, base, remote) {
  const mine = rowsOf(state);
  const push = [], take = [];
  // The database decides who votes. Without a settings row there, this device's own voters count.
  const listed = (remote.settings?.voters ?? []).map(v => v?.id).filter(id => VOTER_IDS.includes(id));
  const voters = listed.length ? VOTER_IDS.filter(id => listed.includes(id)) : votersOf(state);
  for (const key of ['settings', ...voters]) {
    const there = remote[key];
    // Nothing online counts as "nothing to take": the settings row is absent, or a voter has no votes.
    const online = key === 'settings' ? there !== undefined : there !== undefined && Object.keys(there).length > 0;
    if (base === null) {
      (online ? take : push).push(key);
    } else if (key === 'settings' && there === undefined) {
      push.push(key);
    } else if (mine[key] !== undefined && !same(mine[key], base[key])) {
      push.push(key);
    } else {
      take.push(key);
    }
  }
  // A copy of the state in the shape clean() expects. Parts we take overwrite the matching fields.
  const raw = {
    ...state,
    names: Object.fromEntries(voters.map(id => [id, state.names[id]])),
    votes: { ...state.votes },
  };
  for (const key of take) {
    if (key === 'settings') {
      const r = remote.settings;
      for (const v of r.voters ?? []) if (voters.includes(v?.id)) raw.names[v.id] = v.name;
      Object.assign(raw, { criteria: r.criteria, threshold: r.threshold, startDate: r.startDate });
    } else {
      raw.votes[key] = remote[key] ?? {};
    }
  }
  return { push, take, next: clean(raw) };
}

/* ===== Talking to the database ===== */

/**
 * Read one trip: its settings, and every voter's votes.
 *
 * @throws {Error} With `missing` set if the trip is not in the database.
 */
async function download(projectId) {
  const [row] = await call(`/rest/v1/projects?id=eq.${projectId}&select=voters,criteria,threshold,start_date`);
  if (!row) throw Object.assign(new Error('This trip is not in the database.'), { missing: true });
  const votes = await call(`/rest/v1/votes?project_id=eq.${projectId}&select=voter,activity_id,level`);
  const remote = {
    settings: { voters: row.voters, criteria: row.criteria, threshold: row.threshold, startDate: row.start_date ?? '' },
  };
  for (const r of votes) {
    if (VOTER_IDS.includes(r.voter)) (remote[r.voter] ??= {})[r.activity_id] = r.level;
  }
  return remote;
}

/** Write the trip's settings. The database keeps names and the start date in its own columns. */
async function pushSettings(projectId, s) {
  await call(`/rest/v1/projects?id=eq.${projectId}`, {
    method: 'PATCH',
    body: { voters: s.voters, criteria: s.criteria, threshold: s.threshold, start_date: s.startDate || null },
  });
}

/**
 * Make one voter's votes online match this device's.
 *
 * Votes here are written (added or changed) with an upsert. Votes that are online but no longer
 * here are deleted. "Gone" is anything online or in the last-synced copy that is not in `mine`, so
 * a vote removed here and a vote removed by someone else are both taken away.
 */
async function pushVotes(projectId, voter, mine, theirs = {}, base = {}) {
  const rows = Object.entries(mine)
    .filter(([id]) => SAFE_ID.test(id))
    .map(([activity_id, level]) => ({ project_id: projectId, voter, activity_id, level }));
  if (rows.length) {
    await call('/rest/v1/votes?on_conflict=project_id,voter,activity_id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates' },
      body: rows,
    });
  }
  const gone = [...new Set([...Object.keys(theirs), ...Object.keys(base)])]
    .filter(id => !Object.hasOwn(mine, id) && SAFE_ID.test(id));
  // Many deletes in one request would make a very long address, so they go in batches.
  for (let i = 0; i < gone.length; i += 100) {
    const ids = gone.slice(i, i + 100).join(',');
    await call(`/rest/v1/votes?project_id=eq.${projectId}&voter=eq.${voter}&activity_id=in.(${ids})`, { method: 'DELETE' });
  }
}

/**
 * One full sync of a trip: upload what changed here, bring in what changed elsewhere.
 *
 * If a vote is made while the network is busy, the sync notices and runs again, so that the new
 * vote is not lost and the incoming parts are not applied over it.
 */
async function runOnce(projectId) {
  const local = load(projectId);
  const mine = rowsOf(local);
  const remote = await download(projectId);
  const base = readBase(projectId);
  const p = plan(local, base, remote);
  // What the database should look like once this device has finished. Starts from the last record.
  const written = { ...(base ?? {}) };

  for (const key of p.push) {
    if (key === 'settings') await pushSettings(projectId, mine.settings);
    else await pushVotes(projectId, key, mine[key] ?? {}, remote[key], base?.[key]);
    written[key] = mine[key] ?? {};
  }
  // Changed while we were talking to the database: keep what we have uploaded, then go round again.
  if (!same(rowsOf(load(projectId)), mine)) {
    writeBase(projectId, written);
    again = true;
    return;
  }

  const after = rowsOf(p.next);
  for (const key of p.take) written[key] = after[key];
  writeBase(projectId, written);
  if (p.take.some(key => !same(mine[key], after[key]))) {
    save({ ...p.next, project: projectId }, { fromRemote: true });
    onChange();
  }
}

/**
 * Sync a trip now, if signed in. A second call during a sync is queued, not run alongside it. Both
 * calls finish only when everything is synced: "Refresh AI scores" relies on that, because the server
 * reads the criteria from the database.
 * Never throws: problems go to the status message instead.
 *
 * @param {string} [projectId] The trip to sync. Defaults to the one startSync() was given.
 */
export async function syncNow(projectId = current) {
  if (!configured() || !isSignedIn() || !projectId) return;
  if (running) again = true;
  else running = syncLoop(projectId).finally(() => { running = null; });
  await running;
}

/** Sync until nothing is waiting any more. Only syncNow() may call this. */
async function syncLoop(projectId) {
  try {
    do {
      again = false;
      await runOnce(projectId);
    } while (again);
    onStatus(`Synced ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.`, false);
  } catch (error) {
    console.error(error);
    if (error.signedOut) onStatus('Sign-in has expired. Sign in again to keep sharing votes.', true);
    else if (error.missing) onStatus('This trip is not in the database.', true);
    else onStatus('Could not reach the family database. The votes are saved on this device and will sync later.', true);
  }
}

/**
 * Start keeping this page in step with the database. Call once per page, after the gate.
 *
 * @param {string} projectId The trip the page shows.
 * @param {() => void} changed Called when the database brought in new votes or settings, so the page can redraw.
 * @param {(text: string, bad: boolean) => void} [status] Shows the result of each sync.
 */
export function startSync(projectId, changed, status) {
  current = projectId;
  onChange = changed;
  onStatus = status ?? (() => {});
  // Each vote saved on this device goes up a moment later, unless another is about to follow.
  onLocalSave(() => {
    clearTimeout(timer);
    timer = setTimeout(() => syncNow(projectId), QUIET_MS);
  });
  // Also sync when the user comes back to the tab, the network returns, and every minute.
  window.addEventListener('focus', () => syncNow(projectId));
  window.addEventListener('online', () => syncNow(projectId));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(projectId); });
  setInterval(() => syncNow(projectId), EVERY_MS);
  syncNow(projectId);
}
