-- Apply only after approval. No private requests or owner identifiers in this migration.
begin;
create table public.pult_approvals (
  id uuid primary key default gen_random_uuid(),
  source_key text not null check (source_key ~ '^[A-Za-z0-9._:-]{1,180}$'),
  revision integer not null check (revision > 0),
  content jsonb not null,
  content_hash text not null check (content_hash ~ '^[a-f0-9]{64}$'),
  status text not null default 'pending' check (status in
    ('pending','approved','rejected','changes_requested','executing','revising','completed','failed','needs_review','superseded')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  decision text check (decision in ('approve','reject','revise')),
  comment text not null default '',
  decided_at timestamptz,
  claim_id uuid,
  started_at timestamptz,
  finished_at timestamptz,
  result text not null default '',
  unique (source_key,revision)
);
create index pult_approvals_work on public.pult_approvals(status,created_at);
alter table public.pult_approvals enable row level security;
revoke all on public.pult_approvals from public, anon, authenticated;
grant select,insert,update on public.pult_approvals to service_role;

create function public.pult_publish_approval(p_key text,p_content jsonb,p_hash text,p_expires_at timestamptz)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  previous public.pult_approvals%rowtype;
  added public.pult_approvals%rowtype;
begin
  -- Serialize publication and lock the current row against simultaneous decisions/claims.
  perform pg_advisory_xact_lock(hashtextextended(p_key,0));
  select * into previous from public.pult_approvals where source_key=p_key order by revision desc limit 1 for update;
  if previous.id is not null then
    if previous.content_hash=p_hash and previous.expires_at>now() then
      return to_jsonb(previous);
    end if;
    -- Executed/rejected identical actions must never be resubmitted by a periodic producer.
    if previous.content_hash=p_hash and previous.status in ('completed','rejected','failed','needs_review','executing','revising','changes_requested') then
      return to_jsonb(previous);
    end if;
    if previous.status in ('executing','needs_review') then
      raise unique_violation using message='Execution must be reconciled before replacing proposal';
    end if;
    update public.pult_approvals set status='superseded' where id=previous.id;
  end if;
  insert into public.pult_approvals(source_key,revision,content,content_hash,expires_at)
    values(p_key,coalesce(previous.revision,0)+1,p_content,p_hash,p_expires_at) returning * into added;
  return to_jsonb(added);
end;
$$;
revoke all on function public.pult_publish_approval(text,jsonb,text,timestamptz) from public,anon,authenticated;
grant execute on function public.pult_publish_approval(text,jsonb,text,timestamptz) to service_role;
commit;
