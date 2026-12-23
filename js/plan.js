import { bestPlans, combine, isEligible, recommend } from './planner.js';
import { blank, el, levelLabel, load, loadData, minutes, money, projectFromUrl, sameCriteria, save } from './store.js';
import { startSync } from './sync.js';
import { readyFor } from './gate.js';

const $ = id => document.getElementById(id);
/** The trip this page plans, from ?project=<id>. Without one, the projects page takes over. */
const projectId = projectFromUrl();
// Empty until start() has loaded the trip. The gate in js/gate.js stops the page before that.
let state = blank();
let data, scored, plans, shown;

const baseName = b => data.places.bases[b];
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const signed = n => (n > 0 ? '+' : '') + n.toFixed(1);

function dayTitle(i) {
  if (!state.startDate) return `Day ${i + 1}`;
  const [y, m, d] = state.startDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + i)).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}

const KINDS = {
  arrival: d => `Land in Miami, drive to the ${baseName(d.base)} hotel`,
  departure: d => `Leave the ${baseName(d.base)} hotel for Miami airport`,
  move: d => `Move from ${baseName(d.from)} to ${baseName(d.base)}`,
  rest: d => `Rest day in ${baseName(d.base)}`,
  full: d => (d.items.length ? `From ${baseName(d.base)}` : `Free day in ${baseName(d.base)}`),
};

function votesTable(list, caption) {
  const cell = v => el('td', { className: v === undefined ? 'none' : `t${v}` }, v === undefined ? 'None' : levelLabel(v));
  return el('div', { className: 'scroll' }, el('table', { className: 'votes-table' },
    el('caption', {}, caption),
    el('thead', {}, el('tr', {}, ['Activity', state.names.p1, state.names.p2, 'Sonnet', 'Average'].map(h => el('th', { scope: 'col' }, h)))),
    el('tbody', {}, list.map(a => el('tr', {},
      el('th', { scope: 'row' }, a.name, el('small', {}, ` ${a.area}, ${money(a.cost)}`)),
      cell(a.votes.p1), cell(a.votes.p2), cell(a.votes.ai),
      el('td', {}, a.score === null ? '' : signed(a.score), !a.complete && el('small', {}, ' partial')))))));
}

