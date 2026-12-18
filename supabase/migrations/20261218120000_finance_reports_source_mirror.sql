-- Keep prior site inputs/history intact; source copies have their own storage.
alter table public.pult_finance_reports add column source_payload jsonb;
update public.pult_finance_reports set source_payload=payload where source_payload is null;
