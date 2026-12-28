-- Limit unlock attempts across server instances per signed-in dashboard account.
create table public.prep_attempts (
 account text primary key, started timestamptz not null, attempts int not null
);
alter table public.prep_attempts enable row level security;
revoke all on public.prep_attempts from public,anon,authenticated;
grant select,insert,update,delete on public.prep_attempts to service_role;
create function public.prep_attempt(account_key text) returns boolean
language sql set search_path='' as $$
 insert into public.prep_attempts as a values(account_key,now(),1)
 on conflict (account) do update set
 attempts=case when a.started < now()-interval '5 minutes' then 1 else a.attempts+1 end,
 started=case when a.started < now()-interval '5 minutes' then now() else a.started end
 returning attempts<=8
$$;
revoke all on function public.prep_attempt(text) from public,anon,authenticated;
grant execute on function public.prep_attempt(text) to service_role;
