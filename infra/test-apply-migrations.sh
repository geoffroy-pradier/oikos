#!/usr/bin/env bash
# Test de `infra/apply-migrations.sh` (ticket 218), lancé par `ci` : `pnpm test:db:deploy`.
# Chaque scénario crée sa propre base jetable `oikos_deploy_test_<aléatoire>` sur le serveur désigné, et la
# supprime à la fin ; la base `postgres` n'est jamais modifiée.
#
#   MIGRATIONS_TEST_ADMIN_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres pnpm test:db:deploy
set -euo pipefail

admin="${MIGRATIONS_TEST_ADMIN_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
apply_script="$here/apply-migrations.sh"
real_migrations="$here/../packages/db/supabase/migrations"
work="$(mktemp -d)"
dbs=()
cleanup() {
  for db in "${dbs[@]}"; do
    psql "$admin" -X -q -c "drop database if exists $db with (force)" > /dev/null || true
  done
  rm -rf "$work"
}
trap cleanup EXIT
export PGOPTIONS='-c client_min_messages=warning'

fresh_db() {
  local db
  db="oikos_deploy_test_$(od -An -N6 -tx1 /dev/urandom | tr -d ' \n')"
  psql "$admin" -X -q -v ON_ERROR_STOP=1 -c "create database $db" > /dev/null
  dbs+=("$db")
  url="${admin%/*}/$db"
}
q() { psql "$url" -X -q -At -v ON_ERROR_STOP=1 -c "$1"; }
run() { bash "$apply_script" "$@" -- psql "$url" > "$work/out" 2>&1; }
apply() { run "$@" || fail "déploiement en échec"; }
fail() {
  echo "ÉCHEC : $1" >&2
  cat "$work/out" >&2
  exit 1
}
expect() {
  [ "$2" = "$3" ] || fail "$1 (attendu « $3 », obtenu « $2 »)"
  echo "ok - $1"
}
times_applied() { q "select count(*) from public.migration_log where name = '$1'"; }
recorded() { q "select count(*) from supabase_migrations.schema_migrations"; }

# Migrations factices : chacune note son passage dans `migration_log`.
mig="$work/migrations"
mkdir -p "$mig"
touch "$work/out"
cat > "$mig/20260101000001_log.sql" << 'SQL'
create table public.migration_log (name text not null);
create function public.migration_label(t text) returns text language plpgsql as $$
begin return 'migration : ' || t || E'\n'; end $$;
insert into public.migration_log values ('m1')
SQL
add() { printf "insert into public.migration_log values ('%s');\n%s\n" "$2" "${3:-}" > "$mig/$1"; }
add 20260101000002_two.sql m2

echo "# Base neuve, déploiements successifs"
fresh_db
apply "$mig"
expect "base neuve : m1 appliquée une fois" "$(times_applied m1)" 1
expect "base neuve : m2 appliquée une fois" "$(times_applied m2)" 1
expect "base neuve : deux migrations enregistrées" "$(recorded)" 2
expect "enregistrement : nom de la migration" "$(q "select name from supabase_migrations.schema_migrations where version = '20260101000001'")" log
expect "enregistrement : texte exact du fichier" \
  "$(q "select md5(statements[1]) from supabase_migrations.schema_migrations where version = '20260101000001'")" \
  "$(md5sum < "$mig/20260101000001_log.sql" | cut -d' ' -f1)"
apply "$mig"
apply "$mig"
expect "deux déploiements de plus : rien n'est rejoué" "$(q "select count(*) from public.migration_log")" 2
grep -q '0 migrations nouvelles' "$work/out" || fail "le dernier déploiement annonce des migrations appliquées"
expect "deux déploiements de plus : aucun enregistrement nouveau" "$(recorded)" 2

add 20260101000003_three.sql m3
apply "$mig"
expect "migration nouvelle : appliquée une fois" "$(times_applied m3)" 1
expect "migration nouvelle : les anciennes ne sont pas rejouées" "$(times_applied m1)$(times_applied m2)" 11

echo "# Migration en échec"
add 20260101000004_broken.sql m4 'select 1 / 0;'
add 20260101000005_after.sql m5
code=0
run "$mig" || code=$?
expect "migration en échec : le script échoue" "$code" 1
expect "migration en échec : son effet est annulé" "$(times_applied m4)" 0
expect "migration en échec : non enregistrée" "$(q "select count(*) from supabase_migrations.schema_migrations where version = '20260101000004'")" 0
expect "migration en échec : la suivante n'est pas appliquée" "$(times_applied m5)" 0
expect "migration en échec : la suivante n'est pas enregistrée" "$(recorded)" 3
add 20260101000004_broken.sql m4
apply "$mig"
expect "migration corrigée : appliquée une fois, puis la suivante" "$(times_applied m4)$(times_applied m5)" 11

