/*
 * projects.js: the list of trips on projects.html.
 *
 * Shows each trip with its voting progress and links to its three pages. A trip that is still being
 * researched shows how far it is instead, and one whose research failed shows why, with a button
 * to try again. While anything is being researched, the list refreshes itself.
 */
import { readyFor } from './gate.js';
import { isStuck, listTrips, research } from './trip.js';
import { el } from './store.js';

const $ = id => document.getElementById(id);
/** How often to look at the progress of a running research. */
const EVERY_MS = 5000;
/** The steps of the research, as the server names them, in order. */
const STEPS = { areas: 'Finding areas to stay', sites: 'Finding places to visit', locate: 'Working out driving times', score: 'Scoring with Claude' };

/** A date as the family reads it, such as "21 Jul 2026". */
const day = iso => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Sentence for the dates, or a note that they are not decided. */
function datesOf(p) {
  if (p.start_date && p.end_date) return `${day(p.start_date)} to ${day(p.end_date)}`;
  return p.start_date ? `From ${day(p.start_date)}` : 'Dates not set yet';
}

/** The four steps, with the current one marked. */
function steps(job) {
  const now = Object.keys(STEPS).indexOf(job?.step ?? 'areas');
  return el('ol', { className: 'steps' }, Object.values(STEPS).map((label, i) => el('li', { className: i === now ? 'now' : i > now ? 'later' : '' },
    `${i < now ? '✓' : i === now ? '…' : '·'} ${label}`, i === now && job?.progress ? ` (${job.progress})` : '')));
}

/** "Try again" continues from the step that failed, so finished steps are not paid for twice. */
function tryAgain(project) {
  return el('button', { type: 'button', className: 'primary', onclick: async e => {
    const button = e.currentTarget;
    button.disabled = true;
    try {
      await research('resume', { projectId: project.id });
      $('notice').replaceChildren();
    } catch (error) {
      console.error(error);
      $('notice').replaceChildren(el('p', { className: 'note bad' }, error.friendly ? error.message : 'That did not work. Check your connection and try again.'));
    }
    await refresh();
    // Still on the page? Then nothing changed, and the button must work again.
    button.disabled = false;
  } }, 'Try again');
}

/** One card: the trip, then either its research or its votes and pages. */
function card({ project: p, job, total, voted }) {
  const id = encodeURIComponent(p.id);
  const ready = p.status === 'ready';
  const stuck = !ready && p.status !== 'failed' && isStuck(job);
  return el('article', { className: 'card' },
    el('h2', {}, ready ? el('a', { href: `index.html?project=${id}` }, p.name) : p.name),
    el('p', { className: 'small' }, [p.destination, datesOf(p)].filter(Boolean).join(' · ')),
    !ready && steps(job),
    !ready && p.status !== 'failed' && !stuck && el('p', { className: 'small' }, 'This takes several minutes. You can close this page.'),
    (p.status === 'failed' || stuck) && [
      el('p', { className: 'note bad' }, stuck ? 'The research stopped without an answer.' : job?.error ?? 'The research stopped.'),
      tryAgain(p)],
    ready && el('p', { className: 'other' }, p.voters.map(v => `${v.name}: ${voted[v.id] ?? 0} of ${total} voted`).join(' · ')),
    ready && el('nav', { className: 'row', 'aria-label': `Pages for ${p.name}` },
      el('a', { href: `index.html?project=${id}` }, 'Choose'),
      el('a', { href: `compare.html?project=${id}` }, 'Compare'),
      el('a', { href: `plan.html?project=${id}` }, 'Our trip')));
}

let timer = null;
let last = '';
async function refresh() {
  clearTimeout(timer);
  let again = false;
  try {
    const trips = await listTrips();
    again = trips.some(t => t.project.status === 'researching');
    // Redraw only when something changed, or a button could vanish from under a finger.
    const now = JSON.stringify(trips) + trips.some(t => isStuck(t.job));
    if (now !== last) $('projects').replaceChildren(...trips.map(card));
    last = now;
    if (!trips.length) $('notice').replaceChildren(el('p', { className: 'note' }, 'No trips yet. Create the first one.'));
  } catch (error) {
    console.error(error);
    // A hiccup while watching the progress is not worth alarming anyone. Failing at the start is.
    if (!last) $('notice').replaceChildren(el('p', { className: 'note bad' }, 'The trips could not be loaded. Check your connection and reload the page.'));
    else again = true;
  }
  if (again) timer = setTimeout(refresh, EVERY_MS);
}

if (await readyFor(null)) await refresh();
