begin;

create schema study_highlight_private;
revoke all on schema study_highlight_private from public;
grant usage on schema study_highlight_private to authenticated;

-- Read the provider identity assigned by Supabase Auth, never editable user metadata.
create function study_highlight_private.is_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1
        from auth.identities as identity
        where identity.user_id = (select auth.uid())
          and identity.provider = 'github'
          and identity.provider_id = '126686575'
    );
$$;

revoke all on function study_highlight_private.is_owner() from public, anon, authenticated;
grant execute on function study_highlight_private.is_owner() to authenticated;

create table public.study_highlights (
    id uuid primary key,
    user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
    chapter text not null check (chapter ~ '^lecture-([1-9]|1[01])$'),
    start_offset integer not null,
    end_offset integer not null,
    quote text not null check (char_length(quote) between 1 and 4000),
    prefix text not null default '' check (char_length(prefix) <= 40),
    suffix text not null default '' check (char_length(suffix) <= 40),
    created_at timestamptz not null default now(),
    constraint study_highlights_valid_offsets
        check (start_offset >= 0 and (end_offset::bigint - start_offset) between 1 and 4000)
);

create index study_highlights_owner_order
    on public.study_highlights (user_id, id);

alter table public.study_highlights enable row level security;

revoke all on table public.study_highlights from public, anon, authenticated;
grant select, delete on table public.study_highlights to authenticated;
grant insert (id, chapter, start_offset, end_offset, quote, prefix, suffix)
    on table public.study_highlights to authenticated;

create policy study_highlights_select_owner
    on public.study_highlights for select to authenticated
    using (user_id = (select auth.uid()) and (select study_highlight_private.is_owner()));

create policy study_highlights_insert_owner
    on public.study_highlights for insert to authenticated
    with check (user_id = (select auth.uid()) and (select study_highlight_private.is_owner()));

create policy study_highlights_delete_owner
    on public.study_highlights for delete to authenticated
    using (user_id = (select auth.uid()) and (select study_highlight_private.is_owner()));

notify pgrst, 'reload schema';

commit;
