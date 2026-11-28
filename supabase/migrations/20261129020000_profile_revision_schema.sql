begin;

alter table autofill.profiles
  add column full_name text,
  add column preferred_email text,
  add column phone text,
  add column home_address text,
  add column work_address text,
  add column current_revision_id uuid;

-- Keep the deployed API's JSON reads and writes working until the onboarding cutover.
create function autofill.sync_legacy_onboarding_basics()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.full_name := nullif(btrim(new.basics ->> 'fullName'), '');
  new.preferred_email := nullif(btrim(new.basics ->> 'email'), '');
  new.phone := nullif(btrim(new.basics ->> 'phone'), '');

  select
    max(nullif(btrim(address ->> 'value'), '')) filter (where address ->> 'label' = 'Home'),
    max(nullif(btrim(address ->> 'value'), '')) filter (where address ->> 'label' = 'Work')
  into new.home_address, new.work_address
  from jsonb_array_elements(
    case when jsonb_typeof(new.basics -> 'addresses') = 'array'
         then new.basics -> 'addresses'
         else '[]'::jsonb
    end
  ) as addresses(address);

  return new;
end
$$;

revoke execute on function autofill.sync_legacy_onboarding_basics() from public;

create trigger sync_legacy_onboarding_basics
before insert or update of basics on autofill.profiles
for each row execute function autofill.sync_legacy_onboarding_basics();

update autofill.profiles set basics = basics;

alter table autofill.ingestion_jobs
  alter column document_id drop not null,
  add column operation text not null default 'legacy_sample',
  add column onboarding_input jsonb,
  add column source_id uuid,
  add column source_text text,
  add column expected_revision_id uuid,
  add constraint ingestion_jobs_owner_fk
    foreign key (user_id) references auth.users (id) on delete cascade,
  add constraint ingestion_jobs_owner_id_unique unique (user_id, id),
  add constraint ingestion_jobs_source_text_nonempty
    check (source_text is null or btrim(source_text) <> ''),
  add constraint ingestion_jobs_operation_input
    check (
      case operation
        when 'legacy_sample' then
          document_id is not null and onboarding_input is null
          and source_id is null and source_text is null and expected_revision_id is null
        when 'publish_onboarding' then
          document_id is null and onboarding_input is not null
          and jsonb_typeof(onboarding_input) = 'object'
          and source_id is null and source_text is null and expected_revision_id is null
        when 'add_source' then
          onboarding_input is null and expected_revision_id is null
          and (
            (document_id is not null and source_id is null and source_text is null)
            or (document_id is null and source_id is not null and source_text is not null)
          )
        when 'apply_correction' then
          document_id is null and onboarding_input is null
          and source_id is not null and source_text is not null and expected_revision_id is not null
        else false
      end
    );

create table autofill.profile_revisions (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  version integer not null check (version > 0),
  parent_revision_id uuid,
  object_key text not null unique check (btrim(object_key) <> ''),
  producing_job_id uuid not null unique,
  created_at timestamptz not null default now(),
  unique (user_id, id),
  unique (user_id, version),
  check ((version = 1) = (parent_revision_id is null)),
  check (parent_revision_id <> id),
  foreign key (user_id, parent_revision_id) references autofill.profile_revisions (user_id, id),
  foreign key (user_id, producing_job_id) references autofill.ingestion_jobs (user_id, id)
);

alter table autofill.profiles
  add constraint profiles_current_revision_fk
    foreign key (user_id, current_revision_id) references autofill.profile_revisions (user_id, id);

alter table autofill.ingestion_jobs
  add constraint ingestion_jobs_expected_revision_fk
    foreign key (user_id, expected_revision_id) references autofill.profile_revisions (user_id, id);

revoke all on table autofill.profile_revisions from public, anon, authenticated, service_role;
grant select, insert on autofill.profile_revisions to autofill_api, autofill_worker;
grant select on autofill.documents, autofill.profiles to autofill_worker;
grant update (current_revision_id) on autofill.profiles to autofill_worker;

commit;
