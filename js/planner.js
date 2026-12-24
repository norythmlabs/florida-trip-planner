// Pure planning functions: no browser or network access, so they can be tested in Node.

export const VETO = -2;

/** All-pairs shortest driving times (minutes) from the list of neighbouring places. */
export function driveTimes(edges) {
  const names = [...new Set(edges.flatMap(([a, b]) => [a, b]))];
  const t = Object.fromEntries(names.map(a => [a, Object.fromEntries(names.map(b => [b, a === b ? 0 : Infinity]))]));
  for (const [a, b, min] of edges) t[a][b] = t[b][a] = Math.min(t[a][b], min);
  for (const k of names) for (const i of names) for (const j of names) {
    if (t[i][k] + t[k][j] < t[i][j]) t[i][j] = t[i][k] + t[k][j];
  }
  return t;
}

/**
 * Combine all opinions with equal weight. Any person can veto; the AI cannot, however smug it gets.
 *
 * @param {object} activity
 * @param {Object<string, number|undefined>} votes One entry per opinion: "ai", then each voter's id.
 *   Someone who has not voted must still have an entry (undefined), or the average looks complete.
 */
export function combine(activity, votes) {
  const cast = Object.values(votes).filter(v => Number.isInteger(v));
  const score = cast.length ? cast.reduce((a, b) => a + b, 0) / cast.length : null;
  return {
    ...activity, votes, score,
    vetoed: Object.entries(votes).some(([who, v]) => who !== 'ai' && v === VETO),
    complete: cast.length > 0 && cast.length === Object.keys(votes).length,
  };
}

/**
 * Round an average to the nearest of the five levels, to give it a name and a colour.
 * Halves go away from zero, so that +0.5 and -0.5 are treated alike. Math.round alone would turn
 * -0.5 into 0 and quietly favour the optimists.
 *
 * @param {number|null|undefined} score An average or a single vote.
 * @returns {number|undefined} -2 to 2, or undefined if there is no score.
 */
export const averageLevel = score => (score == null ? undefined : Math.sign(score) * Math.round(Math.abs(score)));

export const isEligible = a => !a.vetoed && a.score !== null && a.score > 0;

/** Every way to share `total` nights between `parts` hotels, each at least `min`. */
export function nightSplits(total, parts, min) {
  if (parts === 1) return total >= min ? [[total]] : [];
  const out = [];
  for (let n = min; n <= total - min * (parts - 1); n++) {
    for (const rest of nightSplits(total - n, parts - 1, min)) out.push([n, ...rest]);
  }
  return out;
}

/** The airport to leave from. Older data has only one airport, used both ways. */
const leaveFrom = places => places.departureAirport ?? places.airport;

/** Ordered hotel routes that respect the airport and transfer limits. */
export function routes(places, t) {
  const { limits, airport } = places;
  const bases = Object.keys(places.bases);
  const out = [];
  const extend = route => {
    if (t[route.at(-1)][leaveFrom(places)] <= limits.airport) out.push(route);
    if (route.length === limits.maxBases) return;
    for (const b of bases) if (!route.includes(b) && t[route.at(-1)][b] <= limits.transfer) extend([...route, b]);
  };
  for (const b of bases) if (t[airport][b] <= limits.airport) extend([b]);
  return out;
}

/** Assign items (best score first) to slots, moving earlier ones aside when that makes room. */
function match(items, slots, fits, max = Infinity) {
  const owner = new Array(slots.length).fill(null);
  const place = (item, seen) => {
    for (let s = 0; s < slots.length; s++) {
      if (seen.has(s) || !fits(item, slots[s])) continue;
      seen.add(s);
      if (owner[s] === null || place(owner[s], seen)) { owner[s] = item; return true; }
    }
    return false;
  };
  let placed = 0;
  for (const item of items) {
    if (placed >= max) break;
    if (place(item, new Set())) placed++;
  }
  return owner;
}

