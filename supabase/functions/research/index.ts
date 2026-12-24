/*
 * index.ts: the server function behind "New project", "Try again" and "Refresh AI scores".
 *
 * Runs at Supabase, because the Anthropic and map keys must never reach a browser. This file only
 * checks who is asking and connects the real services; the research itself is in steps.js.
 *
 * Secrets (Supabase dashboard > Edge Functions > Secrets):
 *   ANTHROPIC_API_KEY, OPENROUTESERVICE_API_KEY   the two paid or limited services
 *   ALLOWED_EMAIL                                 the family's sign-in, the only one accepted
 *   FAMILY_CONTEXT                                optional: private notes for the Florida trip
 */
import Anthropic from '@anthropic-ai/sdk';
import { createClient } from '@supabase/supabase-js';
import { createClaude } from './claude.js';
import { createMaps } from './maps.js';
import { createResearch } from './steps.js';

const env = (name: string) => Deno.env.get(name) ?? '';
const URL_ = env('SUPABASE_URL');
/** The secret key skips row-level security. It stays in this function and is never sent to a visitor. */
const SECRET = (() => {
  try { return JSON.parse(env('SUPABASE_SECRET_KEYS')).default as string; } catch { return env('SUPABASE_SERVICE_ROLE_KEY'); }
})();
const FLORIDA = '6f1d2c3a-0000-4000-8000-00000000f101';

const admin = createClient(URL_, SECRET, { auth: { persistSession: false, autoRefreshToken: false } });

/** Return the data of a database answer, or throw. */
// deno-lint-ignore no-explicit-any
const ok = ({ data, error }: { data: any; error: any }) => { if (error) throw new Error(`Database: ${error.message}`); return data; };

const db = {
  getProject: async (id: string) => ok(await admin.from('projects').select('*').eq('id', id).maybeSingle()),
  insertProject: async (row: object) => ok(await admin.from('projects').upsert(row, { onConflict: 'id', ignoreDuplicates: true })),
  updateProject: async (id: string, fields: object) => ok(await admin.from('projects').update(fields).eq('id', id)),
  getJob: async (id: string) => ok(await admin.from('jobs').select('*').eq('project_id', id).maybeSingle()),
  insertJob: async (row: object) => ok(await admin.from('jobs').upsert(row, { onConflict: 'project_id', ignoreDuplicates: true })),
  replaceJob: async (row: object) => ok(await admin.from('jobs').upsert({ ...row, updated_at: new Date().toISOString() }, { onConflict: 'project_id' })),
  saveJob: async (id: string, fields: object) => ok(await admin.from('jobs').update({ ...fields, updated_at: new Date().toISOString() }).eq('project_id', id)),
  /**
   * Reserve the job for this run. The condition and the change are one database operation, so two
   * runs at the same moment cannot both get it, and no step is paid for twice.
   */
  claimJob: async (id: string, now: number, ms: number) => {
    const rows = ok(await admin.from('jobs')
      .update({ lease_until: new Date(now + ms).toISOString(), updated_at: new Date(now).toISOString() })
      .eq('project_id', id).neq('step', 'done').is('error', null)
      .or(`lease_until.is.null,lease_until.lt."${new Date(now).toISOString()}"`).select());
    return rows[0] ?? null;
  },
  getActivities: async (id: string) => ok(await admin.from('activities').select('id,data').eq('project_id', id).eq('removed', false).order('position')),
  saveTrip: async (id: string, data: object, ai: object, activities: object[]) => {
    ok(await admin.from('activities').upsert(activities.map(a => ({ ...a, project_id: id })), { onConflict: 'project_id,id' }));
    ok(await admin.from('places').upsert({ project_id: id, data, ai }, { onConflict: 'project_id' }));
  },
  saveScores: async (id: string, ai: object, scores: Record<string, object>) => {
    const rows = ok(await admin.from('activities').select('*').eq('project_id', id));
    ok(await admin.from('activities').upsert(rows.filter((r: { id: string }) => scores[r.id]).map((r: { id: string }) => ({ ...r, ai: scores[r.id] })), { onConflict: 'project_id,id' }));
    ok(await admin.from('places').update({ ai }).eq('project_id', id));
  },
};

