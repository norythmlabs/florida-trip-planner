// COPY of js/project-form.js, made by "npm run sync-function". Edit the original.
/*
 * project-form.js: what a new project needs, and what counts as a valid answer.
 *
 * Used in three places, so the rules exist only once: the form (js/new.js), the server function
 * that creates the project (a copy in supabase/functions/research/shared/), and the tests. That is
 * why nothing here touches the page or the network.
 *
 * After changing this file, run "npm run sync-function". A test fails if the copy is out of date.
 */

/** Every criterion a trip can use, with its label. The keys also serve as tags on activities. */
export const CRITERIA = {
  beaches: 'Beaches and swimming', nature: 'Natural landscapes', hiking: 'Walks and hikes', wildlife: 'Animals and wildlife',
  culture: 'History and culture', city: 'City sights', food: 'Local food', adventure: 'Sport and adventure',
  relaxation: 'Relaxing and spas', play: 'Fun for children', nightlife: 'Evenings out',
  // Only the Florida trip uses these. They came first, and nobody dares to tell the alligators.
  snorkelling: 'Snorkelling', steak: 'Good steakhouses', keys: 'The Keys', alligators: 'Alligators',
};

/** The three kinds of trip: starting values for the criteria, and one line that guides the research. */
export const TRIP_TYPES = {
  family: {
    label: 'Family',
    brief: 'A family trip: activities that suit every child in the group, easy logistics, short queues.',
    weights: { beaches: 4, nature: 3, hiking: 2, wildlife: 4, culture: 2, city: 3, food: 2, adventure: 2, relaxation: 1, play: 5, nightlife: 0 },
    maxQueue: 'low', maxThrill: 'mild',
  },
  backpacking: {
    label: 'Backpacking',
    brief: 'A backpacking trip: outdoors, authentic and inexpensive places, free sights, hikes and local life.',
    weights: { beaches: 3, nature: 5, hiking: 5, wildlife: 3, culture: 4, city: 3, food: 3, adventure: 4, relaxation: 1, play: 0, nightlife: 2 },
    maxQueue: 'medium', maxThrill: 'high',
  },
  romantic: {
    label: 'Romantic',
    brief: 'A romantic trip for a couple: beautiful settings, good food, calm places, memorable evenings.',
    weights: { beaches: 3, nature: 4, hiking: 2, wildlife: 1, culture: 4, city: 3, food: 5, adventure: 1, relaxation: 4, play: 0, nightlife: 3 },
    maxQueue: 'low', maxThrill: 'mild',
  },
};

/** The limits shown on the form. The database checks some of them again. */
export const LIMITS = {
  name: 80, voters: 6, voterName: 30, terminal: 40, minNights: 2, maxNights: 21,
  minRadius: 25, maxRadius: 400, radius: 150, adults: 12, children: 8, maxRatio: 300, ratio: 100,
  // How far (km, straight line) an airport may be outside the region. Beyond this, the "first drive"
  // would be a road trip of its own.
  airport: 300,
};

export const criteriaFor = type => {
  const { weights, maxQueue, maxThrill } = TRIP_TYPES[type];
  return { weights: { ...weights }, custom: [], maxQueue, maxThrill };
};

const isObject = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const isWeight = w => Number.isInteger(w) && w >= 0 && w <= 5;
const text = (x, max) => (typeof x === 'string' ? x.trim().replace(/\s+/g, ' ').slice(0, max) : '');
const isPoint = p => isObject(p) && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;
const between = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;

/** Straight-line distance in km between two points with lat and lng. The Earth is round enough for this. */
export function distance(a, b) {
  const rad = d => d * Math.PI / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** A real calendar date written as 2027-07-14. "2027-02-30" looks fine and is not, so it is checked too. */
export function isDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Number of nights between two dates. */
export const nightsBetween = (start, end) => Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000);

/** Check criteria in the shape the Choose page uses. Returns a clean copy, or null if anything is off. */
export function cleanCriteria(c) {
  if (!isObject(c) || !isObject(c.weights) || !Object.keys(c.weights).length || !Object.values(c.weights).every(isWeight)) return null;
  if (!['low', 'medium', 'high'].includes(c.maxQueue) || !['none', 'mild', 'high'].includes(c.maxThrill)) return null;
  const custom = (Array.isArray(c.custom) ? c.custom : [])
    .filter(x => typeof x?.label === 'string' && x.label.trim() && isWeight(x.weight))
    .slice(0, 10).map(x => ({ label: x.label.trim().slice(0, 60), weight: x.weight }));
  return { weights: { ...c.weights }, custom, maxQueue: c.maxQueue, maxThrill: c.maxThrill };
}

