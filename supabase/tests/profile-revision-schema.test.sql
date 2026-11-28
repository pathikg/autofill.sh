-- This is the existing application write shape during the schema rollout.
set role autofill_api;
update autofill.profiles
set basics = jsonb_set(basics, '{phone}', '"555-0100"')
where user_id = '00000000-0000-4000-8000-000000000001';

insert into autofill.profiles (user_id, basics)
values ('00000000-0000-4000-8000-000000000003',
        '{"fullName":"New User","email":"","phone":"","addresses":[]}');
reset role;

do $$
declare
  maya constant uuid := '00000000-0000-4000-8000-000000000001';
  skipped constant uuid := '00000000-0000-4000-8000-000000000002';
  newcomer constant uuid := '00000000-0000-4000-8000-000000000003';
  source_job constant uuid := '00000000-0000-4000-8000-000000000011';
  profile_job constant uuid := '00000000-0000-4000-8000-000000000020';
  other_job constant uuid := '00000000-0000-4000-8000-000000000021';
  other_source_job constant uuid := '00000000-0000-4000-8000-000000000022';
  first_revision constant uuid := '00000000-0000-4000-8000-000000000030';
  other_revision constant uuid := '00000000-0000-4000-8000-000000000031';
  request_key constant uuid := '00000000-0000-4000-8000-000000000040';
begin
  if not exists (
    select 1 from autofill.profiles
    where user_id = maya and full_name = 'Maya Rao' and preferred_email = 'maya@example.test'
      and phone = '555-0100' and work_address = '22 Lake Road' and home_address is null
      and current_revision_id is null
  ) then
    raise exception 'Existing onboarding values and late legacy writes did not carry over';
  end if;
  if not exists (
    select 1 from autofill.profiles
    where user_id = skipped and full_name is null and preferred_email is null
      and phone is null and home_address is null and work_address is null
  ) or not exists (
    select 1 from autofill.profiles where user_id = newcomer and full_name = 'New User'
  ) then
    raise exception 'Skipped onboarding and legacy profile creation must survive';
  end if;
  if not exists (
    select 1 from autofill.ingestion_jobs
    where id = source_job and operation = 'legacy_sample'
      and result = '{"kind":"fixture","field":"Full name","value":"Sam Example"}'
  ) then
    raise exception 'Existing sample job changed';
  end if;

  insert into autofill.ingestion_jobs
    (id, user_id, idempotency_key, operation, onboarding_input)
  values (profile_job, maya, request_key, 'publish_onboarding',
          '{"fullName":"Maya Rao","email":"maya@example.test","phone":"555-0100","addresses":[]}'),
         (other_job, skipped, request_key, 'publish_onboarding',
          '{"fullName":"","email":"","phone":"","addresses":[]}');

  insert into autofill.ingestion_jobs (id, user_id, idempotency_key, operation, source_id, source_text)
  values (other_source_job, skipped, gen_random_uuid(), 'add_source', gen_random_uuid(), 'Pasted note.');

  insert into autofill.profile_revisions (id, user_id, version, object_key, producing_job_id)
  values (first_revision, maya, 1, 'fixture/maya/user-v1.md', profile_job),
         (other_revision, skipped, 1, 'fixture/other/user-v1.md', other_job);

  update autofill.profiles set current_revision_id = first_revision where user_id = maya;

  begin
    update autofill.profiles set current_revision_id = other_revision where user_id = maya;
    raise exception 'Cross-owner profile pointer accepted';
  exception when foreign_key_violation then null;
  end;

  begin
    insert into autofill.ingestion_jobs
      (id, user_id, idempotency_key, operation, source_id, source_text, expected_revision_id)
    values (gen_random_uuid(), maya, gen_random_uuid(), 'apply_correction',
            gen_random_uuid(), 'Use my new address.', other_revision);
    raise exception 'Cross-owner correction base accepted';
  exception when foreign_key_violation then null;
  end;

  begin
    insert into autofill.profile_revisions
      (id, user_id, version, parent_revision_id, object_key, producing_job_id)
    values (gen_random_uuid(), maya, 2, other_revision, 'fixture/cross-owner-parent.md', source_job);
    raise exception 'Cross-owner revision parent accepted';
  exception when foreign_key_violation then null;
  end;

  begin
    insert into autofill.profile_revisions
      (id, user_id, version, parent_revision_id, object_key, producing_job_id)
    values (gen_random_uuid(), maya, 2, first_revision, 'fixture/cross-owner-job.md', other_source_job);
    raise exception 'Cross-owner producing job accepted';
  exception when foreign_key_violation then null;
  end;

  begin
    insert into autofill.profile_revisions
      (id, user_id, version, parent_revision_id, object_key, producing_job_id)
    values (gen_random_uuid(), maya, 2, first_revision, 'fixture/maya/duplicate.md', profile_job);
    raise exception 'One job published twice';
  exception when unique_violation then null;
  end;

  begin
    insert into autofill.ingestion_jobs (id, user_id, idempotency_key, operation, source_id, source_text)
    values (gen_random_uuid(), maya, request_key, 'add_source', gen_random_uuid(), 'New evidence');
    raise exception 'Duplicate user action key accepted';
  exception when unique_violation then null;
  end;

  begin
    insert into autofill.ingestion_jobs (id, user_id, idempotency_key, operation, source_id, source_text)
    values (gen_random_uuid(), maya, gen_random_uuid(), 'apply_correction', gen_random_uuid(), 'Use this');
    raise exception 'Correction without a reviewed revision accepted';
  exception when check_violation then null;
  end;

  delete from auth.users where id = maya;
  if exists (select 1 from autofill.profiles where user_id = maya)
    or exists (select 1 from autofill.documents where user_id = maya)
    or exists (select 1 from autofill.ingestion_jobs where user_id = maya)
    or exists (select 1 from autofill.profile_revisions where user_id = maya)
    or not exists (select 1 from autofill.profile_revisions where id = other_revision)
  then
    raise exception 'Postgres owner deletion must remove only the owned rows';
  end if;
end
$$;

set role autofill_worker;
select id from autofill.documents limit 0;
update autofill.profiles set current_revision_id = current_revision_id where false;
reset role;

do $$
begin
  if has_table_privilege('authenticated', 'autofill.profile_revisions', 'SELECT')
    or has_table_privilege('autofill_worker', 'autofill.profile_revisions', 'UPDATE')
    or has_table_privilege('autofill_worker', 'autofill.profiles', 'UPDATE')
    or has_column_privilege('autofill_worker', 'autofill.profiles', 'full_name', 'UPDATE')
  then
    raise exception 'Revision or profile permissions are too broad';
  end if;
end
$$;

select 'profile-revision-schema: passed' as result;