function render() {
  const best = Math.max(...plans.map(p => p.value));
  const pick = recommend(plans, state.threshold / 100);
  const plan = plans.find(p => p.route.length === shown) ?? pick;
  const byScore = (a, b) => b.score - a.score;
  const chosen = new Set(plan.chosen.map(a => a.id));
  const missed = scored.filter(a => isEligible(a) && !chosen.has(a.id)).sort(byScore);
  const vetoed = scored.filter(a => a.vetoed);
  const cost = plan.chosen.reduce((s, a) => s + a.cost, 0);
  const everglades = plan.chosen.some(a => a.evergladesFee);

  const threshold = el('input', { type: 'range', min: '50', max: '100', step: '5', value: String(state.threshold), onchange: e => {
    state.threshold = +e.target.value; shown = undefined; save(state); render(); $('threshold')?.focus();
  }, id: 'threshold' });

  $('plan').replaceChildren(
    el('section', {},
      el('h2', {}, plan === pick ? `Recommended: ${plural(plan.route.length, 'hotel')}` : `Alternative: ${plural(plan.route.length, 'hotel')}`),
      el('ol', { className: 'route' }, plan.route.map((b, i) => el('li', {}, el('strong', {}, baseName(b)), el('span', {}, plural(plan.nights[i], 'night'))))),
      el('p', {}, `${plural(plan.chosen.length, 'activity').replace('activitys', 'activities')}, ${minutes(plan.drive)} of driving in total, about $${cost.toLocaleString('en-US')} for activities. Look for a family room or suite for five in each area.`),
      everglades && el('p', { className: 'note' }, 'Everglades entry is not in that total: $35 per car, plus $100 for each person aged 16+ living outside the US. A $250 annual pass for non-residents covers both.')),

    el('section', {},
      el('h2', {}, 'Is another hotel worth it?'),
      el('p', {}, 'Each row is the best trip with that number of hotels. 100% is the best score any of them reaches.'),
      el('div', { className: 'scroll' }, el('table', { className: 'compare' },
        el('thead', {}, el('tr', {}, ['Hotels', 'Where', 'Activities', 'Score', 'Driving', ''].map(h => el('th', { scope: 'col' }, h)))),
        el('tbody', {}, plans.map(p => el('tr', { className: p === plan ? 'on' : '' },
          el('th', { scope: 'row' }, String(p.route.length)),
          el('td', {}, p.route.map((b, i) => `${baseName(b)} (${p.nights[i]})`).join(' → ')),
          el('td', {}, String(p.chosen.length)),
          el('td', {}, `${Math.round(100 * p.value / best)}%`),
          el('td', {}, minutes(p.drive)),
          el('td', {}, p === plan ? 'Shown' : el('button', { type: 'button', onclick: () => { shown = p.route.length; render(); } }, 'Show'))))))),
      el('label', { className: 'slider' }, el('span', {}, `Recommend the fewest hotels that reach ${state.threshold}% of the best score`), threshold)),

    el('section', {},
      el('h2', {}, 'Day by day'),
      el('label', {}, 'Arrival date ', el('input', { type: 'date', value: state.startDate, onchange: e => { state.startDate = e.target.value; save(state); render(); } })),
      el('ol', { className: 'days' }, plan.days.map((d, i) => el('li', { className: d.kind },
        el('span', { className: 'date' }, dayTitle(i)),
        el('div', {}, el('strong', {}, KINDS[d.kind](d)),
          d.items.length ? el('ul', {}, d.items.map(a => el('li', {}, a.name, d.kind === 'move' ? ' (on the way)' : '', a.book ? el('small', {}, ' book ahead') : ''))) : null),
        el('span', { className: 'drive' }, d.drive ? `${minutes(d.drive)} drive` : 'No drive')))),
      el('p', { className: 'small' }, 'Day trips stay within 2h of driving, there and back. Hotel moves stay within 4h. Times are estimates without live traffic, so check them in a maps app. Swap days freely within the same hotel, for example around closing days, tides and weather.')),

    el('section', {},
      el('h2', {}, 'Votes'),
      votesTable([...plan.chosen].sort(byScore), 'In the trip'),
      missed.length ? votesTable(missed, 'Liked, but does not fit this route') : null,
      vetoed.length ? votesTable(vetoed, 'Removed by a "No way"') : null));
}

/** Work the trip out once the family is signed in. */
async function start() {
  data = await loadData();
  state = load(projectId);
  // This page is worked out once, so the simplest way to show newer votes is to load the page again.
  // startSync() only calls this when the family's votes have really changed.
  startSync(projectId, () => location.reload());
  scored = data.activities.map(a => combine(a, { ai: data.ai.scores[a.id]?.score, p1: state.votes.p1[a.id], p2: state.votes.p2[a.id] }));
  const count = p => Object.keys(state.votes[p]).filter(id => data.activities.some(a => a.id === id)).length;
  const notes = [];
  for (const p of ['p1', 'p2']) if (count(p) < data.activities.length) notes.push(`${state.names[p]} has voted on ${count(p)} of ${data.activities.length}.`);
  if (!data.ai.criteria) notes.push('Sonnet has not scored the activities yet.');
  else if (!sameCriteria(data.ai.criteria, state.criteria ?? data.criteria)) notes.push('Sonnet\'s scores use older criteria.');
  if (notes.length) $('notice').replaceChildren(el('p', { className: 'note' }, `${notes.join(' ')} The plan uses the votes available so far.`));
  plans = bestPlans(scored, data.places);
  if (plans.length) render();
  else $('plan').replaceChildren(el('p', {}, 'No activity has a positive score yet. ', el('a', { href: `index.html?project=${encodeURIComponent(projectId)}` }, 'Vote on a few first.')));
}

// Without a trip id there is nothing to plan here, so the projects page is the place to go.
if (!projectId) location.replace('projects.html');
try {
  if (projectId && await readyFor(projectId)) await start();
} catch (e) {
  console.error(e);
  $('plan').replaceChildren(el('p', { className: 'note bad' }, 'The plan could not be worked out. Check your connection and reload the page.'));
}
