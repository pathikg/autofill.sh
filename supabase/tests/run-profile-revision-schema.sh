#!/bin/sh
set -eu

unset PGHOSTADDR PGSERVICE PGOPTIONS
supabase_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
pg_bin=$(pg_config --bindir)
test_dir=$(mktemp -d /tmp/autofill-schema.XXXXXX)
cleanup() {
  "$pg_bin/pg_ctl" -D "$test_dir/data" -m immediate -w stop >/dev/null 2>&1 || true
  rm -rf "$test_dir"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

"$pg_bin/initdb" -D "$test_dir/data" -U postgres -A trust --no-locale >/dev/null
"$pg_bin/pg_ctl" -D "$test_dir/data" -l "$test_dir/server.log" \
  -o "-k $test_dir -p 5432 -c listen_addresses=''" -w start >/dev/null

db() {
  "$pg_bin/psql" -X -q -v ON_ERROR_STOP=1 -h "$test_dir" -p 5432 -U postgres -d postgres "$@"
}

db <<'SQL'
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create table auth.users (id uuid primary key);
SQL
db -f "$supabase_dir/migrations/20261129010000_milestone_one.sql"
db -f "$supabase_dir/tests/profile-revision-fixtures.sql"
for migration in "$supabase_dir"/migrations/*.sql; do
  case "$migration" in
    */20261129010000_milestone_one.sql) continue ;;
  esac
  db -f "$migration"
done
db -f "$supabase_dir/tests/profile-revision-schema.test.sql"

npm --prefix "$supabase_dir/.." run build --workspace apps/backend
AUTOFILL_TEST_PG_SOCKET="$test_dir" node --test \
  "$supabase_dir/../apps/backend/src/features/profiles/onboarding-publication.integration.mjs" \
  "$supabase_dir/../apps/backend/src/features/ingestion/pdf-revision.integration.mjs"
