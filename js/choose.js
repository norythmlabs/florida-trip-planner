import { LEVELS, PARENTS, downloadBackup, el, levelLabel, load, loadData, parseBackup, repoFor, sameCriteria, save } from './store.js';
import { aiOpinion, details, source } from './card.js';
import { startMap } from './map.js';
import { configured, isSignedIn, lastSynced, signIn, signOut, startSync, syncNow } from './sync.js';

const $ = id => document.getElementById(id);
const LABELS = {
  snorkelling: 'Snorkelling', beaches: 'Beautiful beaches', steak: 'Good steakhouses', city: 'City sights',
  keys: 'The Keys', nature: 'Natural landscapes', alligators: 'Alligators',
};

let state = load();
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
  $('voters').replaceChildren(...PARENTS.map(p => el('button', {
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
  const other = PARENTS.find(p => p !== state.active);
  const mine = state.votes[state.active][a.id];
  const voted = mine !== undefined;
  const theirs = state.votes[other][a.id];
  const node = el('article', { className: 'card', id: `a-${a.id}` },
    details(a),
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
    el('p', { className: 'other' }, theirs === undefined
      ? `${state.names[other]} has not voted yet.`
      : voted ? `${state.names[other]}: ${levelLabel(theirs)}` : `${state.names[other]} has voted. Vote to see it.`),
    source(a));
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

function refreshScores() {
  const repo = repoFor(state);
  if (!repo) { notice('Enter your GitHub repository under "Names and backup" first. Once published, the app finds it by itself.', true); return; }
  const body = `Submit this issue to refresh the AI scores. It is public and contains only the criteria below.\n\n\`\`\`json\n${JSON.stringify(criteria(), null, 2)}\n\`\`\`\n`;
  window.open(`https://github.com/${repo}/issues/new?${new URLSearchParams({ title: '[AI scores] Refresh', body })}`, '_blank', 'noopener');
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
      Object.entries(c.weights).map(([k, v]) => slider(LABELS[k] ?? k, v, x => changeCriteria(n => { n.weights[k] = x; }))),
      c.custom.map((x, i) => slider(x.label, x.weight, v => changeCriteria(n => { n.custom[i].weight = v; }),
        el('button', { type: 'button', className: 'link', 'aria-label': `Remove ${x.label}`, onclick: () => changeCriteria(n => n.custom.splice(i, 1), true) }, 'Remove')))),
    el('form', { className: 'row', onsubmit: add }, input, el('button', {}, 'Add criterion')),
    el('div', { className: 'row' },
      select('Queues we accept', { low: 'Short only', medium: 'Up to about 30 min', high: 'Long is fine' }, c.maxQueue, v => changeCriteria(n => { n.maxQueue = v; })),
      select('Thrills we accept', { none: 'None', mild: 'Mild, nothing sensational', high: 'Intense is fine' }, c.maxThrill, v => changeCriteria(n => { n.maxThrill = v; }))),
    el('div', { className: 'row' },
      el('button', { type: 'button', className: 'primary', onclick: refreshScores }, 'Refresh AI scores'),
      el('button', { type: 'button', onclick: () => { state.criteria = null; persist(); renderCriteria(); renderAiStatus(); } }, 'Back to defaults')),
    el('p', { className: 'small' }, 'This opens a filled-in GitHub page. Press the submit button there, then reload this page after two or three minutes. That page is public, so do not add personal details to a criterion.'));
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

/** True if this device has any votes. Signing in can then replace them, so the form asks first. */
const hasLocalVotes = () => PARENTS.some(p => Object.keys(state.votes[p]).length > 0);

function signInForm() {
  const email = el('input', { type: 'email', autocomplete: 'username', required: true, 'aria-label': 'Family email' });
  const password = el('input', { type: 'password', autocomplete: 'current-password', required: true, 'aria-label': 'Family password' });
  return el('form', { className: 'row', onsubmit: async e => {
    e.preventDefault();
    if (hasLocalVotes() && !confirm('Votes on this device will be replaced by the family\'s votes online, if there are any. Download a backup first if you want to keep them. Continue?')) return;
    try {
      await signIn(email.value.trim(), password.value);
      password.value = '';
      notice('Signed in. Votes are syncing.');
      renderSettings();
      await syncNow();
    } catch (error) {
      notice(error.status === 400 ? 'That email or password is not right.' : 'Could not reach the family database. Check your connection and try again.', true);
    }
  } },
  el('label', {}, 'Family email ', email),
  el('label', {}, 'Password ', password),
  el('button', {}, 'Sign in and sync'));
}

/** The sign-in form, or the sync status once signed in. Absent entirely until the site has a database. */
function syncBlock() {
  if (!configured()) return false;
  if (!isSignedIn()) return el('div', {}, signInForm(),
    el('p', { className: 'small' }, 'Sign in with the family account to share votes between computers. Each parent can vote on their own device.'));
  const when = lastSynced();
  const last = when ? `Last synced ${when.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.` : 'Not synced yet.';
  return el('div', { className: 'row' },
    el('p', { className: 'small', id: 'sync-status' }, `Shared with the family. ${last}`),
    el('button', { type: 'button', onclick: async () => { showSync('Syncing…'); await syncNow(); } }, 'Sync now'),
    el('button', { type: 'button', onclick: () => {
      signOut();
      renderSettings();
      notice('Signed out. Votes stay on this device only.');
    } }, 'Sign out'));
}

function renderSettings() {
  const file = el('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: async e => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const next = parseBackup(await f.text());
      if (!confirm('Replace all votes and settings on this device with the backup?')) return;
      state = next; persist(); renderAll(); notice('Backup restored.');
    } catch { notice('That file is not a valid backup. Nothing was changed.', true); }
  } });
  $('settings').replaceChildren(
    el('div', { className: 'row' }, PARENTS.map((p, i) => el('label', {}, `Name ${i + 1} `, el('input', {
      type: 'text', maxLength: 30, value: state.names[p],
      onchange: e => { state.names[p] = e.target.value.trim() || `Parent ${i + 1}`; persist(); renderVoters(); renderCards(); },
    })))),
    !/\.github\.io$/i.test(location.hostname) && el('label', {}, 'GitHub repository (owner/name) ', el('input', {
      type: 'text', value: state.repo,
      onchange: e => {
        const v = e.target.value.trim();
        if (v && !/^[\w.-]+\/[\w.-]+$/.test(v)) { notice('Write the repository as owner/name.', true); return; }
        state.repo = v; persist(); notice('');
      },
    })),
    syncBlock(),
    el('div', { className: 'row' },
      el('button', { type: 'button', onclick: () => { downloadBackup({ ...state, unsaved: 0 }); state.unsaved = 0; persist(); notice('Backup downloaded.'); } }, 'Download backup'),
      el('button', { type: 'button', onclick: () => file.click() }, 'Restore backup'), file),
    el('p', { className: 'small' }, 'Votes and names stay in this browser. Once signed in, they are also shared with the family database, and nothing else leaves this device. Clearing the browser\'s data deletes the local copy, so keep a backup.'));
}

function renderAll() { renderVoters(); renderCriteria(); renderSettings(); renderAiStatus(); renderCards(); }

try {
  data = await loadData();
  $('f-area').append(...[...new Set(data.activities.map(a => a.area))].map(a => el('option', { value: a }, a)));
  for (const id of ['f-area', 'f-type', 'f-todo']) $(id).addEventListener('change', renderCards);
  renderAll();
  map = startMap(data.activities);
  // The votes were drawn before the map existed, so colour the pins for the first time here.
  map?.showVotes(state.votes[state.active]);
  // Pull the family's latest votes, and redraw if the other parent has changed anything.
  startSync(() => { state = load(); renderAll(); }, showSync);
} catch (e) {
  console.error(e);
  notice('The activities could not be loaded. Check your connection and reload the page.', true);
}