const research = createResearch({
  db,
  // A little less than Supabase's 400 seconds, so that a slow answer becomes a message, not silence.
  claude: createClaude(new Anthropic({ apiKey: env('ANTHROPIC_API_KEY'), timeout: 340_000, maxRetries: 1 })),
  maps: createMaps({ key: env('OPENROUTESERVICE_API_KEY') }),
  notes: (p: { id: string }) => (p.id === FLORIDA ? env('FAMILY_CONTEXT') || 'Two adults and three primary-school children who swim well.' : null),
});

/** Do one step, then ask a fresh copy of this function for the next one, with a fresh 400 seconds. */
async function runAndContinue(id: string) {
  if (!(await research.run(id))) return;
  const r = await fetch(`${URL_}/functions/v1/research`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-research-key': SECRET }, body: JSON.stringify({ action: 'next', projectId: id }),
  });
  // If this fails, the trips page notices the silence and offers "Try again".
  if (!r.ok) console.error(`Could not start the next step of ${id}: ${r.status}`);
  await r.body?.cancel();
}

const HEADERS = {
  'Access-Control-Allow-Origin': '*', // the sign-in token protects this function, not the origin
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: unknown) => Response.json(body, { status, headers: HEADERS });

/** Compare two secrets without revealing, through the time it takes, how much of them matches. */
async function sameSecret(a: string, b: string) {
  const [x, y] = await Promise.all([a, b].map(async s => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))));
  return x.reduce((diff, byte, i) => diff | (byte ^ y[i]), 0) === 0;
}

// deno-lint-ignore no-explicit-any
declare const EdgeRuntime: any;

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: HEADERS });
  if (req.method !== 'POST') return reply(405, { message: 'Not allowed.' });
  try {
    const body = await req.json().catch(() => ({}));

    // The function calling itself. Only it knows the secret key.
    const own = req.headers.get('x-research-key');
    if (own !== null) {
      if (!SECRET || body.action !== 'next' || !(await sameSecret(own, SECRET))) return reply(401, { message: 'Not signed in.' });
      EdgeRuntime.waitUntil(runAndContinue(String(body.projectId)));
      return reply(202, {});
    }

    // Everyone else must be signed in, with the family's email. Supabase itself confirms the token.
    const token = (req.headers.get('authorization') ?? '').replace(/^Bearer /i, '');
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data.user) return reply(401, { message: 'Sign in first.' });
    if (!env('ALLOWED_EMAIL')) return reply(500, { message: 'The ALLOWED_EMAIL secret is missing in Supabase.' });
    if (data.user.email?.toLowerCase() !== env('ALLOWED_EMAIL').trim().toLowerCase()) return reply(403, { message: 'This account may not start research.' });
    for (const name of ['ANTHROPIC_API_KEY', 'OPENROUTESERVICE_API_KEY']) if (!env(name)) return reply(500, { message: `The ${name} secret is missing in Supabase.` });

    if (body.action === 'geocode') return reply(200, await research.geocode(body.text));
    const id = String(body.action === 'create' ? body.id : body.projectId);
    if (body.action === 'create') await research.create(id, body.project);
    else if (body.action === 'resume') await research.resume(id);
    else if (body.action === 'rescore') await research.rescore(id);
    else return reply(400, { message: 'Unknown request.' });
    // Answer now and work on in the background.
    EdgeRuntime.waitUntil(runAndContinue(id));
    return reply(202, { id });
  } catch (error) {
    const e = error as { friendly?: boolean; errors?: object; message: string };
    if (!e.friendly) console.error(e.message);
    return reply(e.friendly ? 400 : 500, { message: research.messageFor(e), errors: e.errors });
  }
});
