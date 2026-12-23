/*
 * sync.js: keeps the family's votes the same on every computer.
 *
 * Talks to a Supabase database over plain HTTP, with no library. The database holds three rows:
 * "p1" and "p2" (each parent's name and votes) and "settings" (criteria, threshold, start date).
 * A device uploads only the rows it has changed since its last sync, and downloads the rest, so
 * two parents voting on two computers cannot overwrite each other.
 *
 * Used by every page. js/store.js calls back into this file whenever votes are saved, and each
 * page calls startSync() once. Nothing here runs unless js/config.js is filled in and the family
 * has signed in.
 */
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { clean, load, onLocalSave, save } from './store.js';

/** The database table and the three rows in it. Changing the names means changing supabase/schema.sql too. */
const TABLE = 'family_votes';
const ROWS = ['p1', 'p2', 'settings'];
/** Only the refresh token is kept on the device. It cannot be used after sign-out, or once Supabase revokes it. */
const SESSION = 'florida-planner-session';
/** What the database looked like after this device last synced. This is how a device knows what it changed. */
const SYNCED = 'florida-planner-synced';
/** How long to wait after a vote before uploading it, so that quick clicks go up together. */
const QUIET_MS = 800;
/** How often to check for the other parent's votes while the page is open. */
const EVERY_MS = 60_000;

/** The access token, in memory only. Lost on reload, which is fine: a refresh token gets a new one. */
let access = null;
let busy = false;     // a sync is running
let again = false;    // a change came in while one was running, so run another afterwards
let timer = null;
let onChange = () => {};   // called when the database brought in something new
let onStatus = () => {};   // called with a message for the user: (text, isProblem)

/** True if the site has a database to talk to. */
export const configured = () => Boolean(SUPABASE_URL && SUPABASE_KEY);

const session = () => {
  try { return JSON.parse(localStorage.getItem(SESSION)); } catch { return null; }
};
export const isSignedIn = () => Boolean(session()?.refresh);

/** When this device last synced, as a Date, or null if it never has. */
export function lastSynced() {
  try { const at = JSON.parse(localStorage.getItem(SYNCED))?.at; return at ? new Date(at) : null; } catch { return null; }
}

