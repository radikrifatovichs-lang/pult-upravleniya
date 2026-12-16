create table if not exists public.pult_funnel_snapshot (
 market text primary key check(market in ('wb','ozon')),
 payload jsonb not null,
 observed_at timestamptz not null
);
alter table public.pult_funnel_snapshot enable row level security;
revoke all on public.pult_funnel_snapshot from anon, authenticated;
grant all on public.pult_funnel_snapshot to service_role;
create or replace function public.pult_funnel_publish(p_market text,p_payload jsonb)
returns boolean language plpgsql security invoker set search_path=public as $$
declare n integer;
begin
 if p_market not in ('wb','ozon') or p_payload->>'market' is distinct from p_market then raise exception 'invalid_funnel_scope';end if;
 insert into public.pult_funnel_snapshot(market,payload,observed_at) values(p_market,p_payload,(p_payload->>'observed_at')::timestamptz)
 on conflict(market) do update set payload=excluded.payload,observed_at=excluded.observed_at where pult_funnel_snapshot.observed_at<excluded.observed_at;
 get diagnostics n=row_count;return n=1;
end;$$;
revoke all on function public.pult_funnel_publish(text,jsonb) from public,anon,authenticated;
grant execute on function public.pult_funnel_publish(text,jsonb) to service_role;
