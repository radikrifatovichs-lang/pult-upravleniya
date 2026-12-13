create table public.pult_order_snapshot (
 market text primary key check(market in ('wb','ozon')),payload jsonb,last_error text,last_attempt timestamptz,updated_at timestamptz not null default now()
);
alter table public.pult_order_snapshot enable row level security;
revoke all on public.pult_order_snapshot from public,anon,authenticated;
grant all on public.pult_order_snapshot to service_role;
create function public.pult_order_publish(p_market text,p_payload jsonb) returns void language plpgsql set search_path=public as $$
begin
 perform pg_advisory_xact_lock(13122026);
 if p_market not in ('wb','ozon') or p_payload->>'market' is distinct from p_market or p_payload->>'complete' is distinct from 'true' then raise exception 'Invalid orders';end if;
 if exists(select 1 from pult_order_snapshot where market=p_market and (payload->>'observed_at')::timestamptz >= (p_payload->>'observed_at')::timestamptz) then raise exception 'Snapshot moved';end if;
 insert into pult_order_snapshot(market,payload,last_attempt) values(p_market,p_payload,(p_payload->>'observed_at')::timestamptz)
 on conflict(market) do update set payload=excluded.payload,last_error=null,last_attempt=excluded.last_attempt,updated_at=now();
end $$;
create function public.pult_order_error(p_market text,p_attempt timestamptz,p_error text) returns void language plpgsql set search_path=public as $$
begin
 perform pg_advisory_xact_lock(13122026);
 insert into pult_order_snapshot(market,last_error,last_attempt) values(p_market,left(p_error,100),p_attempt)
 on conflict(market) do update set last_error=excluded.last_error,last_attempt=excluded.last_attempt,updated_at=now() where pult_order_snapshot.last_attempt is null or pult_order_snapshot.last_attempt<excluded.last_attempt;
end $$;
revoke all on function public.pult_order_publish(text,jsonb),public.pult_order_error(text,timestamptz,text) from public,anon,authenticated;
grant execute on function public.pult_order_publish(text,jsonb),public.pult_order_error(text,timestamptz,text) to service_role;