/** The copy of the database as it was at the last sync. Missing means this device has never synced. */
function readBase() {
  try { return JSON.parse(localStorage.getItem(SYNCED)); } catch { return null; }
}
function writeBase(base) {
  localStorage.setItem(SYNCED, JSON.stringify({ ...base, at: Date.now() }));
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
async function call(path, { method = 'GET', body, headers = {}, signedIn = true } = {}) {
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
    throw Object.assign(new Error(`Supabase answered ${response.status}`), { status: response.status, detail: detail.slice(0, 200) });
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

/** Get a new access token from the saved refresh token. A refused refresh means signed out. */
async function refresh() {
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
 * Forget the sign-in on this device. The votes stay here, so the page keeps working; they are
 * just no longer shared. The shared copy and this device's record of it are removed, so that a
 * later sign-in, perhaps to a different family account, starts clean.
 */
export function signOut() {
  access = null;
  localStorage.removeItem(SESSION);
  localStorage.removeItem(SYNCED);
}

/* ===== Deciding what to send and what to take ===== */

/**
 * The three rows of the database, made from a state. Pure.
 *
 * @param {object} s A state from store.js.
 * @returns {{ p1: object, p2: object, settings: object }}
 */
export function rowsOf(s) {
  return {
    p1: { name: s.names.p1, votes: s.votes.p1 },
    p2: { name: s.names.p2, votes: s.votes.p2 },
    settings: { criteria: s.criteria, threshold: s.threshold, startDate: s.startDate },
  };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Decide what each row should do. Pure: no network, no storage, so the rules can be tested alone.
 *
 * - No row online yet: upload ours.
 * - Changed on this device since the last sync: upload ours. Our change wins.
 * - Otherwise, including the very first sync of a device (no record yet): take the online row.
 *   A first sync therefore replaces this device's votes, which is why the page asks first.
 *
 * @param {object} state  This device's state.
 * @param {object|null} base   The rows as they were at the last sync, or null if never synced.
 * @param {object} remote      The rows the database returned, keyed by row name.
 * @returns {{ push: string[], take: string[], next: object }} Rows to upload, rows to take,
 *   and the state this device should hold afterwards (cleaned, so odd data cannot get in).
 */
export function plan(state, base, remote) {
  const mine = rowsOf(state);
  const push = [], take = [];
  for (const key of ROWS) {
    if (!remote[key]) push.push(key);
    else if (base && !same(mine[key], base[key])) push.push(key);
    else take.push(key);
  }
  // A copy of the state in the shape clean() expects. Rows we take overwrite the matching fields.
  const raw = {
    ...state,
    names: { ...state.names },
    votes: { ...state.votes },
  };
  for (const key of take) {
    const r = remote[key];
    if (key === 'settings') Object.assign(raw, { criteria: r.criteria, threshold: r.threshold, startDate: r.startDate });
    else { raw.names[key] = r.name; raw.votes[key] = r.votes; }
  }
  return { push, take, next: clean(raw) };
}

/* ===== Talking to the database ===== */

/** Read every row. The database returns an array of { parent, data }. */
async function download() {
  const rows = await call(`/rest/v1/${TABLE}?select=parent,data`);
  return Object.fromEntries(rows.map(r => [r.parent, r.data]));
}

/** Write one row, replacing the one with the same name. */
async function upload(parent, data) {
  await call(`/rest/v1/${TABLE}?on_conflict=parent`, {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates' },
    body: [{ parent, data }],
  });
}

/**
 * One full sync: upload what changed here, bring in what changed elsewhere.
 *
 * If a vote is made while the network is busy, the sync notices and runs again, so that the new
 * vote is not lost and the incoming rows are not applied over it.
 */
async function runOnce() {
  const local = load();
  const mine = rowsOf(local);
  const remote = await download();
  const p = plan(local, readBase(), remote);
  const base = readBase() ?? {};

  for (const key of p.push) {
    await upload(key, mine[key]);
    base[key] = mine[key];
  }
  // Changed while we were talking to the database: keep what we have uploaded, then go round again.
  if (!same(rowsOf(load()), mine)) {
    writeBase(base);
    again = true;
    return;
  }

  const after = rowsOf(p.next);
  for (const key of p.take) base[key] = after[key];
  writeBase(base);
  if (p.take.some(key => !same(mine[key], after[key]))) {
    save(p.next, { fromRemote: true });
    onChange();
  }
}

/**
 * Sync now, if signed in. A second call during a sync is queued, not run alongside it.
 * Never throws: problems go to the status message instead.
 */
export async function syncNow() {
  if (!configured() || !isSignedIn()) return;
  if (busy) { again = true; return; }
  busy = true;
  try {
    do {
      again = false;
      await runOnce();
    } while (again);
    onStatus(`Synced ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.`, false);
  } catch (error) {
    console.error(error);
    if (error.signedOut) onStatus('Sign-in has expired. Sign in again to keep sharing votes.', true);
    else onStatus('Could not reach the family database. The votes are saved on this device and will sync later.', true);
  } finally {
    busy = false;
  }
}

/**
 * Start keeping this page in step with the database. Call once per page.
 *
 * @param {() => void} changed Called when the database brought in new votes or settings, so the page can redraw.
 * @param {(text: string, bad: boolean) => void} [status] Shows the result of each sync.
 */
export function startSync(changed, status) {
  onChange = changed;
  onStatus = status ?? (() => {});
  // Each vote saved on this device goes up a moment later, unless another is about to follow.
  onLocalSave(() => {
    clearTimeout(timer);
    timer = setTimeout(syncNow, QUIET_MS);
  });
  // Also sync when the user comes back to the tab, the network returns, and every minute.
  window.addEventListener('focus', syncNow);
  window.addEventListener('online', syncNow);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
  setInterval(syncNow, EVERY_MS);
  syncNow();
}
