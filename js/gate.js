/*
 * gate.js: the door in front of every trip page.
 *
 * Trips are shared only with the family, so no page shows a trip until the family has signed in.
 * Each page calls readyFor() first. It either says "carry on" (signed in, and the trip has been
 * synced once) or replaces the page's <main> with a sign-in form and says "stop". The page then
 * does nothing more, because its boxes are gone.
 *
 * Also gives every link to a trip page its ?project= part, so that moving between Choose, Compare
 * and Our trip stays on the same trip.
 */
import { configured, isSignedIn, signIn, syncNow } from './sync.js';
import { el, load, votersOf } from './store.js';

/** Pages that take a trip. The projects page is the only one that does not, and it is not linked this way. */
const TRIP_PAGES = /^(index|compare|plan)\.html$/;

/**
 * Add ?project=<id> to every link to a trip page, so the links keep the trip the user is looking at.
 * Links that already have a query are left alone. Safe to call more than once.
 */
function linkTrip(projectId) {
  for (const a of document.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href');
    if (TRIP_PAGES.test(href)) a.setAttribute('href', `${href}?project=${encodeURIComponent(projectId)}`);
  }
}

/** Replace the page's main part with one message, for the cases where the page cannot go on. */
function showMessage(title, text, link = null) {
  document.querySelector('main')?.replaceChildren(el('h1', {}, title), el('p', { className: 'lead' }, text, ' ', link));
}

/**
 * Check that the research of a trip has finished, and put the trip's name in the top bar.
 *
 * @param {object} data From loadTrip().
 * @returns {boolean} False if there is nothing to show yet. The page then holds an explanation instead.
 */
export function isReady({ project, places }) {
  document.querySelector('.top strong').textContent = project.name;
  if (project.status === 'ready' && places) return true;
  showMessage(project.status === 'failed' ? 'The research did not finish' : 'Still looking for activities',
    project.status === 'failed' ? 'The list of trips shows what went wrong, and lets you try again.' : 'This page fills in when the research is ready.',
    el('a', { href: 'projects.html' }, 'See the progress'));
  return false;
}

/**
 * The sign-in form. After a good sign-in the page reloads, so the sync and the drawing start from
 * the top, with nothing left over from the signed-out version.
 *
 * @param {string|null} projectId The trip to come back to, or null on the projects page.
 */
function showSignIn(projectId) {
  const email = el('input', { type: 'email', autocomplete: 'username', required: true, 'aria-label': 'Family email' });
  const password = el('input', { type: 'password', autocomplete: 'current-password', required: true, 'aria-label': 'Family password' });
  const notice = el('div', { id: 'notice', role: 'status' });

  // If this device has votes for the trip, signing in may replace them with the family's. Ask first.
  const local = projectId ? load(projectId) : null;
  const hasLocalVotes = local && votersOf(local).some(p => Object.keys(local.votes[p]).length > 0);

  const form = el('form', {
    className: 'row',
    onsubmit: async e => {
      e.preventDefault();
      if (hasLocalVotes && !confirm('Votes on this device will be replaced by the family\'s votes online, if there are any. Continue?')) return;
      try {
        await signIn(email.value.trim(), password.value);
        location.reload();
      } catch (error) {
        password.value = '';
        notice.replaceChildren(el('p', { className: 'note bad' }, error.status === 400
          ? 'That email or password is not right.'
          : 'Could not reach the family database. Check your connection and try again.'));
      }
    },
  },
  el('label', {}, 'Family email ', email),
  el('label', {}, 'Password ', password),
  el('button', {}, 'Sign in'));

  document.querySelector('main')?.replaceChildren(
    el('h1', {}, 'Sign in to continue'),
    el('p', { className: 'lead' }, 'Trips are shared with the family only. Sign in with the family account to see them.'),
    notice,
    form);
}

/**
 * Decide whether the page may show its trip.
 *
 * - No database configured: the trips cannot be shared, so the page says so and stops.
 * - Not signed in: the sign-in form replaces the page, and this returns false.
 * - Signed in: the trip is synced once, so the page starts from the family's latest votes. If the
 *   sync finds the sign-in has expired, the form is shown instead. A network problem does not stop
 *   the page; it shows the copy kept on this device, and sync.js reports the problem.
 *
 * @param {string|null} projectId The trip, or null for the projects page.
 * @returns {Promise<boolean>} True if the page should carry on.
 */
export async function readyFor(projectId) {
  if (!configured()) {
    showMessage('Trips cannot be shared yet', 'This copy of the site has no database set up. Fill in js/config.js, then reload.');
    return false;
  }
  if (!isSignedIn()) { showSignIn(projectId); return false; }
  if (projectId) {
    await syncNow(projectId);
    if (!isSignedIn()) { showSignIn(projectId); return false; }
    linkTrip(projectId);
  }
  return true;
}
