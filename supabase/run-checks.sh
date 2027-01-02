#!/usr/bin/env bash
# Runs schema.sql (twice) and check-security.sql in the local Supabase started by "npx supabase start". Only for that
# throwaway database: never point it at the real one. Fails unless every row says PASS.
set -euo pipefail
cd "$(dirname "$0")"
db=$(docker ps --format '{{.Names}}' | grep '^supabase_db_' | head -1)
run() { docker exec -i -e PGOPTIONS="-c client_min_messages=error" "$db" psql -U postgres -v ON_ERROR_STOP=1 -q -At -1 < "$1"; }
run schema.sql > /dev/null
run schema.sql > /dev/null
result=$(run check-security.sql 2>/dev/null) || { run check-security.sql; exit 1; }
echo "$result"
passed=$(grep -c '^PASS|' <<< "$result" || true)
if [ "$passed" -lt 70 ] || grep -q '^FAIL|' <<< "$result"; then echo "Database rules: NOT all passed"; exit 1; fi
echo "Database rules: all $passed passed"
