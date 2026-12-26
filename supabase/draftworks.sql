-- DraftWorks cloud drawings. Run once in the Supabase SQL Editor; running it again is safe.
--
-- It only adds DraftWorks' own table, function, bucket and policies. Nothing that belongs
-- to another app in this project is changed.

begin;

-- One row per drawing per user. The drawing itself is a gzipped file in the bucket below.
create table if not exists public.draftworks_drawings (
    user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
    id         text        not null,
    name       text        not null,
    -- Changes on every upload. An upload only replaces the revision it was based on, which
    -- is how two devices are stopped from overwriting each other.
    revision   uuid        not null,
    path       text        not null,
    size_bytes bigint      not null,
    updated_at timestamptz not null default now(),
    primary key (user_id, id)
);

-- The server's clock, not the browser's.
create or replace function public.draftworks_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    new.updated_at := now();
    return new;
end;
$$;

drop trigger if exists draftworks_touch on public.draftworks_drawings;
create trigger draftworks_touch
    before insert or update on public.draftworks_drawings
    for each row execute function public.draftworks_touch();

-- A signed-in user reaches their own rows and nobody else's.
alter table public.draftworks_drawings enable row level security;
revoke all on public.draftworks_drawings from anon;
grant select, insert, update, delete on public.draftworks_drawings to authenticated;

drop policy if exists "draftworks: own rows" on public.draftworks_drawings;
create policy "draftworks: own rows" on public.draftworks_drawings
    for all to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));

-- Private bucket, 50 MB per file. Files are {user id}/{drawing id}/{revision}.json.gz.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('draftworks-drawings', 'draftworks-drawings', false, 52428800, array['application/gzip'])
on conflict (id) do nothing;

drop policy if exists "draftworks: read own files" on storage.objects;
create policy "draftworks: read own files" on storage.objects
    for select to authenticated
    using (
        bucket_id = 'draftworks-drawings'
        and (storage.foldername(name))[1] = (select auth.uid())::text
    );

drop policy if exists "draftworks: add own files" on storage.objects;
create policy "draftworks: add own files" on storage.objects
    for insert to authenticated
    with check (
        bucket_id = 'draftworks-drawings'
        and (storage.foldername(name))[1] = (select auth.uid())::text
    );

drop policy if exists "draftworks: delete own files" on storage.objects;
create policy "draftworks: delete own files" on storage.objects
    for delete to authenticated
    using (
        bucket_id = 'draftworks-drawings'
        and (storage.foldername(name))[1] = (select auth.uid())::text
    );

commit;

-- To check afterwards: policies on storage.objects add up, so one from another app that
-- does not name a bucket would also open this one. Every row here should name a bucket.
select policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'storage' and tablename = 'objects';