/** Build the best day-by-day outline for one route and night split. */
export function buildPlan(route, nights, eligible, places, t) {
  const { dayTrip, transfer } = places.limits;
  const days = [{ kind: 'arrival', base: route[0], items: [], drive: t[places.airport][route[0]] }];
  route.forEach((base, i) => {
    if (i > 0) days.push({ kind: 'move', from: route[i - 1], base, items: [] });
    for (let n = 1; n < nights[i]; n++) days.push({ kind: 'full', base, items: [] });
  });
  days.push({ kind: 'departure', base: route.at(-1), items: [], drive: t[route.at(-1)][leaveFrom(places)] });

  const loop = (base, ...stops) => {
    let at = base, sum = 0;
    for (const s of [...stops, base]) { sum += t[at][s]; at = s; }
    return sum;
  };
  const full = days.filter(d => d.kind === 'full');
  const mains = eligible.filter(a => a.type === 'main');
  const lights = eligible.filter(a => a.type === 'light');

  // One full day is kept free, except on short trips: resting on the only full day of a weekend
  // would be a very relaxing way to see nothing.
  const free = full.length >= 4 ? 1 : 0;
  match(mains, full, (a, d) => loop(d.base, a.place) <= dayTrip, full.length - free)
    .forEach((a, i) => { if (a) full[i].items.push(a); });

  // The rest day is an empty day at the hotel with the most empty days.
  const empty = full.filter(d => !d.items.length);
  const emptyAt = b => empty.filter(d => d.base === b).length;
  const rest = [...empty].sort((a, b) => emptyAt(b.base) - emptyAt(a.base))[0];
  if (rest && free) rest.kind = 'rest';

  const open = days.filter(d => d.kind === 'move' || (d.kind === 'full' && !d.items[0]?.fullDay));
  const lightFits = (a, d) => d.kind === 'move'
    ? t[d.from][a.place] + t[a.place][d.base] <= transfer
    : loop(d.base, ...d.items.map(x => x.place), a.place) <= dayTrip;
  const used = new Set();
  match(lights, open, lightFits).forEach((a, i) => { if (a) { open[i].items.push(a); used.add(a.id); } });
  // A full day without a main activity can hold a second light one.
  for (const a of lights) {
    if (used.has(a.id)) continue;
    const d = open.find(x => x.kind === 'full' && x.items.length < 2 && !x.items.some(i => i.type === 'main') && lightFits(a, x));
    if (d) { d.items.push(a); used.add(a.id); }
  }

  for (const d of days) {
    if (d.kind === 'move') d.drive = d.items[0] ? t[d.from][d.items[0].place] + t[d.items[0].place][d.base] : t[d.from][d.base];
    else if (d.kind === 'full' || d.kind === 'rest') d.drive = loop(d.base, ...d.items.map(x => x.place));
  }
  const chosen = days.flatMap(d => d.items);
  return {
    route, nights, days, chosen,
    value: chosen.reduce((s, a) => s + a.score, 0),
    drive: days.reduce((s, d) => s + d.drive, 0),
  };
}

const better = (a, b) => !b || a.value > b.value + 1e-9 || (Math.abs(a.value - b.value) <= 1e-9 && a.drive < b.drive);

/**
 * How many outlines bestPlans() may build when it tries everything. Florida's 11 nights need fewer.
 * Three weeks would need hundreds of thousands, and the page would freeze until the holiday is over.
 */
const TRY_ALL = 13_000;
/** For long trips: how many of the most promising routes, per number of hotels, get their nights tuned. */
const TUNE = 12;

/** The nights shared as evenly as possible, longer stays first. Null if a hotel would get less than `min`. */
function evenSplit(total, parts, min) {
  const base = Math.floor(total / parts), extra = total % parts;
  return base < min ? null : Array.from({ length: parts }, (_, i) => base + (i < extra ? 1 : 0));
}

/**
 * Best plan for each number of hotels.
 *
 * Short trips: every route with every way to share the nights, so the result really is the best.
 * Long trips: every route once with even stays, then the most promising ones are improved by moving
 * one night at a time from one hotel to another. Very good rather than provably perfect.
 */
