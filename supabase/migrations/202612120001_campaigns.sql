-- All access goes through the owner/worker authenticated Edge Function.
create table public.pult_campaign_snapshot (
 id int primary key check(id=1), payload jsonb not null,
 worker_token_hash text check(worker_token_hash ~ '^[a-f0-9]{64}$'),
 updated_at timestamptz not null default now()
);
create table public.pult_campaign_commands (
 id uuid primary key, campaign_id bigint not null, campaign_name text not null,
 expected_control_hash text not null, content_hash text not null,
 action jsonb not null, status text not null check(status in ('preview','queued','executing','completed','failed','needs_review')),
 created_at timestamptz not null, expires_at timestamptz not null,
 confirmed_at timestamptz, started_at timestamptz, finished_at timestamptz, claim_id uuid, result text
);
create index on public.pult_campaign_commands(status,created_at);
alter table public.pult_campaign_snapshot enable row level security;
alter table public.pult_campaign_commands enable row level security;
revoke all on public.pult_campaign_snapshot,public.pult_campaign_commands from public,anon,authenticated;
grant all on public.pult_campaign_snapshot,public.pult_campaign_commands to service_role;

create function public.pult_campaign_publish(p_payload jsonb) returns jsonb language plpgsql security invoker set search_path=public as $$
begin
 perform pg_advisory_xact_lock(12012026);
 if exists(select 1 from pult_campaign_snapshot where (payload->>'observed_at')::timestamptz >= (p_payload->>'observed_at')::timestamptz) then
  raise exception 'Snapshot moved' using errcode='23505';
 end if;
 insert into pult_campaign_snapshot(id,payload) values(1,p_payload)
 on conflict(id) do update set payload=excluded.payload,updated_at=now();
 return p_payload;
end $$;

create function public.pult_campaign_confirm(p_id uuid,p_hash text) returns jsonb language plpgsql security invoker set search_path=public as $$
declare c pult_campaign_commands; s jsonb; current_hash text;
begin
 perform pg_advisory_xact_lock(12012026);
 select * into c from pult_campaign_commands where id=p_id for update;
 if c.id is null or c.content_hash<>p_hash then raise exception 'Version mismatch' using errcode='23505'; end if;
 if c.status<>'preview' then return to_jsonb(c); end if; -- idempotent receipt, no requeue
 select payload into s from pult_campaign_snapshot where id=1;
 select item->>'control_hash' into current_hash from jsonb_array_elements(s->'items') item where (item->>'id')::bigint=c.campaign_id;
 if c.expires_at<=now() or s is null or (s->>'observed_at')::timestamptz<now()-interval '15 minutes' or current_hash is distinct from c.expected_control_hash then
  raise exception 'Stale command' using errcode='23505';
 end if;
 if exists(select 1 from pult_campaign_commands where campaign_id=c.campaign_id and id<>c.id and status in ('queued','executing','needs_review')) then
  raise exception 'Campaign busy or uncertain' using errcode='23505';
 end if;
 update pult_campaign_commands set status='queued',confirmed_at=now() where id=c.id returning * into c;
 return to_jsonb(c);
end $$;

create function public.pult_campaign_claim(p_id uuid,p_claim uuid) returns jsonb language plpgsql security invoker set search_path=public as $$
declare c pult_campaign_commands;
begin
 perform pg_advisory_xact_lock(12012026);
 update pult_campaign_commands set status='executing',claim_id=p_claim,started_at=now()
 where id=p_id and status='queued' and expires_at>now() returning * into c;
 if c.id is null then raise exception 'Claim unavailable' using errcode='23505'; end if;
 return to_jsonb(c);
end $$;
create function public.pult_campaign_finish(p_id uuid,p_claim uuid,p_status text,p_result text) returns jsonb language plpgsql security invoker set search_path=public as $$
declare c pult_campaign_commands;
begin
 if p_status not in ('completed','failed','needs_review') or length(trim(p_result))=0 then raise exception 'Invalid receipt'; end if;
 update pult_campaign_commands set status=p_status,result=p_result,finished_at=now()
 where id=p_id and claim_id=p_claim and status='executing' returning * into c;
 if c.id is null then raise exception 'Finish unavailable' using errcode='23505'; end if;
 return to_jsonb(c);
end $$;
revoke all on function public.pult_campaign_publish(jsonb),public.pult_campaign_confirm(uuid,text),public.pult_campaign_claim(uuid,uuid),public.pult_campaign_finish(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.pult_campaign_publish(jsonb),public.pult_campaign_confirm(uuid,text),public.pult_campaign_claim(uuid,uuid),public.pult_campaign_finish(uuid,uuid,text,text) to service_role;

create function public.pult_campaign_work() returns jsonb language plpgsql security invoker set search_path=public as $$
declare result jsonb;
begin
 perform pg_advisory_xact_lock(12012026);
 update pult_campaign_commands set status='failed',result='Срок исполнения истёк, действие не начиналось.',finished_at=now()
 where status='queued' and expires_at<=now();
 update pult_campaign_commands set status='needs_review',result='Исполнитель не подтвердил результат за 30 минут. Повтор запрещён.',finished_at=now()
 where status='executing' and started_at<now()-interval '30 minutes';
 select coalesce(jsonb_agg(to_jsonb(c) order by c.created_at),'[]'::jsonb) into result from
 (select * from pult_campaign_commands where status='queued' order by created_at limit 100) c;
 return result;
end $$;
revoke all on function public.pult_campaign_work() from public,anon,authenticated;
grant execute on function public.pult_campaign_work() to service_role;
