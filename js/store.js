// Votes, names, criteria and settings, kept in this browser only.

const KEY = 'florida-planner-v1';
export const PARENTS = ['p1', 'p2'];
export const LEVELS = [
  { value: -2, label: 'No way' },
  { value: -1, label: 'Rather not' },
  { value: 0, label: 'Don\'t mind' },
  { value: 1, label: 'Like it' },
  { value: 2, label: 'Must do' },
];
export const levelLabel = v => LEVELS.find(l => l.value === v)?.label ?? 'No vote yet';

export const blank = () => ({
  names: { p1: 'Parent 1', p2: 'Parent 2' },
  active: 'p1',
  votes: { p1: {}, p2: {} },
  criteria: null, // null means the defaults in data/criteria.json
  threshold: 90,
  startDate: '',
  repo: '',
  unsaved: 0, // votes since the last backup
});

const isObject = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const isWeight = w => Number.isInteger(w) && w >= 0 && w <= 5;

function cleanCriteria(c) {
  if (!isObject(c) || !isObject(c.weights) || !Object.values(c.weights).every(isWeight)) return null;
  if (!['low', 'medium', 'high'].includes(c.maxQueue) || !['none', 'mild', 'high'].includes(c.maxThrill)) return null;
  const custom = (Array.isArray(c.custom) ? c.custom : [])
    .filter(x => typeof x?.label === 'string' && x.label.trim() && isWeight(x.weight))
    .slice(0, 10).map(x => ({ label: x.label.trim().slice(0, 60), weight: x.weight }));
  return { weights: { ...c.weights }, custom, maxQueue: c.maxQueue, maxThrill: c.maxThrill };
}

/** Keep only values the app understands, whatever the file or storage contains. */
export function clean(raw) {
  const s = blank();
  if (!isObject(raw)) return s;
  for (const p of PARENTS) {
    if (typeof raw.names?.[p] === 'string' && raw.names[p].trim()) s.names[p] = raw.names[p].trim().slice(0, 30);
    if (isObject(raw.votes?.[p])) {
      for (const [id, v] of Object.entries(raw.votes[p])) if (LEVELS.some(l => l.value === v)) s.votes[p][id] = v;
    }
  }
  if (PARENTS.includes(raw.active)) s.active = raw.active;
  s.criteria = cleanCriteria(raw.criteria);
  if (Number.isInteger(raw.threshold) && raw.threshold >= 50 && raw.threshold <= 100) s.threshold = raw.threshold;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw.startDate)) s.startDate = raw.startDate;
  if (/^[\w.-]+\/[\w.-]+$/.test(raw.repo)) s.repo = raw.repo;
  if (Number.isInteger(raw.unsaved) && raw.unsaved > 0) s.unsaved = raw.unsaved;
  return s;
}

export function load() {
  try { return clean(JSON.parse(localStorage.getItem(KEY))); } catch { return blank(); }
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
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { return false; }
  if (!fromRemote) onSaved?.(state);
  return true;
}

export function parseBackup(text) {
  const raw = JSON.parse(text);
  if (!isObject(raw) || !isObject(raw.votes)) throw new Error('This is not a Florida planner backup.');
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

/** Work out owner/repository from a github.io address, else use the one typed in. */
export function repoFor(state, place = location) {
  const owner = /^([\w-]+)\.github\.io$/i.exec(place.hostname)?.[1];
  if (!owner) return state.repo;
  const first = place.pathname.split('/').filter(Boolean)[0];
  return `${owner}/${first && !first.endsWith('.html') ? first : `${owner}.github.io`}`;
}

export const sameCriteria = (a, b) => {
  const flat = c => c && JSON.stringify([Object.entries(c.weights).sort(), c.custom.map(x => [x.label, x.weight]), c.maxQueue, c.maxThrill]);
  return flat(a) === flat(b);
};

export async function loadData() {
  const get = async name => {
    const r = await fetch(`data/${name}.json`, { cache: 'no-cache' });
    if (!r.ok) throw new Error(`Could not load ${name}.`);
    return r.json();
  };
  const [activities, places, criteria, ai] = await Promise.all(['activities', 'places', 'criteria', 'ai-scores'].map(get));
  return { activities, places, criteria, ai };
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
