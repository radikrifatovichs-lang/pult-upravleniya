create table public.pult_ab_experiments(id text not null,revision integer not null check(revision>0),document jsonb not null,document_sha256 text not null check(document_sha256 ~ '^[0-9a-f]{64}$'),created_at timestamptz not null default now(),primary key(id,revision));
create table public.pult_ab_files(sha256 text primary key check(sha256 ~ '^[0-9a-f]{64}$'),name text not null,mime text not null,data_base64 text not null,created_at timestamptz not null default now());
alter table public.pult_ab_experiments enable row level security;
alter table public.pult_ab_files enable row level security;
revoke all on public.pult_ab_experiments,public.pult_ab_files from anon,authenticated;
grant select,insert on public.pult_ab_experiments,public.pult_ab_files to service_role;
