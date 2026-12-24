/*
 * compare.js: the Compare page, where all opinions meet.
 *
 * Shows every activity with the score of each voter, the AI's score and the average, best first.
 * The map uses the same colours as on the Choose page, but for the average. Nothing can be changed
 * here: votes are made on the Choose page and only read by this one.
 *
 * The average comes from combine() in js/planner.js, the same function that Our trip uses, so the
 * two pages cannot disagree about the numbers. The family still can.
 */
import { averageLevel, combine } from './planner.js';
import { blank, el, levelLabel, load, projectFromUrl, votersOf } from './store.js';
import { loadTrip } from './trip.js';
import { aiOpinion, details, source } from './card.js';
import { startMap } from './map.js';
import { startSync } from './sync.js';
import { isReady, readyFor } from './gate.js';

const $ = id => document.getElementById(id);

/** The trip this page shows, from ?project=<id>. Without one, the projects page takes over. */
const projectId = projectFromUrl();
// Empty until start() has loaded the trip. The gate in js/gate.js stops the page before that.
let state = blank();
let data;
let scored; // the activities, each with its votes, average and veto
let map = null;

/** Write a score with its sign, such as +1.3. Averages of three votes rarely come out round. */
const signed = n => (n > 0 ? '+' : '') + (Number.isInteger(n) ? n : n.toFixed(1));

/** The colour class for a level: the same three answers as on the map. No opinion gets no colour. */
const colour = level => (level === undefined ? '' : level > 0 ? 'yes' : level < 0 ? 'no' : 'maybe');

/** One box in the row of scores. `score` may be undefined (not voted) or null (nobody voted). */
function scoreBox(name, score, extra = '') {
  const level = averageLevel(score);
  return el('li', { className: `${colour(level)} ${extra}`.trim() },
    el('span', { className: 'who' }, name),
    el('strong', {}, level === undefined ? '–' : signed(score)),
    el('small', {}, levelLabel(level)));
}

/** One activity: the usual description, then who thinks what. */
function card(a) {
  const voters = votersOf(state);
  const missing = voters.filter(p => a.votes[p] === undefined).map(p => state.names[p]);
  if (a.votes.ai === undefined) missing.push('AI');
  const against = voters.filter(p => a.votes[p] === -2).map(p => state.names[p]);
  // The "a-" in front of the id is what the map listeners in js/map.js look for.
  return el('article', { className: 'card', id: `a-${a.id}` },
    details(a, data.project),
    el('ul', { className: 'scores', 'aria-label': `Scores for ${a.name}` },
      voters.map(p => scoreBox(state.names[p], a.votes[p])),
      scoreBox('AI', a.votes.ai),
      scoreBox('Average', a.score, 'average')),
    // An average of one or two opinions can still change a lot, so say when it is incomplete.
    missing.length > 0 && el('p', { className: 'other' }, `Still missing: ${missing.join(', ')}.`),
    // Without this line, a green average that never shows up in the trip would look like a bug.
    against.length > 0 && el('p', { className: 'note bad' }, `Left out of the trip: "No way" from ${against.join(' and ')}.`),
    aiOpinion(data.ai.scores[a.id]),
    source(a));
}

/** Draw the cards that pass the filters, highest average first. */
function renderCards() {
  const area = $('f-area').value, type = $('f-type').value;
  const list = scored.filter(a => (!area || a.area === area) && (!type || a.type === type))
    // Activities without any opinion go last. Equal scores keep the order of the Choose page.
    .sort((a, b) => (b.score ?? -Infinity) - (a.score ?? -Infinity) || 0);
  $('count').textContent = list.length ? `${list.length} activities, highest average first` : 'Nothing matches these filters.';
  map?.clear();
  $('cards').replaceChildren(...list.map(card));
}

/** Everyone's opinion of one activity, the AI first. Someone who has not voted counts as undefined. */
const opinions = id => ({ ai: data.ai.scores[id]?.score, ...Object.fromEntries(votersOf(state).map(p => [p, state.votes[p][id]])) });

/** Work out the averages from the saved votes, then draw everything that depends on them. */
function render() {
  scored = data.activities.map(a => combine(a, opinions(a.id)));
  const count = p => scored.filter(a => a.votes[p] !== undefined).length;
  $('progress').textContent = votersOf(state).map(p => `${state.names[p]}: ${count(p)} of ${scored.length} voted`).join(' · ');
  renderCards();
  colourPins();
}

/** The map expects one of the five levels per activity, so round each average to the nearest one. */
function colourPins() {
  map?.showVotes(Object.fromEntries(scored.map(a => [a.id, averageLevel(a.score)])));
}

/** Everything the page needs once the family is signed in. */
async function start() {
  data = await loadTrip(projectId);
  if (!isReady(data)) return;
  state = load(projectId);
  $('f-area').append(...[...new Set(data.activities.map(a => a.area))].map(a => el('option', { value: a }, a)));
  for (const id of ['f-area', 'f-type']) $(id).addEventListener('change', renderCards);
  render();
  map = startMap(data.activities);
  colourPins();

  // Votes may change while this page is open in another tab, or while it waits in the browser's
  // "back" memory. Read them again in both cases: old news is only charming in a museum.
  const again = () => { state = load(projectId); render(); };
  window.addEventListener('storage', again);
  window.addEventListener('pageshow', e => { if (e.persisted) again(); });
  // Fetch the family's latest votes. This page only reads, so it never uploads anything.
  startSync(projectId, again);
}

// Without a trip id there is nothing to show here, so the projects page is the place to go.
if (!projectId) location.replace('projects.html');
try {
  if (projectId && await readyFor(projectId)) await start();
} catch (e) {
  console.error(e);
  $('notice').replaceChildren(el('p', { className: 'note bad' }, 'The activities could not be loaded. Check your connection and reload the page.'));
}
