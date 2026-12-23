-- Phase 1: move the Florida trip into the projects tables.
-- Run once in the Supabase SQL Editor, after 0001_projects.sql. Safe to run again: the project is
-- created only if missing, and the votes are copied with "on conflict do nothing".
-- The old family_votes table is kept on purpose, as a backup, until the new pages are proven.

-- The threshold (how many hotels' worth of score the planner aims for) is now per trip.
-- criteria may be null, which means "the defaults in data/criteria.json".
alter table public.projects
  alter column criteria drop not null,
  alter column criteria set default null,
  add column if not exists threshold integer not null default 90 check (threshold between 50 and 100);

-- The Florida project. Its id is fixed, because js/store.js migrates the browser's old copy to it.
insert into public.projects (id, name, destination, trip_type, voters)
values (
  '6f1d2c3a-0000-4000-8000-00000000f101',
  'Florida trip 2026',
  'Florida',
  'family',
  '[{"id":"p1","name":"Parent 1"},{"id":"p2","name":"Parent 2"}]'
)
on conflict (id) do nothing;

-- Names, criteria, threshold and start date from the old single-trip settings, when they exist.
-- A missing row keeps the defaults above, so this never fails on an empty database.
update public.projects p set
  voters = jsonb_build_array(
    jsonb_build_object('id', 'p1', 'name', coalesce(nullif(trim(f1.data->>'name'), ''), 'Parent 1')),
    jsonb_build_object('id', 'p2', 'name', coalesce(nullif(trim(f2.data->>'name'), ''), 'Parent 2'))
  ),
  criteria = case when jsonb_typeof(s.data->'criteria') = 'object' then s.data->'criteria' else null end,
  threshold = case
    when (s.data->>'threshold') ~ '^[0-9]+$' and (s.data->>'threshold')::int between 50 and 100 then (s.data->>'threshold')::int
    else 90
  end,
  start_date = case when s.data->>'startDate' ~ '^\d{4}-\d{2}-\d{2}$' then (s.data->>'startDate')::date else null end
from public.family_votes s
left join public.family_votes f1 on f1.parent = 'p1'
left join public.family_votes f2 on f2.parent = 'p2'
where p.id = '6f1d2c3a-0000-4000-8000-00000000f101' and s.parent = 'settings';

-- Every vote, one row each. Only values from -2 to 2 are copied; anything else is skipped.
insert into public.votes (project_id, voter, activity_id, level)
select '6f1d2c3a-0000-4000-8000-00000000f101', f.parent, v.key, v.value::smallint
from public.family_votes f
cross join lateral jsonb_each_text(f.data->'votes') as v(key, value)
where f.parent in ('p1', 'p2')
  and jsonb_typeof(f.data->'votes') = 'object'
  and v.value ~ '^-?[0-2]$'
  and v.value::int between -2 and 2
on conflict do nothing;
