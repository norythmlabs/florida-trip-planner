/*
 * projects.js: the list of trips on projects.html.
 *
 * Shows each trip with its voting progress, and links to its three pages. The list needs the
 * family to be signed in, so it starts with the gate (js/gate.js), which shows a sign-in form
 * instead when needed.
 *
 * The number of activities is the one in data/activities.json. That is right for the Florida trip,
 * the only one with venues so far. Later trips will bring their own venues, and this count will
 * then come from each trip.
 */
import { readyFor } from './gate.js';
import { listProjects, listVotes } from './sync.js';
import { el, loadData } from './store.js';

const $ = id => document.getElementById(id);

/** A date as the family reads it, such as "21 Jul 2026", or a note when no date is set yet. */
const day = iso => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');

/** Sentence for the dates, or a note that they are not decided. */
function datesOf(p) {
  if (p.start_date && p.end_date) return `${day(p.start_date)} to ${day(p.end_date)}`;
  if (p.start_date) return `From ${day(p.start_date)}`;
  return 'Dates not set yet';
}

/** One card: the trip, its progress and the three pages for it. */
function card(p, total, counts) {
  const id = encodeURIComponent(p.id);
  const progress = (p.voters ?? []).map(v => `${v.name}: ${counts.get(`${p.id}|${v.id}`) ?? 0} of ${total} voted`).join(' · ');
  return el('article', { className: 'card' },
    el('h2', {}, el('a', { href: `index.html?project=${id}` }, p.name)),
    el('p', { className: 'small' }, [p.destination, datesOf(p)].filter(Boolean).join(' · ')),
    el('p', { className: 'other' }, progress || 'No voters yet.'),
    el('nav', { className: 'row', 'aria-label': `Pages for ${p.name}` },
      el('a', { href: `index.html?project=${id}` }, 'Choose'),
      el('a', { href: `compare.html?project=${id}` }, 'Compare'),
      el('a', { href: `plan.html?project=${id}` }, 'Our trip')));
}

async function main() {
  // Without a sign-in there is nothing to list, so the gate shows the form and this page stops.
  if (!(await readyFor(null))) return;
  const [projects, votes, data] = await Promise.all([listProjects(), listVotes(), loadData()]);
  // Count each voter's votes in each trip: "project|voter" → number.
  const counts = new Map();
  for (const v of votes) {
    const key = `${v.project_id}|${v.voter}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  if (projects.length === 0) {
    $('notice').replaceChildren(el('p', { className: 'note' }, 'No trips yet.'));
    return;
  }
  $('projects').replaceChildren(...projects.map(p => card(p, data.activities.length, counts)));
}

main().catch(error => {
  console.error(error);
  $('notice').replaceChildren(el('p', { className: 'note bad' }, 'The trips could not be loaded. Check your connection and reload the page.'));
});
