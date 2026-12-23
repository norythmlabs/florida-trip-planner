-- Phase 1: several trip projects, each with its own voters and votes.
-- Run once in the Supabase SQL Editor, after supabase/schema.sql. It adds tables and keeps the
-- existing family_votes table, so today's Florida data is untouched until it is copied across.

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 80),
  destination text not null default '',
  trip_type text not null default 'family' check (trip_type in ('family', 'backpacking', 'romantic')),
  start_date date,
  end_date date,
  arrival_airport text not null default '',
  departure_airport text not null default '',
  criteria jsonb not null default '{}'::jsonb,
  extra_ratio integer not null default 100 check (extra_ratio between 0 and 300),
  voters jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.votes (
  project_id uuid not null references public.projects(id) on delete cascade,
  voter text not null,
  activity_id text not null,
  level smallint not null check (level between -2 and 2),
  primary key (project_id, voter, activity_id)
);

-- Row-level security: only signed-in users can see or change anything. The publishable key alone
-- gets nothing back, as before.
alter table public.projects enable row level security;
alter table public.votes enable row level security;

create policy "family reads projects" on public.projects for select to authenticated using (true);
create policy "family adds projects" on public.projects for insert to authenticated with check (true);
create policy "family changes projects" on public.projects for update to authenticated using (true) with check (true);

create policy "family reads votes" on public.votes for select to authenticated using (true);
create policy "family adds votes" on public.votes for insert to authenticated with check (true);
create policy "family changes votes" on public.votes for update to authenticated using (true) with check (true);
create policy "family removes votes" on public.votes for delete to authenticated using (true);
