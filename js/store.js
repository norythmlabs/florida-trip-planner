// Votes, names, criteria and settings for one trip. This browser keeps a copy; the database is the
// one the family shares (see js/sync.js).
//
// Every trip has its own copy, under its own key, so two trips never overwrite each other. The
// key used to be a single one for the whole site. The Florida trip still reads that old copy the
// first time it is opened on a device, so nobody's votes are lost in the move.

import { cleanCriteria } from './project-form.js';

/** The ids a voter can have, in order. A trip uses the first one to six of them. */
export const VOTER_IDS = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'];
/** The voters of one trip: the ids that have a name. */
export const votersOf = state => VOTER_IDS.filter(p => p in state.names);
export const LEVELS = [
  { value: -2, label: 'No way' },
  { value: -1, label: 'Rather not' },
  { value: 0, label: 'Don\'t mind' },
  { value: 1, label: 'Like it' },
  { value: 2, label: 'Must do' },
];
export const levelLabel = v => LEVELS.find(l => l.value === v)?.label ?? 'No vote yet';

/**
 * The id of the Florida trip in the database. Fixed, because supabase/migrations/0002_florida_project.sql
 * creates it with this id, and because the single-trip copy this browser may still hold belongs to it.
 */
export const FLORIDA = '6f1d2c3a-0000-4000-8000-00000000f101';
/** The key the single-trip version used. Read once, for Florida, and never written again. */
const LEGACY_KEY = 'florida-planner-v1';
/** The key for one trip's copy. Renaming the prefix would abandon everyone's saved votes on this device. */
const keyFor = projectId => `${LEGACY_KEY}:${projectId}`;

/** An empty trip. Two voters is only a starting point: the database says who really votes. */
export const blank = () => ({
  project: null,  // which trip this state belongs to; set by load()
  names: { p1: 'Voter 1', p2: 'Voter 2' },
  active: 'p1',
  votes: { p1: {}, p2: {} },
  criteria: null, // null means the defaults in data/criteria.json
  threshold: 90,
  startDate: '',
  unsaved: 0, // votes since the last backup
});

const isObject = x => x !== null && typeof x === 'object' && !Array.isArray(x);

/** Keep only values the app understands, whatever the file or storage contains. */
export function clean(raw) {
  const s = blank();
  if (!isObject(raw)) return s;
  // Whoever is named in the data votes. A name that is empty or odd is replaced, but still counts.
  const voters = VOTER_IDS.filter(p => isObject(raw.names) && p in raw.names);
  if (voters.length) { s.names = {}; s.votes = {}; }
  for (const p of voters.length ? voters : votersOf(s)) {
    const name = typeof raw.names?.[p] === 'string' ? raw.names[p].trim().slice(0, 30) : '';
    s.names[p] = name || `Voter ${p.slice(1)}`;
    s.votes[p] = {};
    if (isObject(raw.votes?.[p])) {
      for (const [id, v] of Object.entries(raw.votes[p])) if (LEVELS.some(l => l.value === v)) s.votes[p][id] = v;
    }
  }
  s.active = raw.active in s.names ? raw.active : votersOf(s)[0];
  s.criteria = cleanCriteria(raw.criteria);
  if (Number.isInteger(raw.threshold) && raw.threshold >= 50 && raw.threshold <= 100) s.threshold = raw.threshold;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw.startDate)) s.startDate = raw.startDate;
  if (Number.isInteger(raw.unsaved) && raw.unsaved > 0) s.unsaved = raw.unsaved;
  return s;
}

/** The raw text stored under a key, or null. Browsers can refuse storage entirely, so this never throws. */
function readKey(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

/**
 * The copy of one trip, as this browser holds it.
 *
 * Nothing stored, or a broken copy, gives an empty trip. For Florida, a copy saved by the old
 * single-trip version is used the first time. The result is marked with its trip id, so that save()
 * knows where to write it.
 */
export function load(projectId) {
  let raw = readKey(keyFor(projectId));
  if (raw === null && projectId === FLORIDA) raw = readKey(LEGACY_KEY);
  let s;
  try { s = clean(JSON.parse(raw)); } catch { s = blank(); }
  s.project = projectId;
  return s;
}

// Called after each local save, so that sync.js can upload the change. Set by startSync().
let onSaved = null;
export function onLocalSave(fn) { onSaved = fn; }

/**
 * Write the state to this browser.
 *
 * Returns false if the browser refuses to store data, for example in some private windows.
 * `fromRemote` marks a write that brings in the family's votes from the database. Those must not be
 * uploaded again, or two devices would keep sending each other the same thing forever.
 */
export function save(state, { fromRemote = false } = {}) {
  try { localStorage.setItem(keyFor(state.project), JSON.stringify(state)); } catch { return false; }
  if (!fromRemote) onSaved?.(state);
  return true;
}

export function parseBackup(text) {
  const raw = JSON.parse(text);
  if (!isObject(raw) || !isObject(raw.votes)) throw new Error('This is not a trip planner backup.');
  return { ...clean(raw), unsaved: 0 };
}

export function downloadBackup(state) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), {
    href: url, download: `florida-votes-${new Date().toISOString().slice(0, 10)}.json`,
  });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** True if two sets of criteria mean the same. The database returns keys in its own order, hence the sort. */
export const sameCriteria = (a, b) => {
  const flat = c => c && JSON.stringify([Object.entries(c.weights).sort(), c.custom.map(x => [x.label, x.weight]), c.maxQueue, c.maxThrill]);
  return flat(a) === flat(b);
};

/**
 * The trip named in the address, as in plan.html?project=<id>, or null.
 *
 * Anything that is not a well-formed id is ignored, so nothing odd from the address ends up in a
 * database query. The pages send people to projects.html when this returns null.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function projectFromUrl(href = location.href) {
  const id = new URL(href).searchParams.get('project');
  return id && UUID.test(id) ? id : null;
}

/** Small DOM helper. Text is always inserted as text, never as HTML. */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k in node && k !== 'list') node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...children.flat().filter(c => c !== null && c !== undefined && c !== false));
  return node;
}

export const minutes = m => (m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, '0') : ''}`);
export const money = n => (n ? `~$${n.toLocaleString('en-US')}` : 'Free');