/**
 * Check everything the form asks for.
 *
 * @param {object} input What the form collected. Never trusted: the server calls this too.
 * @param {string} today Today's date, such as 2026-12-24.
 * @returns {{ errors: Object<string, string>, value: object|null }} One message per wrong field,
 *   keyed by the field's name on the form. `value` is the clean project, or null if there are errors.
 */
export function validateProject(input, today) {
  const f = isObject(input) ? input : {};
  const errors = {};

  const name = text(f.name, LIMITS.name + 1);
  if (!name) errors.name = 'Give the project a name.';
  else if (name.length > LIMITS.name) errors.name = `Use at most ${LIMITS.name} characters.`;

  const region = { label: text(f.region?.label, 120), country: text(f.region?.country, 60), lat: f.region?.lat, lng: f.region?.lng, radius: f.region?.radius };
  if (!region.label || !isPoint(region)) errors.destination = 'Search for a destination and choose one of the matches.';
  else if (!between(region.radius, LIMITS.minRadius, LIMITS.maxRadius)) errors.destination = `Choose a distance from ${LIMITS.minRadius} to ${LIMITS.maxRadius} km.`;

  let nights = 0;
  if (!isDate(f.start)) errors.start = 'Enter the start date.';
  else if (f.start < today) errors.start = 'This date has passed.';
  if (!isDate(f.end)) errors.end = 'Enter the end date.';
  else if (!errors.start) {
    nights = nightsBetween(f.start, f.end);
    if (nights < LIMITS.minNights || nights > LIMITS.maxNights) errors.end = `The trip must last ${LIMITS.minNights} to ${LIMITS.maxNights} nights.`;
  }

  const airports = {};
  for (const way of ['arrival', 'departure']) {
    const a = f[way];
    if (!isObject(a) || !/^[A-Z]{3}$/.test(a.code ?? '') || !isPoint(a)) { errors[way] = 'Search for an airport and choose it from the list.'; continue; }
    if (!errors.destination && distance(a, region) > region.radius + LIMITS.airport) {
      errors[way] = 'This airport is too far from the destination for a road trip.'; continue;
    }
    airports[way] = { code: a.code, name: text(a.name, 100), city: text(a.city, 60) || a.code, lat: a.lat, lng: a.lng };
  }

  if (!Object.hasOwn(TRIP_TYPES, f.tripType ?? '')) errors.tripType = 'Choose a type of trip.';

  const names = (Array.isArray(f.voters) ? f.voters : []).map(v => text(v, LIMITS.voterName)).filter(Boolean);
  if (!names.length) errors.voters = 'Enter at least one voter.';
  else if (names.length > LIMITS.voters) errors.voters = `At most ${LIMITS.voters} people can vote.`;
  else if (new Set(names.map(n => n.toLowerCase())).size < names.length) errors.voters = 'Two voters have the same name.';

  const children = Array.isArray(f.children) ? f.children : [];
  if (!between(f.adults, 1, LIMITS.adults)) errors.travellers = `Enter 1 to ${LIMITS.adults} adults.`;
  else if (children.length > LIMITS.children || !children.every(a => between(a, 0, 17))) errors.travellers = 'Enter the age of each child, from 0 to 17.';

  const criteria = cleanCriteria(f.criteria);
  if (!criteria || !Object.keys(criteria.weights).every(k => Object.hasOwn(CRITERIA, k))) errors.criteria = 'The criteria are not valid.';
  if (!between(f.extraRatio, 0, LIMITS.maxRatio)) errors.extraRatio = `Choose 0 to ${LIMITS.maxRatio}%.`;

  if (Object.keys(errors).length) return { errors, value: null };
  return { errors, value: {
    name, region, nights, airports, criteria,
    startDate: f.start,
    terminals: { arrival: text(f.terminals?.arrival, LIMITS.terminal), departure: text(f.terminals?.departure, LIMITS.terminal) },
    tripType: f.tripType,
    // Voters are p1 to p6 everywhere. Names can change later; these ids cannot.
    voters: names.map((n, i) => ({ id: `p${i + 1}`, name: n })),
    travellers: { adults: f.adults, children: [...children] },
    extraRatio: f.extraRatio,
  } };
}

/** How many people travel. */
export const groupSize = t => (t?.adults ?? 2) + (t?.children?.length ?? 0);
const WORDS = ['no one', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
/** The size of the group as a word, for texts such as "for five". */
export const groupWord = t => WORDS[groupSize(t)] ?? String(groupSize(t));
