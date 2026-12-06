begin;
create table if not exists public.rr_messages (
  id uuid primary key,
  token_hash text unique not null,
  name text not null check (char_length(name) between 2 and 150),
  email text not null check (char_length(email) <= 254),
  phone text not null check (char_length(phone) between 8 and 30),
  description text not null check (char_length(description) between 10 and 10000),
  created_at timestamptz not null default now()
);
create table if not exists public.rr_replies (
  id uuid primary key,
  message_id uuid not null references public.rr_messages(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 10000),
  created_at timestamptz not null default now()
);
create index if not exists rr_replies_message_id on public.rr_replies(message_id);
create table if not exists public.rr_sessions (token_hash text primary key, csrf text not null, expires bigint not null);
create table if not exists public.rr_limits (key text primary key, count integer not null, expires bigint not null);
alter table public.rr_messages enable row level security;
alter table public.rr_replies enable row level security;
alter table public.rr_sessions enable row level security;
alter table public.rr_limits enable row level security;
revoke all on public.rr_messages, public.rr_replies, public.rr_sessions, public.rr_limits from anon, authenticated;
grant all on public.rr_messages, public.rr_replies, public.rr_sessions, public.rr_limits to service_role;

create or replace function public.rr_rate_limit(p_key text, p_max integer, p_duration bigint)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare v_now bigint := floor(extract(epoch from clock_timestamp()) * 1000); v_count integer;
begin
  delete from public.rr_limits where expires < v_now;
  insert into public.rr_limits as current_limit (key, count, expires) values (p_key, 1, v_now + p_duration)
  on conflict (key) do update set count = current_limit.count + 1
  returning count into v_count;
  return v_count > p_max;
end;
$$;
revoke all on function public.rr_rate_limit(text, integer, bigint) from public, anon, authenticated;
grant execute on function public.rr_rate_limit(text, integer, bigint) to service_role;
commit;