export function bestPlans(scored, places) {
  const t = driveTimes(places.edges);
  const eligible = scored.filter(isEligible).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  if (!eligible.length) return [];
  const { minNights } = places.limits;
  const best = {};
  const all = routes(places, t);
  const splits = {};
  for (const r of all) splits[r.length] ??= nightSplits(places.nights, r.length, minNights);
  const build = (route, nights) => buildPlan(route, nights, eligible, places, t);

  if (all.reduce((n, r) => n + splits[r.length].length, 0) <= TRY_ALL) {
    for (const route of all) for (const nights of splits[route.length]) {
      const plan = build(route, nights);
      if (better(plan, best[route.length])) best[route.length] = plan;
    }
    return Object.values(best);
  }

  for (const hotels of Object.keys(splits).map(Number)) {
    const even = evenSplit(places.nights, hotels, minNights);
    if (!even) continue;
    const first = all.filter(r => r.length === hotels).map(r => build(r, even)).sort((a, b) => (better(a, b) ? -1 : 1));
    for (let plan of first.slice(0, TUNE)) {
      for (let improved = true; improved;) {
        improved = false;
        const { route, nights } = plan;
        for (let from = 0; from < hotels; from++) for (let to = 0; to < hotels; to++) {
          if (from === to || nights[from] <= minNights) continue;
          const next = build(route, nights.map((n, i) => n - (i === from) + (i === to)));
          if (better(next, plan)) { plan = next; improved = true; }
        }
      }
      if (better(plan, best[hotels])) best[hotels] = plan;
    }
  }
  return Object.values(best);
}

/** The fewest hotels whose plan reaches `threshold` (0 to 1) of the best score. */
export function recommend(plans, threshold = 0.9) {
  if (!plans.length) return null;
  const top = Math.max(...plans.map(p => p.value));
  return [...plans].sort((a, b) => a.route.length - b.route.length).find(p => p.value >= threshold * top - 1e-9);
}

/** Below this difference in driving (minutes), two trips feel the same: that is one petrol stop. */
const SAME_DRIVE = 30;
/** A trip earns the "Less driving" label only if it saves at least this much (minutes)... */
const WORTH_SAVING = 120;
/** ...and still matches the votes nearly as well as the best trip. The same 90% as recommend(). */
const GOOD_MATCH = 0.9;

/** Whole and half hours only, such as "5h" or "2h30". Nobody plans a holiday to the minute. */
const roughly = min => {
  const half = Math.max(1, Math.round(min / 30));
  return `${half >= 2 ? `${Math.floor(half / 2)}h` : ''}${half % 2 ? (half >= 2 ? '30' : '30 min') : ''}`;
};

/** How well a trip fits the votes, in words. `share` is its score divided by the best score. */
function matchWords(share) {
  if (share >= 1 - 1e-9) return 'The best match for your votes';
  if (share >= 0.97) return 'Almost as good a match as the best trip';
  if (share >= GOOD_MATCH) return 'A very good match';
  return share >= 0.7 ? 'Misses some favourites' : 'Misses many favourites';
}

/**
 * Explain the trips from bestPlans() in plain words, by comparing each one with the recommended trip.
 * A percentage needs a manual; "3 fewer activities" does not.
 *
 * @param {object[]} plans Plans from bestPlans(). At least one.
 * @param {object} pick    The recommended one, from recommend(). Must be in `plans`.
 * @returns {{ plan: object, recommended: boolean, lessDriving: boolean, match: string, facts: string[] }[]}
 *   The recommended trip first, then the others from fewest to most hotels. `facts` is empty for
 *   the recommended trip: the page shows its totals instead.
 */
export function describePlans(plans, pick) {
  const best = Math.max(...plans.map(p => p.value));
  // Only one trip gets the label. Two "less driving" signs would send the family round the roundabout.
  const relaxed = plans
    .filter(p => p !== pick && p.value >= GOOD_MATCH * best - 1e-9 && pick.drive - p.drive >= WORTH_SAVING)
    .sort((a, b) => a.drive - b.drive)[0];
  const compare = p => {
    const activities = p.chosen.length - pick.chosen.length;
    const drive = p.drive - pick.drive;
    const moves = p.route.length - pick.route.length;
    const count = Math.abs(activities);
    return [
      activities === 0 ? 'Same number of activities' : `${count} ${activities > 0 ? 'more' : 'fewer'} ${count === 1 ? 'activity' : 'activities'}`,
      Math.abs(drive) < SAME_DRIVE ? 'About the same driving' : `About ${roughly(Math.abs(drive))} ${drive > 0 ? 'more' : 'less'} driving`,
      `${Math.abs(moves)} ${moves > 0 ? 'more' : 'fewer'} hotel ${Math.abs(moves) === 1 ? 'move' : 'moves'}`,
    ];
  };
  return [pick, ...plans.filter(p => p !== pick).sort((a, b) => a.route.length - b.route.length)].map(p => ({
    plan: p,
    recommended: p === pick,
    lessDriving: p === relaxed,
    match: matchWords(p.value / best),
    facts: p === pick ? [] : compare(p),
  }));
}
