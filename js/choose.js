import { LEVELS, PARENTS, downloadBackup, el, levelLabel, load, loadData, money, parseBackup, repoFor, sameCriteria, save } from './store.js';
import { createMap } from './map.js';

const $ = id => document.getElementById(id);
const LABELS = {
  snorkelling: 'Snorkelling', beaches: 'Beautiful beaches', steak: 'Good steakhouses', city: 'City sights',
  keys: 'The Keys', nature: 'Natural landscapes', alligators: 'Alligators',
};
const QUEUE = { low: 'Short queues', medium: 'Some queuing', high: 'Long queues' };
const THRILL = { mild: 'Mildly adventurous', high: 'Intense' };
const BASIS = { official: 'operator price', 'third-party': 'price from a guide', estimate: 'our estimate' };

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
  const ai = data.ai.scores[a.id];
  const other = PARENTS.find(p => p !== state.active);
  const mine = state.votes[state.active][a.id];
  const voted = mine !== undefined;
  const theirs = state.votes[other][a.id];
  const facts = [
    a.type === 'main' ? 'Main activity' : 'Light activity', `about ${a.hours}h`,
    `${money(a.cost)} for five${a.cost ? ` (${BASIS[a.costBasis]})` : ''}`, QUEUE[a.queue], THRILL[a.thrill], a.book && 'Book ahead',
  ].filter(Boolean);
  const node = el('article', { className: 'card', id: `a-${a.id}` },
    el('p', { className: 'area' }, a.area),
    el('h2', {}, a.name),
    el('p', {}, a.description),
    el('ul', { className: 'facts' }, facts.map(f => el('li', {}, f))),
    el('p', { className: 'tip' }, a.tip),
    a.evergladesFee && el('p', { className: 'tip' }, 'Park entry is extra: $35 per car, plus $100 for each person aged 16+ living outside the US. A $250 annual pass for non-residents covers both.'),
    el('div', { className: 'ai' },
      el('strong', {}, ai ? `Sonnet: ${levelLabel(ai.score)}` : 'Sonnet: pending'),
      ai && el('span', {}, ` ${ai.reason}`),
      ai?.warning && el('span', { className: 'warning' }, ` Check: ${ai.warning}`)),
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
    el('a', { href: a.url, target: '_blank', rel: 'noopener' }, 'Website'),
    el('span', { className: 'checked' }, ` details gathered ${a.checked}`));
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
    el('div', { className: 'row' },
      el('button', { type: 'button', onclick: () => { downloadBackup({ ...state, unsaved: 0 }); state.unsaved = 0; persist(); notice('Backup downloaded.'); } }, 'Download backup'),
      el('button', { type: 'button', onclick: () => file.click() }, 'Restore backup'), file),
    el('p', { className: 'small' }, 'Names and votes stay in this browser and are never uploaded. Clearing the browser\'s data deletes them, so keep a backup.'));
}

/**
 * Show the map and connect it to the cards, so that pointing at an activity highlights its pin.
 * If anything goes wrong, the map is hidden again and the rest of the page works without it.
 */
function startMap() {
  const box = $('map'), browse = $('browse'), cards = $('cards');
  try {
    // Leaflet measures the box, so it must have its final size before the map is created.
    box.hidden = false;
    browse.classList.add('with-map');
    map = createMap(box, data.activities);
  } catch (e) {
    console.error(e);
  }
  if (!map) {
    box.hidden = true;
    browse.classList.remove('with-map');
    return;
  }
  // The votes were drawn before the map existed, so colour the pins for the first time here.
  map.showVotes(state.votes[state.active]);

  // The map sticks just below the voter strip. The strip grows when long names wrap onto a second
  // line, so measure it instead of guessing. Guessing is for how long the drive to Key West takes.
  const strip = document.querySelector('.voter');
  new ResizeObserver(() => {
    document.documentElement.style.setProperty('--voter-height', `${strip.offsetHeight}px`);
  }).observe(strip);

  // One set of listeners on the whole list, not one per card: they survive every redraw.
  const show = e => {
    // card() gives each card the id "a-" followed by the activity's own id.
    const node = e.target.closest('.card');
    // In the gap between two cards, keep the last pin. Clearing it would make the map flicker.
    if (node) map.highlight(node.id.slice(2));
  };
  // Fingers also fire pointerover, when they are only trying to scroll. They use click instead.
  cards.addEventListener('pointerover', e => { if (e.pointerType !== 'touch') show(e); });
  cards.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch') map.clear(); });
  cards.addEventListener('click', show);
  // The same help for people who travel by Tab key.
  cards.addEventListener('focusin', show);
  cards.addEventListener('focusout', e => {
    if (e.relatedTarget && !cards.contains(e.relatedTarget)) map.clear();
  });
}

function renderAll() { renderVoters(); renderCriteria(); renderSettings(); renderAiStatus(); renderCards(); }

try {
  data = await loadData();
  $('f-area').append(...[...new Set(data.activities.map(a => a.area))].map(a => el('option', { value: a }, a)));
  for (const id of ['f-area', 'f-type', 'f-todo']) $(id).addEventListener('change', renderCards);
  renderAll();
  startMap();
} catch (e) {
  console.error(e);
  notice('The activities could not be loaded. Check your connection and reload the page.', true);
}
