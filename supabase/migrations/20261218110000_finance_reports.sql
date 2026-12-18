create table public.pult_finance_reports (
 id text primary key, title text not null, revision integer not null default 1,
 payload jsonb not null, source_audit jsonb, comparison jsonb,
 updated_at timestamptz not null default now()
);
alter table public.pult_finance_reports enable row level security;
revoke all on public.pult_finance_reports from anon,authenticated;
grant select,insert,update on public.pult_finance_reports to service_role;
create table public.pult_finance_report_history (
 report_id text not null references public.pult_finance_reports(id), revision integer not null,
 payload jsonb not null, actor text not null, request_id uuid unique not null,
 changed_at timestamptz not null default now(), primary key(report_id,revision)
);
alter table public.pult_finance_report_history enable row level security;
revoke all on public.pult_finance_report_history from anon,authenticated;
grant select,insert on public.pult_finance_report_history to service_role;
create function public.pult_finance_report_save(p_id text,p_payload jsonb,p_expected integer,p_actor text,p_request_id uuid)
returns integer language plpgsql set search_path=public as $$
declare current_revision integer;prior record;
begin
 select revision into current_revision from pult_finance_reports where id=p_id for update;
 if not found then raise exception 'report_missing';end if;
 select * into prior from pult_finance_report_history where request_id=p_request_id;
 if found then
  if prior.report_id<>p_id or prior.payload<>p_payload or prior.actor<>p_actor then raise exception 'request_conflict';end if;
  return prior.revision;
 end if;
 if current_revision<>p_expected then raise exception 'revision_conflict';end if;
 insert into pult_finance_report_history(report_id,revision,payload,actor,request_id) values(p_id,current_revision+1,p_payload,p_actor,p_request_id);
 update pult_finance_reports set payload=p_payload,revision=current_revision+1,updated_at=now() where id=p_id;
 return current_revision+1;
end $$;
revoke all on function public.pult_finance_report_save(text,jsonb,integer,text,uuid) from public,anon,authenticated;
grant execute on function public.pult_finance_report_save(text,jsonb,integer,text,uuid) to service_role;
create table public.pult_wb_financial_facts (
 id integer primary key check(id=1), payload jsonb not null,
 updated_at timestamptz not null default now()
);
alter table public.pult_wb_financial_facts enable row level security;
revoke all on public.pult_wb_financial_facts from anon,authenticated;
grant select,insert,update on public.pult_wb_financial_facts to service_role;
create function public.pult_finance_report_import(p_id text,p_title text,p_payload jsonb,p_source jsonb,p_request_id uuid)
returns integer language plpgsql set search_path=public as $$
begin
 if exists(select 1 from pult_finance_reports where id=p_id) then raise exception 'initial_import_exists';end if;
 insert into pult_finance_reports(id,title,payload,source_audit) values(p_id,p_title,p_payload,p_source);
 insert into pult_finance_report_history(report_id,revision,payload,actor,request_id) values(p_id,1,p_payload,'approved_initial_import',p_request_id);
 return 1;
end $$;
revoke all on function public.pult_finance_report_import(text,text,jsonb,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.pult_finance_report_import(text,text,jsonb,jsonb,uuid) to service_role;
