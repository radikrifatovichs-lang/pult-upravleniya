create table public.pult_wb_operations_state (
 id integer primary key check(id=1), revision integer not null default 0, active boolean not null default false,
 import_year integer not null default 2026, operations jsonb not null default '[]',
 source_audit jsonb, updated_at timestamptz not null default now()
);
alter table public.pult_wb_operations_state enable row level security;
revoke all on public.pult_wb_operations_state from anon,authenticated;
grant select,insert,update on public.pult_wb_operations_state to service_role;
insert into public.pult_wb_operations_state(id) values(1);
create table public.pult_wb_operations_history (
 revision integer primary key, operations jsonb not null, actor text not null,
 request_id uuid not null unique, changed_at timestamptz not null default now()
);
alter table public.pult_wb_operations_history enable row level security;
revoke all on public.pult_wb_operations_history from anon,authenticated;
grant select,insert on public.pult_wb_operations_history to service_role;
create function public.pult_wb_operations_save(p_operations jsonb,p_expected integer,p_actor text,p_request_id uuid)
returns integer language plpgsql set search_path=public as $$
declare current_revision integer;prior integer;
begin
 select revision into current_revision from pult_wb_operations_state where id=1 for update;
 select revision into prior from pult_wb_operations_history where request_id=p_request_id;
 if prior is not null then
  if not exists(select 1 from pult_wb_operations_history where request_id=p_request_id and operations=p_operations and actor=p_actor) then raise exception 'request_conflict';end if;
  return prior;
 end if;
 if current_revision<>p_expected then raise exception 'revision_conflict';end if;
 insert into pult_wb_operations_history(revision,operations,actor,request_id) values(current_revision+1,p_operations,p_actor,p_request_id);
 update pult_wb_operations_state set operations=p_operations,revision=current_revision+1,updated_at=now() where id=1;
 return current_revision+1;
end $$;
revoke all on function public.pult_wb_operations_save(jsonb,integer,text,uuid) from public,anon,authenticated;
grant execute on function public.pult_wb_operations_save(jsonb,integer,text,uuid) to service_role;
