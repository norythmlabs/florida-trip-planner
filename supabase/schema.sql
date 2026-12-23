-- Run once in the Supabase dashboard: SQL Editor > New query > paste > Run.
--
-- One row per parent, plus one row for the shared settings. The row's contents are in "data" as JSON.
-- Each device writes only the rows it changed, so two parents voting at once cannot overwrite each other.
create table if not exists public.family_votes (
  parent text primary key check (parent in ('p1', 'p2', 'settings')),
  data jsonb not null
);

-- Row-level security: without these rules the public key could read and write everything.
alter table public.family_votes enable row level security;

-- Only a signed-in user can see or change a row. Anyone else, including someone holding the
-- publishable key, gets nothing back.
create policy "family reads" on public.family_votes
  for select to authenticated using (true);
create policy "family adds" on public.family_votes
  for insert to authenticated with check (true);
create policy "family changes" on public.family_votes
  for update to authenticated using (true) with check (true);

-- No delete policy on purpose: the website cannot remove the family's votes.

-- Also in the dashboard, by hand:
--   Authentication > Sign In / Providers > Email: turn OFF "Allow new users to sign up".
--   Authentication > Users > Add user: create the one family account with its own password.
