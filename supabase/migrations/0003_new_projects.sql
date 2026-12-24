-- "New project": everything a project needs beyond the Florida trip.
-- Run once in the Supabase SQL Editor, after 0002_florida_project.sql and before
-- 0004_florida_data.sql. Safe to run again.

-- 1. What the creation form asks for.
alter table public.projects
  add column if not exists nights integer check (nights between 1 and 60),
  add column if not exists region jsonb,          -- { label, country, lat, lng, radius } (radius in km)
  add column if not exists airports jsonb,        -- { arrival, departure }, each { code, name, city, lat, lng }
  add column if not exists terminals jsonb not null default '{"arrival":"","departure":""}'::jsonb,
  add column if not exists travellers jsonb not null default '{"adults":2,"children":[]}'::jsonb,
  -- The criteria chosen at creation. "criteria" is null until somebody changes them.
  add column if not exists default_criteria jsonb,
  add column if not exists status text not null default 'ready' check (status in ('researching', 'ready', 'failed'));

-- The end date always follows from the start date and the nights, so the two can never disagree.
create or replace function public.set_end_date() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.nights is not null then new.end_date := new.start_date + new.nights; end if;
  return new;
end $$;
drop trigger if exists set_end_date on public.projects;
create trigger set_end_date before insert or update on public.projects
  for each row execute function public.set_end_date();

-- 2. What the research produces.
create table if not exists public.places (
  project_id uuid primary key references public.projects(id) on delete cascade,
  data jsonb not null,                            -- same shape as data/places.json
  ai jsonb                                        -- { model, generatedAt, criteria } of the AI scores
);
create table if not exists public.activities (
  project_id uuid not null references public.projects(id) on delete cascade,
  id text not null,
  position integer not null default 0,
  data jsonb not null,                            -- same shape as an entry of data/activities.json
  ai jsonb,                                       -- { score, reason, warning }
  removed boolean not null default false,
  primary key (project_id, id)
);
create table if not exists public.jobs (
  project_id uuid primary key references public.projects(id) on delete cascade,
  step text not null,                             -- areas, sites, locate, score, done
  progress text not null default '',
  error text,
  usage jsonb not null default '{}'::jsonb,       -- tokens and searches, to know what a project cost
  state jsonb not null default '{}'::jsonb,       -- half-finished work, so that a run can resume
  lease_until timestamptz,                        -- while in the future, one run is working on it
  updated_at timestamptz not null default now()
);

-- 3. Who may do what. Signed-in users can read everything. Only the server function, which uses the
-- service role, creates projects and writes research results. The website may change the few
-- columns granted below and nothing else.
alter table public.places enable row level security;
alter table public.activities enable row level security;
alter table public.jobs enable row level security;

drop policy if exists "family adds projects" on public.projects;
drop policy if exists "family reads places" on public.places;
drop policy if exists "family reads activities" on public.activities;
drop policy if exists "family removes or restores activities" on public.activities;
drop policy if exists "family reads jobs" on public.jobs;
create policy "family reads places" on public.places for select to authenticated using (true);
create policy "family reads activities" on public.activities for select to authenticated using (true);
create policy "family removes or restores activities" on public.activities for update to authenticated using (true) with check (true);
create policy "family reads jobs" on public.jobs for select to authenticated using (true);

revoke all on public.projects, public.places, public.activities, public.jobs from anon, authenticated;
grant select on public.projects, public.places, public.activities, public.jobs to authenticated;
grant update (name, voters, criteria, threshold, start_date, terminals) on public.projects to authenticated;
grant update (removed) on public.activities to authenticated;
grant select, insert, update, delete on public.votes to authenticated;
grant all on public.projects, public.places, public.activities, public.jobs, public.votes to service_role;
