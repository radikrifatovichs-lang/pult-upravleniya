-- Private owner-confirmed Ozon actions; independent from WB commands.
create table public.pult_ozon_commands (
 id uuid primary key, campaign_id bigint not null, campaign_name text not null,
 expected_control_hash text not null, content_hash text not null,
 action jsonb not null, status text not null check(status in ('preview','queued','executing','completed','failed','needs_review')),
 created_at timestamptz not null, expires_at timestamptz not null,
 confirmed_at timestamptz, started_at timestamptz, finished_at timestamptz, claim_id uuid, result text
);
create index on public.pult_ozon_commands(status,created_at);
alter table public.pult_ozon_commands enable row level security;
revoke all on public.pult_ozon_commands from public,anon,authenticated;
grant all on public.pult_ozon_commands to service_role;
create function public.pult_ozon_confirm(p_id uuid,p_hash text) returns jsonb language plpgsql security invoker set search_path=public as $$
declare c pult_ozon_commands; s jsonb; current_hash text; observed timestamptz;
begin
 perform pg_advisory_xact_lock(13122026);
 select * into c from pult_ozon_commands where id=p_id for update;
 if c.id is null or c.content_hash<>p_hash then raise exception 'Version mismatch' using errcode='23505'; end if;
 if c.status<>'preview' then return to_jsonb(c); end if; -- idempotent receipt, no requeue
 select payload into s from pult_market_snapshot where market='ozon';
 select item->>'control_hash',coalesce(item->>'management_observed_at',s->>'observed_at')::timestamptz into current_hash,observed from jsonb_array_elements(s->'campaigns') item where (item->>'id')::bigint=c.campaign_id;
 if c.expires_at<=now() or s is null or observed is null or observed<now()-interval '30 minutes' or current_hash is distinct from c.expected_control_hash then
  raise exception 'Stale command' using errcode='23505';
 end if;
 if exists(select 1 from pult_ozon_commands where campaign_id=c.campaign_id and id<>c.id and status in ('queued','executing','needs_review')) then
  raise exception 'Campaign busy or uncertain' using errcode='23505';
 end if;
 update pult_ozon_commands set status='queued',confirmed_at=now() where id=c.id returning * into c;
 return to_jsonb(c);
end $$;

create function public.pult_ozon_claim(p_id uuid,p_claim uuid) returns jsonb language plpgsql security invoker set search_path=public as $$
declare c pult_ozon_commands;
begin
 perform pg_advisory_xact_lock(13122026);
 update pult_ozon_commands set status='executing',claim_id=p_claim,started_at=now()
 where id=p_id and status='queued' and expires_at>now() returning * into c;
 if c.id is null then raise exception 'Claim unavailable' using errcode='23505'; end if;
 return to_jsonb(c);
end $$;
create function public.pult_ozon_finish(p_id uuid,p_claim uuid,p_status text,p_result text) returns jsonb language plpgsql security invoker set search_path=public as $$
declare c pult_ozon_commands;
begin
 if p_status not in ('completed','failed','needs_review') or length(trim(p_result))=0 then raise exception 'Invalid receipt'; end if;
 update pult_ozon_commands set status=p_status,result=p_result,finished_at=now()
 where id=p_id and claim_id=p_claim and status='executing' returning * into c;
 if c.id is null then raise exception 'Finish unavailable' using errcode='23505'; end if;
 return to_jsonb(c);
end $$;
revoke all on function public.pult_ozon_confirm(uuid,text),public.pult_ozon_claim(uuid,uuid),public.pult_ozon_finish(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.pult_ozon_confirm(uuid,text),public.pult_ozon_claim(uuid,uuid),public.pult_ozon_finish(uuid,uuid,text,text) to service_role;

create function public.pult_ozon_work() returns jsonb language plpgsql security invoker set search_path=public as $$
declare result jsonb;
begin
 perform pg_advisory_xact_lock(13122026);
 update pult_ozon_commands set status='failed',result='Срок исполнения истёк, действие не начиналось.',finished_at=now()
 where status='queued' and expires_at<=now();
 update pult_ozon_commands set status='needs_review',result='Исполнитель не подтвердил результат за 30 минут. Повтор запрещён.',finished_at=now()
 where status='executing' and started_at<now()-interval '30 minutes';
 select coalesce(jsonb_agg(to_jsonb(c) order by c.created_at),'[]'::jsonb) into result from
 (select * from pult_ozon_commands where status='queued' order by created_at limit 100) c;
 return result;
end $$;
revoke all on function public.pult_ozon_work() from public,anon,authenticated;
grant execute on function public.pult_ozon_work() to service_role;

-- Serialize management readbacks with routine collection; preserve newer management values.
create function public.pult_market_write(p_market text,p_payload jsonb) returns jsonb language plpgsql security invoker set search_path=public as $$
declare previous jsonb; row jsonb; old jsonb; merged jsonb='[]'; keys text[]; k text;
begin
 perform pg_advisory_xact_lock(13122026);
 select payload into previous from pult_market_snapshot where market=p_market for update;
 if p_market='ozon' then
  keys=array['state','advObjectType','PaymentType','productCampaignMode','productAutopilotStrategy','budget_config','products','products_complete','products_error','management_observed_at','control_hash'];
  for row in select value from jsonb_array_elements(p_payload->'campaigns') loop
   select value into old from jsonb_array_elements(previous->'campaigns') where value->>'id'=row->>'id';
   if old->>'management_observed_at' is not null and (row->>'management_observed_at' is null or (old->>'management_observed_at')::timestamptz>(row->>'management_observed_at')::timestamptz) then
    foreach k in array keys loop if old ? k then row=jsonb_set(row,array[k],old->k);end if;end loop;
   end if;
   merged=merged||jsonb_build_array(row);
  end loop;
  p_payload=jsonb_set(p_payload,'{campaigns}',merged);
 end if;
 insert into pult_market_snapshot(market,payload) values(p_market,p_payload) on conflict(market) do update set payload=excluded.payload,updated_at=now();
 return jsonb_build_object('ok',true);
end $$;
revoke all on function public.pult_market_write(text,jsonb) from public,anon,authenticated;
grant execute on function public.pult_market_write(text,jsonb) to service_role;
