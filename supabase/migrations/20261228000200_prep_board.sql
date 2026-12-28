-- Append-only revisions preserve submitted assignments and manager corrections.
create table public.prep_revisions (
 department text not null,
 board_key text not null,
 revision integer not null check (revision > 0),
 payload jsonb not null,
 actor text not null,
 created_at timestamptz not null default now(),
 primary key (department, board_key, revision)
);
alter table public.prep_revisions enable row level security;
revoke all on public.prep_revisions from public, anon, authenticated;
grant select,insert on public.prep_revisions to service_role;
create view public.prep_current with (security_invoker=true) as
select distinct on (department,board_key) department,board_key,revision,payload
from public.prep_revisions order by department,board_key,revision desc;
revoke all on public.prep_current from public,anon,authenticated;
grant select on public.prep_current to service_role;
