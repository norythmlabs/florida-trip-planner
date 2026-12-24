/*
 * card.js: the parts of an activity card that look the same everywhere.
 *
 * Used by js/choose.js, which adds vote buttons, and js/compare.js, which adds everyone's scores.
 * Each function returns elements for the el() helper in js/store.js, which skips any `false` in them.
 */
import { el, levelLabel, money } from './store.js';
import { groupWord } from './project-form.js';

const QUEUE = { low: 'Short queues', medium: 'Some queuing', high: 'Long queues' };
const THRILL = { mild: 'Mildly adventurous', high: 'Intense' };
const BASIS = { official: 'operator price', 'third-party': 'price from a guide', estimate: 'our estimate' };

/**
 * The top of a card: where it is, what it is, what it costs and what to watch out for.
 *
 * @param {object} a       The activity.
 * @param {object} project The trip, for the number of people the cost covers.
 */
export function details(a, project) {
  const facts = [
    a.type === 'main' ? 'Main activity' : 'Light activity', `about ${a.hours}h`,
    `${money(a.cost)} for ${groupWord(project.travellers)}${a.cost ? ` (${BASIS[a.costBasis] ?? BASIS.estimate})` : ''}`, QUEUE[a.queue], THRILL[a.thrill], a.book && 'Book ahead',
  ].filter(Boolean);
  return [
    el('p', { className: 'area' }, a.area),
    el('h2', {}, a.name),
    el('p', {}, a.description),
    el('ul', { className: 'facts' }, facts.map(f => el('li', {}, f))),
    el('p', { className: 'tip' }, a.tip),
    // The alligators get in for free. Everyone else should see this before voting.
    a.evergladesFee && el('p', { className: 'tip' }, 'Park entry is extra: $35 per car, plus $100 for each person aged 16+ living outside the US. A $250 annual pass for non-residents covers both.'),
  ];
}

/**
 * What Sonnet thinks, and why.
 *
 * @param {{ score: number, reason: string, warning: string } | undefined} ai One entry of
 *   the database (score, reason, warning), or undefined if the activity has not been scored yet.
 */
export function aiOpinion(ai) {
  return el('div', { className: 'ai' },
    el('strong', {}, ai ? `Sonnet: ${levelLabel(ai.score)}` : 'Sonnet: pending'),
    ai && el('span', {}, ` ${ai.reason}`),
    ai?.warning && el('span', { className: 'warning' }, ` Check: ${ai.warning}`));
}

/** The bottom of a card: the venue's website, and how fresh our notes are. */
export function source(a) {
  return [
    el('a', { href: a.url, target: '_blank', rel: 'noopener' }, 'Website'),
    el('span', { className: 'checked' }, ` details gathered ${a.checked}`),
  ];
}
