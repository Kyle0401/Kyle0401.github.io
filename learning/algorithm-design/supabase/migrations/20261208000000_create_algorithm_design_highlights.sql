begin;

create table public.algorithm_design_highlights (
    id uuid primary key,
    user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
    chapter text not null check (chapter ~ '^ch-([1-9]|10)$'),
    start_offset integer not null,
    end_offset integer not null,
    quote text not null check (char_length(quote) between 1 and 4000),
    prefix text not null default '' check (char_length(prefix) <= 40),
    suffix text not null default '' check (char_length(suffix) <= 40),
    created_at timestamptz not null default now(),
    constraint algorithm_design_highlights_valid_offsets
        check (start_offset >= 0 and (end_offset::bigint - start_offset) between 1 and 4000)
);

create index algorithm_design_highlights_owner_order
    on public.algorithm_design_highlights (user_id, id);

alter table public.algorithm_design_highlights enable row level security;

revoke all on table public.algorithm_design_highlights from public, anon, authenticated;
grant select, delete on table public.algorithm_design_highlights to authenticated;
grant insert (id, chapter, start_offset, end_offset, quote, prefix, suffix)
    on table public.algorithm_design_highlights to authenticated;

create policy algorithm_design_highlights_select_owner
    on public.algorithm_design_highlights for select to authenticated
    using (user_id = (select auth.uid()) and (select study_highlight_private.is_owner()));

create policy algorithm_design_highlights_insert_owner
    on public.algorithm_design_highlights for insert to authenticated
    with check (user_id = (select auth.uid()) and (select study_highlight_private.is_owner()));

create policy algorithm_design_highlights_delete_owner
    on public.algorithm_design_highlights for delete to authenticated
    using (user_id = (select auth.uid()) and (select study_highlight_private.is_owner()));

notify pgrst, 'reload schema';

commit;