echo "# Deux fichiers de même version"
add 20260101000005_twin.sql twin
code=0
run "$mig" || code=$?
expect "version en double : refusée" "$code" 2
expect "version en double : rien n'est appliqué" "$(times_applied twin)" 0
rm "$mig/20260101000005_twin.sql"

echo "# Migration illisible"
add 20260101000011_next.sql m11
mkdir "$mig/20260101000010_dir.sql"
ln -s absent.sql "$mig/20260101000012_link.sql"
for bad in 20260101000010_dir.sql 20260101000012_link.sql; do
  code=0
  run "$mig" || code=$?
  expect "illisible ($bad) : refusée" "$code" 2
  expect "illisible ($bad) : rien n'est appliqué ni enregistré" "$(times_applied m11)$(recorded)" 05
  rm -r "${mig:?}/$bad"
done
rm "$mig/20260101000011_next.sql"

echo "# Migration modifiée après son application"
cp "$mig/20260101000002_two.sql" "$work/two.sql"
echo "-- corrigée sur place" >> "$mig/20260101000002_two.sql"
add 20260101000010_ten.sql m10
code=0
run "$mig" || code=$?
expect "migration modifiée : le déploiement échoue" "$code" 1
grep -q '20260101000002_two.sql a changé' "$work/out" || fail "la migration modifiée n'est pas nommée"
expect "migration modifiée : rien n'est appliqué" "$(times_applied m10)$(times_applied m2)" 01
mv "$work/two.sql" "$mig/20260101000002_two.sql"
rm "$mig/20260101000010_ten.sql"

echo "# Exécutions simultanées"
# Une migration enregistrée par une autre exécution après le calcul des migrations à appliquer est sautée.
add 20260101000006_six.sql m6 "insert into supabase_migrations.schema_migrations (version) values ('20260101000007');"
add 20260101000007_seven.sql m7
apply "$mig"
expect "enregistrée entre-temps : non rejouée" "$(times_applied m6)$(times_applied m7)" 10
grep -q '20260101000007_seven.sql (déjà appliquée' "$work/out" || fail "m7 n'est pas annoncée comme déjà appliquée"
for n in 8 9; do add "2026010100000${n}_slow.sql" "m$n" 'select pg_sleep(0.3);'; done
pids=()
for i in 1 2 3; do
  bash "$apply_script" "$mig" -- psql "$url" > "$work/out$i" 2>&1 &
  pids+=($!)
done
for i in 1 2 3; do wait "${pids[$((i - 1))]}" || { cp "$work/out$i" "$work/out"; fail "exécution simultanée $i en échec"; }; done
expect "trois exécutions simultanées : chaque migration appliquée une fois" "$(times_applied m8)$(times_applied m9)" 11
expect "trois exécutions simultanées : enregistrements uniques" "$(recorded)" 9
printf '%s\n' 20260101000099_absent.sql > "$work/adopt"
apply --adopt "$work/adopt" "$mig"
expect "liste --adopt ignorée hors adoption" "$(recorded)" 9
# Ligne écrite par la CLI (`supabase db push`) : statements découpé, sans empreinte, texte différent du fichier.
add 20260101000010_cli.sql m10
q "insert into supabase_migrations.schema_migrations (version, name, statements)
   values ('20260101000010', 'cli', array['insert into public.migration_log values (''m10'')'])"
apply "$mig"
expect "ligne de la CLI à un seul élément : acceptée, non rejouée" "$(times_applied m10)" 0
expect "empreinte enregistrée par le script" \
  "$(q "select oikos_md5 from supabase_migrations.schema_migrations where version = '20260101000002'")" \
  "$(md5sum < "$mig/20260101000002_two.sql" | cut -d' ' -f1)"
rm "$mig/20260101000010_cli.sql"

echo "# Base déjà déployée sans table des migrations"
fresh_db
q "create schema game"
for f in "$mig"/2026010100000[1-3]_*.sql; do psql "$url" -X -q -v ON_ERROR_STOP=1 -f "$f"; done
code=0
run "$mig" || code=$?
expect "sans liste --adopt : le script échoue" "$code" 1
expect "sans liste --adopt : rien n'est créé" "$(q "select count(*) from pg_namespace where nspname = 'supabase_migrations'")" 0
expect "sans liste --adopt : rien n'est appliqué" "$(times_applied m4)" 0
printf '%s\n' 20260101000001_log.sql 20260101000002_two.sql 20260101000099_absent.sql > "$work/adopt"
code=0
run --adopt "$work/adopt" "$mig" || code=$?
expect "liste --adopt nommant un fichier absent : refusée" "$code" 2
ls "$mig" | head -3 > "$work/adopt"
apply --adopt "$work/adopt" "$mig"
expect "adoption : migrations de la version précédente non rejouées" "$(times_applied m1)$(times_applied m2)$(times_applied m3)" 111
expect "adoption : les suivantes appliquées une fois" "$(times_applied m4)$(times_applied m7)$(times_applied m9)" 101
expect "adoption : toutes enregistrées" "$(recorded)" 9
apply --adopt "$work/adopt" "$mig"
expect "adoption : un second déploiement ne rejoue rien" "$(q "select count(*) from public.migration_log")" 8

