create table public.pult_wb_finance_state (
 id integer primary key check(id=1), revision integer not null default 0,
 parameters jsonb not null default '{"products":[],"costs":[],"norms":[],"settings":[]}',
 inputs jsonb, updated_at timestamptz not null default now()
);
alter table public.pult_wb_finance_state enable row level security;
revoke all on public.pult_wb_finance_state from anon,authenticated;
grant select,insert,update on public.pult_wb_finance_state to service_role;
insert into public.pult_wb_finance_state(id) values(1);
create table public.pult_wb_parameter_history (
 revision integer primary key, parameters jsonb not null, actor text not null,
 request_id uuid not null unique, changed_at timestamptz not null default now()
);
alter table public.pult_wb_parameter_history enable row level security;
revoke all on public.pult_wb_parameter_history from anon,authenticated;
grant select,insert on public.pult_wb_parameter_history to service_role;
create function public.pult_wb_parameters_save(p_parameters jsonb,p_expected integer,p_actor text,p_request_id uuid)
returns integer language plpgsql set search_path=public as $$
declare current_revision integer; prior integer;
begin
 select revision into current_revision from pult_wb_finance_state where id=1 for update;
 select revision into prior from pult_wb_parameter_history where request_id=p_request_id;
 if prior is not null then
  if not exists(select 1 from pult_wb_parameter_history where request_id=p_request_id and parameters=p_parameters and actor=p_actor) then raise exception 'request_conflict';end if;
  return prior;
 end if;
 if current_revision<>p_expected then raise exception 'revision_conflict';end if;
 insert into pult_wb_parameter_history(revision,parameters,actor,request_id) values(current_revision+1,p_parameters,p_actor,p_request_id);
 update pult_wb_finance_state set parameters=p_parameters,revision=current_revision+1,updated_at=now() where id=1;
 return current_revision+1;
end $$;
revoke all on function public.pult_wb_parameters_save(jsonb,integer,text,uuid) from public,anon,authenticated;
grant execute on function public.pult_wb_parameters_save(jsonb,integer,text,uuid) to service_role;
