import { LEVELS, blank, downloadBackup, el, levelLabel, load, parseBackup, projectFromUrl, sameCriteria, save, votersOf } from './store.js';
import { CRITERIA, LIMITS } from './project-form.js';
import { isStuck, jobOf, loadTrip, research, setRemoved, updateTrip } from './trip.js';
import { aiOpinion, details, source } from './card.js';
import { startMap } from './map.js';
import { lastSynced, signOut, startSync, syncNow } from './sync.js';
import { isReady, readyFor } from './gate.js';

const $ = id => document.getElementById(id);

/** The trip this page shows, from ?project=<id> in the address. Without one, the projects page takes over. */
const projectId = projectFromUrl();
// Empty until start() has loaded the trip. Nothing below runs before that, because the gate stops the page first.
let state = blank();
let data;
let map = null; // the pins, or null if the map could not be drawn
const criteria = () => state.criteria ?? data.criteria;

function notice(text, bad = false) {
  $('notice').replaceChildren(text ? el('p', { className: bad ? 'note bad' : 'note' }, text) : '');
}
function persist() {
  if (!save(state)) notice('This browser is not saving data. Votes will be lost when you close the page. Try a normal, non-private window.', true);
}

function renderVoters() {
  $('voters').replaceChildren(...votersOf(state).map(p => el('button', {
    type: 'button', 'aria-pressed': String(state.active === p),
    onclick: () => { state.active = p; persist(); renderVoters(); renderCards(); },
  }, state.names[p])));
  const done = data.activities.filter(a => a.id in state.votes[state.active]).length;
  $('progress').textContent = `${state.names[state.active]}: ${done} of ${data.activities.length} voted`;
  // This runs after every vote, change of voter and restored backup: just when the pins need new colours.
  map?.showVotes(state.votes[state.active]);
}

function vote(activity, value) {
  const mine = state.votes[state.active];
  if (mine[activity.id] === value) delete mine[activity.id];
  else mine[activity.id] = value;
  state.unsaved++;
  persist();
  if (state.unsaved === 20) notice('You have 20 votes since the last backup. You can save one under "Names and backup".');
  renderVoters();
}

function card(a) {
  const mine = state.votes[state.active][a.id];
  const voted = mine !== undefined;
  const node = el('article', { className: 'card', id: `a-${a.id}` },
    details(a, data.project),
    aiOpinion(data.ai.scores[a.id]),
    el('div', { className: 'votes', role: 'group', 'aria-label': `${state.names[state.active]}'s vote for ${a.name}` },
      LEVELS.map(l => el('button', {
        type: 'button', className: `v${l.value}`, 'aria-pressed': String(mine === l.value),
        onclick: () => {
          vote(a, l.value);
          const fresh = card(a);
          node.replaceWith(fresh);
          fresh.querySelector(`.v${CSS.escape(String(l.value))}`)?.focus();
        },
      }, l.label))),
    votersOf(state).filter(p => p !== state.active).map(p => {
      const theirs = state.votes[p][a.id];
      return el('p', { className: 'other' }, theirs === undefined
        ? `${state.names[p]} has not voted yet.`
        : voted ? `${state.names[p]}: ${levelLabel(theirs)}` : `${state.names[p]} has voted. Vote to see it.`);
    }),
    source(a),
    el('button', { type: 'button', className: 'link remove', 'aria-label': `Remove ${a.name} from this trip`, onclick: () => move(a, true) }, 'Remove'));
  return node;
}

function renderCards() {
  const area = $('f-area').value, type = $('f-type').value, todo = $('f-todo').checked;
  const list = data.activities.filter(a => (!area || a.area === area) && (!type || a.type === type)
    && (!todo || !(a.id in state.votes[state.active])));
  $('count').textContent = list.length ? `${list.length} activities` : 'Nothing matches these filters.';
  // The highlighted card may be about to disappear. Its pin stays, like all the others.
  map?.clear();
  $('cards').replaceChildren(...list.map(card));
  // Removed activities wait here, at the bottom, like the vegetables on a child's plate.
  $('removed').hidden = !data.removed.length;
  $('removed').replaceChildren(el('summary', {}, `Removed activities (${data.removed.length})`),
    el('ul', {}, data.removed.map(a => el('li', {}, `${a.name} `, el('button', { type: 'button', className: 'link', 'aria-label': `Restore ${a.name}`, onclick: () => move(a, false) }, 'Restore')))));
}

function renderAiStatus() {
  const { ai } = data;
  $('ai-status').textContent = !ai.criteria ? '· AI scores pending'
    : sameCriteria(ai.criteria, criteria()) ? `· AI scores from ${ai.generatedAt.slice(0, 10)}` : '· AI scores out of date';
}

