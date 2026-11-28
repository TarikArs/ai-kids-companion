-- Reports (2026-11-28): a child or a parent flags one of Silia's messages or a summary as inappropriate or wrong
-- (Google Play requires an in-app way to report AI content). The moderation check also files « auto » reports when
-- something the child said or something Silia was about to say is flagged; the parent sees them in the app.
-- Deleted after 30 days with the other messages (purge-old). Run once in the SQL Editor.

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  session_id uuid references public.homework_sessions (id) on delete set null,
  /** board = from Silia's note, parent = from a summary, auto = the moderation check */
  source text not null check (source in ('board', 'parent', 'auto')),
  kind text not null check (kind in ('inappropriate', 'wrong', 'other', 'moderation_child', 'moderation_tutor')),
  /** the text that was reported */
  message text not null default '',
  note text,
  /** moderation categories, for auto reports */
  categories text[],
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists reports_household_created on public.reports (household_id, created_at desc);

alter table public.reports enable row level security;

-- a paired device (the Board) or a parent files a report for its own family; nobody edits or deletes one from the app
drop policy if exists reports_insert on public.reports;
create policy reports_insert on public.reports for insert to authenticated
  with check (public.is_household_member(household_id) and source in ('board', 'parent'));
-- only the parents read them
drop policy if exists reports_read on public.reports;
create policy reports_read on public.reports for select to authenticated using (public.is_household_parent(household_id));
