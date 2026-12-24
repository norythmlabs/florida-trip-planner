import { bestPlans, combine, describePlans, isEligible, recommend } from './planner.js';
import { FLORIDA, blank, el, levelLabel, load, minutes, money, projectFromUrl, sameCriteria, save, votersOf } from './store.js';
import { groupSize, groupWord } from './project-form.js';
import { loadTrip } from './trip.js';
import { startSync } from './sync.js';
import { isReady, readyFor } from './gate.js';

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

const airport = way => data.project.airports[way];
/** The terminal in brackets, if somebody filled it in. */
const terminal = way => { const t = data.project.terminals?.[way]; return t ? ` (${t})` : ''; };

/** What to book in each area. A room for two needs no word like "suite", however romantic the trip. */
function roomTip() {
  const t = data.project.travellers;
  if (t.children.length) return `Look for a family room or suite for ${groupWord(t)} in each area.`;
  return groupSize(t) <= 2 ? `Look for a room for ${groupWord(t)} in each area.` : `Look for rooms for ${groupWord(t)} in each area.`;
}

const KINDS = {
  arrival: d => `Land in ${airport('arrival').city}${terminal('arrival')}, drive to the ${baseName(d.base)} hotel`,
  departure: d => `Leave the ${baseName(d.base)} hotel for ${airport('departure').city} airport${terminal('departure')}`,
  move: d => `Move from ${baseName(d.from)} to ${baseName(d.base)}`,
  rest: d => `Rest day in ${baseName(d.base)}`,
  full: d => (d.items.length ? `From ${baseName(d.base)}` : `Free day in ${baseName(d.base)}`),
};

function votesTable(list, caption) {
  const cell = v => el('td', { className: v === undefined ? 'none' : `t${v}` }, v === undefined ? 'None' : levelLabel(v));
  return el('div', { className: 'scroll' }, el('table', { className: 'votes-table' },
    el('caption', {}, caption),
    el('thead', {}, el('tr', {}, ['Activity', ...votersOf(state).map(p => state.names[p]), 'Sonnet', 'Average'].map(h => el('th', { scope: 'col' }, h)))),
    el('tbody', {}, list.map(a => el('tr', {},
      el('th', { scope: 'row' }, a.name, el('small', {}, ` ${a.area}, ${money(a.cost)}`)),
      votersOf(state).map(p => cell(a.votes[p])), cell(a.votes.ai),
      el('td', {}, a.score === null ? '' : signed(a.score), !a.complete && el('small', {}, ' partial')))))));
}

/**
 * One option under "How many hotels?": the recommended trip with its totals, or another trip with
 * what it gains and loses. The words come from describePlans() in js/planner.js.
 *
 * @param {object} option One entry from describePlans().
 * @param {boolean} on    True if this trip is the one shown on the rest of the page.
 */
function hotelCard({ plan, recommended, lessDriving, match, facts }, on) {
  const lines = recommended
    ? [plural(plan.chosen.length, 'activity').replace('activitys', 'activities'), `${minutes(plan.drive)} of driving in total`]
    : facts;
  return el('li', { className: on ? 'on' : '' },
    recommended && el('span', { className: 'badge' }, 'Recommended'),
    lessDriving && el('span', { className: 'badge less' }, 'Less driving'),
    el('h3', {}, plural(plan.route.length, 'hotel')),
    el('p', {}, plan.route.map((b, i) => `${baseName(b)} (${plural(plan.nights[i], 'night')})`).join(' → ')),
    el('ul', {}, lines.map(f => el('li', {}, f)), el('li', {}, match)),
    on ? el('p', { className: 'shown' }, 'Shown on this page')
      : el('button', { type: 'button', onclick: () => {
        shown = plan.route.length;
        render();
        // The button has just disappeared, and the trip is described from the top of the page.
        // Moving the focus there takes keyboard and screen reader users along for the ride.
        $('trip-title').focus();
      } }, 'See this trip'));
}

function render() {
  // Always the usual 90%. Older versions had a slider for it; a value it saved is ignored on
  // purpose, because nobody could see or change it any more.
  const pick = recommend(plans);
  const plan = plans.find(p => p.route.length === shown) ?? pick;
  const byScore = (a, b) => b.score - a.score;
  const chosen = new Set(plan.chosen.map(a => a.id));
  const missed = scored.filter(a => isEligible(a) && !chosen.has(a.id)).sort(byScore);
  const vetoed = scored.filter(a => a.vetoed);
  const cost = plan.chosen.reduce((s, a) => s + a.cost, 0);
  const everglades = plan.chosen.some(a => a.evergladesFee);

  $('plan').replaceChildren(
    el('section', {},
      el('h2', { id: 'trip-title', tabIndex: -1 }, plan === pick ? `Recommended: ${plural(plan.route.length, 'hotel')}` : `Alternative: ${plural(plan.route.length, 'hotel')}`),
      el('ol', { className: 'route' }, plan.route.map((b, i) => el('li', {}, el('strong', {}, baseName(b)), el('span', {}, plural(plan.nights[i], 'night'))))),
      el('p', {}, `${plural(plan.chosen.length, 'activity').replace('activitys', 'activities')}, ${minutes(plan.drive)} of driving in total, about $${cost.toLocaleString('en-US')} for activities. ${roomTip()}`),
      everglades && el('p', { className: 'note' }, 'Everglades entry is not in that total: $35 per car, plus $100 for each person aged 16+ living outside the US. A $250 annual pass for non-residents covers both.')),

    el('section', {},
      el('h2', {}, 'How many hotels?'),
      el('p', {}, 'Changing hotel brings more places within reach, but means more packing. We recommend the fewest hotels that still cover nearly all your favourites.'),
      el('ul', { className: 'options' }, describePlans(plans, pick).map(o => hotelCard(o, o.plan === plan)))),

    el('section', {},
      el('h2', {}, 'Day by day'),
      // Other trips have their dates from the start, because the research depends on the season.
      projectId === FLORIDA && el('label', {}, 'Arrival date ', el('input', { type: 'date', value: state.startDate, onchange: e => { state.startDate = e.target.value; save(state); render(); } })),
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
  data = await loadTrip(projectId);
  if (!isReady(data)) return;
  state = load(projectId);
  // This page is worked out once, so the simplest way to show newer votes is to load the page again.
  // startSync() only calls this when the family's votes have really changed.
  startSync(projectId, () => location.reload());
  scored = data.activities.map(a => combine(a, {
    ai: data.ai.scores[a.id]?.score, ...Object.fromEntries(votersOf(state).map(p => [p, state.votes[p][a.id]])),
  }));
  const count = p => Object.keys(state.votes[p]).filter(id => data.activities.some(a => a.id === id)).length;
  const notes = [];
  for (const p of votersOf(state)) if (count(p) < data.activities.length) notes.push(`${state.names[p]} has voted on ${count(p)} of ${data.activities.length}.`);
  if (!data.ai.criteria) notes.push('Sonnet has not scored the activities yet.');
  else if (!sameCriteria(data.ai.criteria, state.criteria ?? data.criteria)) notes.push('Sonnet\'s scores use older criteria.');
  if (notes.length) $('notice').replaceChildren(el('p', { className: 'note' }, `${notes.join(' ')} The plan uses the votes available so far.`));
  plans = bestPlans(scored, data.places);
  if (plans.length) render();
  // Liked activities but no route at all: rare, and only when the driving limits rule out every hotel.
  else if (scored.some(isEligible)) $('plan').replaceChildren(el('p', {}, 'No route fits this trip: the hotel areas are too far from the airports, or the trip is too short.'));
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