function changeCriteria(fn, redraw = false) {
  state.criteria = structuredClone(criteria());
  fn(state.criteria);
  if (sameCriteria(state.criteria, data.criteria)) state.criteria = null;
  persist();
  renderAiStatus();
  if (redraw) renderCriteria();
}

function slider(label, value, onchange, extra) {
  const out = el('output', {}, String(value));
  return el('div', { className: 'slider' },
    el('label', {}, el('span', {}, label, ' ', out),
      el('input', { type: 'range', min: '0', max: '5', step: '1', value: String(value), oninput: e => { out.textContent = e.target.value; onchange(+e.target.value); } })),
    extra);
}

function select(label, options, value, onchange) {
  return el('label', {}, `${label} `, el('select', { onchange: e => onchange(e.target.value) },
    Object.entries(options).map(([v, t]) => el('option', { value: v, selected: v === value }, t))));
}

/**
 * Ask the server to score every activity again with the criteria on this page, and wait for the
 * result. This makes a paid call to Claude, so the page asks first.
 */
async function refreshScores(button) {
  if (!confirm('Ask Claude Sonnet to score all activities again with these criteria? This is billed to your Anthropic API key.')) return;
  button.disabled = true;
  try {
    // The server reads the criteria from the database, so they must be there first.
    await syncNow();
    await research('rescore', { projectId });
    notice('Sonnet is scoring the activities. This takes a minute or two.');
    for (;;) {
      await new Promise(done => setTimeout(done, 4000));
      const job = await jobOf(projectId);
      if (job?.error) throw Object.assign(new Error(job.error), { friendly: true });
      if (isStuck(job)) throw Object.assign(new Error('The scoring stopped without an answer. Try again.'), { friendly: true });
      if (job?.step === 'done') break;
    }
    data = await loadTrip(projectId);
    renderAiStatus();
    renderCards();
    notice('The AI scores are up to date.');
  } catch (error) {
    console.error(error);
    notice(error.friendly ? error.message : 'The scores could not be refreshed. The old ones are still there.', true);
  } finally {
    button.disabled = false;
  }
}

/** Take an activity out of the trip, or put it back, for everyone. The page changes once the database agrees. */
async function move(activity, removed) {
  try {
    await setRemoved(projectId, activity.id, removed);
  } catch (error) {
    console.error(error);
    notice('That could not be saved. Check your connection and try again.', true);
    return;
  }
  data = await loadTrip(projectId);
  renderVoters();
  renderCards();
  drawMap();
  notice(removed ? `${activity.name} is out of this trip. You can restore it at the bottom of the page.` : `${activity.name} is back.`);
}

function renderCriteria() {
  const c = criteria();
  const input = el('input', { type: 'text', maxLength: 60, placeholder: 'For example: dolphins', 'aria-label': 'New criterion' });
  const add = e => {
    e.preventDefault();
    const label = input.value.trim();
    if (!label || c.custom.length >= 10) return;
    changeCriteria(n => n.custom.push({ label, weight: 3 }), true);
  };
  $('criteria').replaceChildren(
    el('p', {}, '0 means ignore, 5 means very important.'),
    el('div', { className: 'sliders' },
      Object.entries(c.weights).map(([k, v]) => slider(CRITERIA[k] ?? k, v, x => changeCriteria(n => { n.weights[k] = x; }))),
      c.custom.map((x, i) => slider(x.label, x.weight, v => changeCriteria(n => { n.custom[i].weight = v; }),
        el('button', { type: 'button', className: 'link', 'aria-label': `Remove ${x.label}`, onclick: () => changeCriteria(n => n.custom.splice(i, 1), true) }, 'Remove')))),
    el('form', { className: 'row', onsubmit: add }, input, el('button', {}, 'Add criterion')),
    el('div', { className: 'row' },
      select('Queues we accept', { low: 'Short only', medium: 'Up to about 30 min', high: 'Long is fine' }, c.maxQueue, v => changeCriteria(n => { n.maxQueue = v; })),
      select('Thrills we accept', { none: 'None', mild: 'Mild, nothing sensational', high: 'Intense is fine' }, c.maxThrill, v => changeCriteria(n => { n.maxThrill = v; }))),
    el('div', { className: 'row' },
      el('button', { type: 'button', className: 'primary', onclick: e => refreshScores(e.currentTarget) }, 'Refresh AI scores'),
      el('button', { type: 'button', onclick: () => { state.criteria = null; persist(); renderCriteria(); renderAiStatus(); } }, 'Back to defaults')),
    el('p', { className: 'small' }, 'New AI scores take a minute or two and are billed to your Anthropic API key.'));
}

/* ===== Sharing with the family's other computers ===== */

/** The one-line sync status, shown under the sign-in or sync buttons. Set by sync.js and by the buttons. */
function setSync(text, bad = false) {
  const line = $('sync-status');
  if (!line) return;
  line.textContent = text;
  line.className = bad ? 'note bad' : 'small';
}

