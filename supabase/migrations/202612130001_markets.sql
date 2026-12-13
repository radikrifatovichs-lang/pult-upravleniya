create table public.pult_market_snapshot (
 market text primary key check (market in ('wb','ozon')),
 payload jsonb not null, updated_at timestamptz not null default now()
);
alter table public.pult_market_snapshot enable row level security;
revoke all on public.pult_market_snapshot from public,anon,authenticated;
grant all on public.pult_market_snapshot to service_role;
