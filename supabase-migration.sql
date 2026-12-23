-- Run once in Supabase SQL Editor after creating the three application tables.
-- Keep a visitor's voting quota when an image is deleted.
alter table public.votes alter column image_id drop not null;
alter table public.votes drop constraint votes_image_id_fkey;
alter table public.votes add constraint votes_image_id_fkey
  foreign key (image_id) references public.images(id) on delete set null;

create or replace function public.cast_vote(p_visitor_id uuid, p_image_id uuid)
returns text language plpgsql security invoker set search_path = public as $$
declare
  deadline timestamptz;
  image_category text;
begin
  select voting_deadline into deadline from public.site_settings where id = true for update;
  if not found then raise exception 'Missing site settings'; end if;
  if deadline is not null and clock_timestamp() >= deadline then return 'closed'; end if;
  select gender into image_category from public.images where id = p_image_id for key share;
  if not found or image_category is null then return 'missing'; end if;
  insert into public.votes(visitor_id, image_id, category)
  values (p_visitor_id, p_image_id, image_category)
  on conflict (visitor_id, category) do nothing;
  if not found then return 'voted'; end if;
  return 'success';
end $$;
revoke all on function public.cast_vote(uuid, uuid) from public, anon, authenticated;
grant execute on function public.cast_vote(uuid, uuid) to service_role;

-- Enforce one upload per visitor in the database, not only via a browser cookie.
create table if not exists public.uploads (
  id bigint generated always as identity primary key,
  visitor_id uuid not null unique,
  image_id uuid references public.images(id) on delete set null,
  created_at timestamptz not null default now()
);

create or replace function public.register_upload(
  p_visitor_id uuid, p_file text, p_title text, p_gender text
) returns text language plpgsql security invoker set search_path = public as $$
declare
  deadline timestamptz;
  manually_closed boolean;
  image_id uuid := gen_random_uuid();
begin
  select upload_deadline, upload_closed into deadline, manually_closed
  from public.site_settings where id = true for update;
  if not found then raise exception 'Missing site settings'; end if;
  if manually_closed or (deadline is not null and clock_timestamp() >= deadline) then return 'closed'; end if;
  if exists (select 1 from public.uploads where visitor_id = p_visitor_id) then return 'duplicate'; end if;
  if p_gender not in ('female', 'male') then raise exception 'Invalid gender'; end if;
  insert into public.images(id, file, title, gender) values (image_id, p_file, p_title, p_gender);
  insert into public.uploads(visitor_id, image_id) values (p_visitor_id, image_id);
  return 'success';
exception when unique_violation then
  return 'duplicate';
end $$;
revoke all on function public.register_upload(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.register_upload(uuid, text, text, text) to service_role;
