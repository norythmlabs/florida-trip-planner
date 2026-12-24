/*
 * trip.js: everything about a trip except its votes: the project, its places and its activities.
 *
 * Votes and settings change all the time, on several computers, so js/sync.js handles them. The
 * data here is written once by the research (supabase/functions/research) and then mostly read.
 */
import { call } from './sync.js';

/** This browser's copy of a trip's data, so that a page still opens in a hotel with hopeless wifi. */
const CACHE = 'florida-planner-data:';
const FIELDS = 'id,name,destination,trip_type,start_date,end_date,nights,region,airports,terminals,travellers,default_criteria,voters,status';

/**
 * Load what the trip pages need.
 *
 * @param {string} id The trip.
 * @returns {Promise<{ project: object, activities: object[], removed: object[], places: object, criteria: object, ai: object }>}
 *   `activities` leaves out the ones the family removed; those are in `removed`. `ai.scores` maps an
 *   activity's id to its opinion. If the trip is still being researched, `places` is null.
 */
export async function loadTrip(id) {
  let raw;
  try {
    const [[project], [places], activities] = await Promise.all([
      call(`/rest/v1/projects?id=eq.${id}&select=${FIELDS}`),
      call(`/rest/v1/places?project_id=eq.${id}&select=data,ai`),
      call(`/rest/v1/activities?project_id=eq.${id}&select=id,data,ai,removed&order=position.asc`),
    ]);
    if (!project) throw new Error('This trip is not in the database.');
    raw = { project, places: places ?? null, activities };
    // A full or forbidden storage only costs us the offline copy.
    try { localStorage.setItem(CACHE + id, JSON.stringify(raw)); } catch { /* carry on without it */ }
  } catch (error) {
    try { raw = JSON.parse(localStorage.getItem(CACHE + id)); } catch { raw = null; }
    // An answer from the database (with a status) is final. Only a missing connection uses the copy.
    if (!raw || error.status) throw error;
  }
  const { project, places } = raw;
  const all = raw.activities.map(r => ({ ...r.data, id: r.id }));
  const gone = new Set(raw.activities.filter(r => r.removed).map(r => r.id));
  return {
    project,
    activities: all.filter(a => !gone.has(a.id)),
    removed: all.filter(a => gone.has(a.id)),
    places: places?.data ?? null,
    criteria: project.default_criteria,
    ai: { ...(places?.ai ?? { criteria: null }), scores: Object.fromEntries(raw.activities.filter(r => r.ai).map(r => [r.id, r.ai])) },
  };
}

/** Take an activity out of the trip, or put it back. Its votes are kept, in case of regrets. */
export const setRemoved = (id, activityId, removed) =>
  call(`/rest/v1/activities?project_id=eq.${id}&id=eq.${encodeURIComponent(activityId)}`, { method: 'PATCH', body: { removed } });

/** Change the trip's name or terminals. The database refuses any column the site may not touch. */
export const updateTrip = (id, fields) => call(`/rest/v1/projects?id=eq.${id}`, { method: 'PATCH', body: fields });

/** The research progress of one trip, or null if it never had any (Florida was made by hand). */
export async function jobOf(id) {
  const [job] = await call(`/rest/v1/jobs?project_id=eq.${id}&select=step,progress,error,lease_until,updated_at`);
  return job ?? null;
}

/**
 * True if the research says it is running but has shown no sign of life for a while. The server
 * stops a run after 400 seconds at most, so ten quiet minutes mean it will not come back by itself.
 */
export const isStuck = (job, now = Date.now()) => Boolean(job) && job.step !== 'done' && !job.error && now - Date.parse(job.updated_at) > 10 * 60_000;

/** Every trip, oldest first, with its research progress, number of activities and votes per voter. */
export async function listTrips() {
  const projects = await call(`/rest/v1/projects?select=${FIELDS}&order=created_at.asc`);
  // One trip at a time, because the database returns at most 1,000 rows per question.
  return Promise.all(projects.map(async project => {
    const [job, activities, votes] = await Promise.all([
      jobOf(project.id),
      call(`/rest/v1/activities?project_id=eq.${project.id}&removed=is.false&select=id`),
      call(`/rest/v1/votes?project_id=eq.${project.id}&select=voter,activity_id`),
    ]);
    const ids = new Set(activities.map(a => a.id));
    const voted = {};
    for (const v of votes) if (ids.has(v.activity_id)) voted[v.voter] = (voted[v.voter] ?? 0) + 1;
    return { project, job, total: ids.size, voted };
  }));
}

/**
 * Ask the server function to do something: "geocode", "create", "resume" or "rescore".
 *
 * @throws {Error} With `message` ready to show if the server explained the problem (`friendly` is
 *   then true), and `errors` if it refused fields of the form.
 */
export async function research(action, body = {}) {
  try {
    return await call('/functions/v1/research', { method: 'POST', body: { action, ...body } });
  } catch (error) {
    let answer = null;
    try { answer = JSON.parse(error.detail); } catch { /* not our function's answer */ }
    if (answer?.message) throw Object.assign(new Error(answer.message), { friendly: true, errors: answer.errors, status: error.status });
    throw error;
  }
}