echo "# Migration bloquée par une transaction ouverte (lock_timeout)"
# Une session tient un verrou de lecture sur `migration_log` ; la migration, qui le modifie, doit attendre.
add 20260101000012_locked.sql m12 'alter table public.migration_log add column note text;'
hold() {
  psql "$url" -X -q -c "begin; lock table public.migration_log in access share mode; select pg_sleep($1); commit" \
    > /dev/null 2>&1 &
  holder=$!
  for _ in $(seq 100); do
    [ "$(q "select count(*) from pg_stat_activity where wait_event = 'PgSleep' and datname = current_database() and application_name = 'oikos_migration_test' and pid <> pg_backend_pid()")" -ge 1 ] && return
    sleep 0.1
  done
  fail "la session qui tient le verrou n'a pas démarré"
}
export PGAPPNAME=oikos_migration_test
hold 30
code=0
OIKOS_MIGRATION_LOCK_TIMEOUT_MS=300 OIKOS_MIGRATION_LOCK_ATTEMPTS=2 OIKOS_MIGRATION_LOCK_RETRY_DELAY_S=1 run "$mig" || code=$?
expect "verrou tenu : le script échoue" "$code" 1
grep -q 'verrou toujours tenu après 2 essais' "$work/out" || fail "l'abandon après les essais n'est pas annoncé"
expect "verrou tenu : deux essais" "$(grep -c 'canceling statement due to lock timeout' "$work/out")" 2
expect "verrou tenu : la migration n'est pas appliquée" "$(times_applied m12)" 0
expect "verrou tenu : colonne absente" "$(q "select count(*) from information_schema.columns where table_name = 'migration_log' and column_name = 'note'")" 0
expect "verrou tenu : sa ligne de suivi n'existe pas" "$(q "select count(*) from supabase_migrations.schema_migrations where version = '20260101000012'")" 0
kill "$holder"
q "select pg_terminate_backend(pid) from pg_stat_activity where wait_event = 'PgSleep' and datname = current_database() and application_name = 'oikos_migration_test' and pid <> pg_backend_pid()" > /dev/null
wait "$holder" || true
hold 2
OIKOS_MIGRATION_LOCK_TIMEOUT_MS=300 OIKOS_MIGRATION_LOCK_ATTEMPTS=20 OIKOS_MIGRATION_LOCK_RETRY_DELAY_S=1 apply "$mig"
grep -q 'nouvel essai' "$work/out" || fail "aucun nouvel essai n'a eu lieu"
expect "verrou libéré entre deux essais : migration appliquée une fois" "$(times_applied m12)" 1
expect "verrou libéré entre deux essais : enregistrée" "$(q "select count(*) from supabase_migrations.schema_migrations where version = '20260101000012'")" 1
wait "$holder" || true
add 20260101000013_next.sql m13
code=0
OIKOS_MIGRATION_LOCK_ATTEMPTS=0 run "$mig" || code=$?
expect "nombre d'essais invalide : refusé" "$code" 2
code=0
OIKOS_MIGRATION_LOCK_TIMEOUT_MS=vite run "$mig" || code=$?
expect "délai non numérique : refusé" "$code" 2
expect "réglage invalide : rien n'est appliqué" "$(times_applied m13)" 0
rm "$mig/20260101000013_next.sql"
unset PGAPPNAME

echo "# Migrations du dépôt, sur une base neuve"
fresh_db
# Substitut minimal de ce que fournit Supabase Auth : `deleted_at` (effacement en douceur) est lu par
# `game.auth_user_exists` (#565), qu'une fonction SQL valide dès sa création.
q "create schema auth; create table auth.users (id uuid primary key, email text, deleted_at timestamptz);
   create function auth.uid() returns uuid language sql stable
     as \$\$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid \$\$"
apply "$real_migrations"
expect "migrations du dépôt : toutes appliquées et enregistrées" "$(recorded)" "$(ls "$real_migrations" | wc -l)"
expect "migrations du dépôt : texte exact enregistré" \
  "$(q "select string_agg(md5(statements[1]), ' ' order by version) from supabase_migrations.schema_migrations")" \
  "$(for f in "$real_migrations"/*.sql; do md5sum < "$f" | cut -d' ' -f1; done | paste -sd' ')"
apply "$real_migrations"
grep -q '0 migrations nouvelles' "$work/out" || fail "migrations du dépôt rejouées au second déploiement"
echo "ok - migrations du dépôt : un second déploiement ne rejoue rien"