/** Messages from sync.js. Success keeps the "Shared with the family" prefix, so the line never loses its meaning. */
function showSync(text, bad = false) {
  setSync(bad ? text : `Shared with the family. ${text}`, bad);
}

/**
 * The sync line and its buttons. Only shown on a signed-in page, because the gate in js/gate.js
 * stops every trip page until the family has signed in.
 */
function syncBlock() {
  const when = lastSynced(projectId);
  const last = when ? `Last synced ${when.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.` : 'Not synced yet.';
  return el('div', { className: 'row' },
    el('p', { className: 'small', id: 'sync-status' }, `Shared with the family. ${last}`),
    el('button', { type: 'button', onclick: async () => { showSync('Syncing…'); await syncNow(); } }, 'Sync now'),
    el('button', { type: 'button', onclick: () => {
      // Signing out clears the sign-in, so after the reload the gate asks for it again.
      signOut();
      location.reload();
    } }, 'Sign out'));
}

/**
 * A text field for a detail of the trip that is saved straight to the database.
 *
 * @param {(value: string) => object|null} fields Turns the text into the columns to save. Null refuses it.
 */
function detail(label, value, maxLength, fields) {
  return el('label', {}, `${label} `, el('input', { type: 'text', maxLength, value, onchange: async e => {
    const change = fields(e.target.value.trim());
    if (!change) { e.target.value = value; return; }
    try {
      await updateTrip(projectId, change);
      Object.assign(data.project, change);
      isReady(data); // also refreshes the name in the top bar
      notice(`${label} saved.`);
    } catch (error) {
      console.error(error);
      notice(`${label} could not be saved. Check your connection and try again.`, true);
    }
  } }));
}

function renderSettings() {
  const file = el('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: async e => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const next = parseBackup(await f.text());
      if (!confirm('Replace all votes and settings on this device with the backup?')) return;
      // A backup carries no trip id, so the one this page shows is kept.
      state = { ...next, project: projectId }; persist(); renderAll(); notice('Backup restored.');
    } catch { notice('That file is not a valid backup. Nothing was changed.', true); }
  } });
  $('settings').replaceChildren(
    el('div', { className: 'row' }, votersOf(state).map((p, i) => el('label', {}, `Voter ${i + 1} `, el('input', {
      type: 'text', maxLength: LIMITS.voterName, value: state.names[p],
      onchange: e => { state.names[p] = e.target.value.trim() || `Voter ${i + 1}`; persist(); renderVoters(); renderCards(); },
    })))),
    el('div', { className: 'row' },
      detail('Trip name', data.project.name, LIMITS.name, v => (v ? { name: v } : null)),
      detail('Arrival terminal', data.project.terminals.arrival, LIMITS.terminal, v => ({ terminals: { ...data.project.terminals, arrival: v } })),
      detail('Departure terminal', data.project.terminals.departure, LIMITS.terminal, v => ({ terminals: { ...data.project.terminals, departure: v } }))),
    syncBlock(),
    el('div', { className: 'row' },
      el('button', { type: 'button', onclick: () => { downloadBackup({ ...state, unsaved: 0 }); state.unsaved = 0; persist(); notice('Backup downloaded.'); } }, 'Download backup'),
      el('button', { type: 'button', onclick: () => file.click() }, 'Restore backup'), file),
    el('p', { className: 'small' }, 'Votes and names are shared with the family database, and this browser keeps a copy. Nothing else leaves this device. Clearing the browser\'s data deletes the local copy, though the family\'s copy stays online, so keep a backup of anything you cannot re-vote.'));
}

function renderAll() { renderVoters(); renderCriteria(); renderSettings(); renderAiStatus(); renderCards(); }

/**
 * Draw the map, or draw it again when activities were removed or restored.
 */
function drawMap() {
  map?.destroy();
  map = startMap(data.activities);
  // The cards were drawn before the map existed, so colour the pins for the first time here.
  map?.showVotes(state.votes[state.active]);
}

/** Everything the page needs once the family is signed in: the activities, the trip's votes, the map and the sync. */
async function start() {
  data = await loadTrip(projectId);
  if (!isReady(data)) return;
  state = load(projectId);
  $('f-area').append(...[...new Set(data.activities.map(a => a.area))].map(a => el('option', { value: a }, a)));
  for (const id of ['f-area', 'f-type', 'f-todo']) $(id).addEventListener('change', renderCards);
  renderAll();
  drawMap();
  // Keep syncing, and redraw if the other parent has changed anything.
  startSync(projectId, () => { state = load(projectId); renderAll(); }, showSync);
}

// Without a trip id there is nothing to show here, so the projects page is the place to go.
if (!projectId) location.replace('projects.html');
try {
  if (projectId && await readyFor(projectId)) await start();
} catch (e) {
  console.error(e);
  notice('The activities could not be loaded. Check your connection and reload the page.', true);
}
