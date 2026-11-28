begin;

create schema if not exists autofill;
revoke all on schema autofill from public, anon, authenticated, service_role;

create table autofill.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  basics jsonb not null
);

create table autofill.documents (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  object_key text not null unique,
  file_name text not null,
  size_bytes integer not null check (size_bytes between 1 and 10485760),
  content_type text not null,
  status text not null default 'pending' check (status in ('pending', 'ready')),
  created_at timestamptz not null default now(),
  unique (user_id, id)
);
create index documents_by_user on autofill.documents (user_id, created_at desc);

create table autofill.ingestion_jobs (
  id uuid primary key,
  user_id uuid not null,
  document_id uuid not null,
  idempotency_key uuid not null,
  status text not null default 'pending_dispatch'
    check (status in ('pending_dispatch', 'queued', 'processing', 'complete', 'failed')),
  created_at timestamptz not null default now(),
  deadline_at timestamptz not null default now() + interval '5 minutes',
  lease_id uuid,
  lease_until timestamptz,
  result jsonb,
  failure text,
  unique (user_id, idempotency_key),
  foreign key (user_id, document_id) references autofill.documents (user_id, id) on delete cascade,
  check ((status = 'complete') = (result is not null)),
  check ((status = 'failed') = (failure is not null)),
  check ((status = 'processing') = (lease_id is not null and lease_until is not null))
);
create index ingestion_jobs_by_document on autofill.ingestion_jobs (user_id, document_id, created_at desc);

create role autofill_api nologin;
create role autofill_worker nologin;
grant usage on schema autofill to autofill_api, autofill_worker;
grant select, insert, update on autofill.profiles, autofill.documents, autofill.ingestion_jobs to autofill_api;
grant select, update on autofill.ingestion_jobs to autofill_worker;

commit;
