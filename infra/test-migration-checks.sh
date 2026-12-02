#!/usr/bin/env bash
# Test, sur des dépôts git jetables, du contrôle `ci` des migrations (`infra/check-migrations.sh`) et de la liste
# d'adoption du déploiement (`adoption_list` de `infra/deploy.sh`). Lancé par `ci` (job `static`), sans base de données :
#
#   bash infra/test-migration-checks.sh
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
check="$here/check-migrations.sh"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
dir=packages/db/supabase/migrations
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.test GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.test
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null

fail() { echo "ÉCHEC : $1" >&2; cat "$work/out" >&2; exit 1; }
touch "$work/out"

# Dépôt neuf dont `main` publie deux migrations, la plus récente 20260101000020.
fresh_repo() {
  repo="$work/repo-$RANDOM$RANDOM"
  git init -q -b main "$repo"
  mkdir -p "$repo/$dir"
  echo "select 1;" > "$repo/$dir/20260101000010_one.sql"
  echo "select 2;" > "$repo/$dir/20260101000020_two.sql"
  echo "# OIKOS" > "$repo/README.md"
  commit "main"
  base="$(git -C "$repo" rev-parse HEAD)"
}
commit() { git -C "$repo" add -A && git -C "$repo" commit -q --allow-empty -m "$1"; }
# Le changement, commité sur `main`, doit passer (`accepts`) ou être refusé (`refuses`) par le contrôle.
accepts() { (cd "$repo" && bash "$check" "$base" HEAD) > "$work/out" 2>&1 || fail "$1 : refusé à tort"; echo "ok - $1"; }
refuses() {
  if (cd "$repo" && bash "$check" "$base" HEAD) > "$work/out" 2>&1; then fail "$1 : accepté à tort"; fi
  grep -q "$2" "$work/out" || fail "$1 : message attendu « $2 »"
  echo "ok - $1"
}

echo "# Contrôle des migrations d'un changement"
fresh_repo; echo "doc" >> "$repo/README.md"; commit "doc"
accepts "aucune migration touchée"
fresh_repo; echo "select 3;" > "$repo/$dir/20260101000030_three.sql"; commit "add"
accepts "migration ajoutée après la dernière publiée"
fresh_repo; echo "select 3;" > "$repo/$dir/20260101000015_late.sql"; commit "add"
refuses "migration ajoutée avant la dernière publiée (branche partie avant une fusion)" "rangée avant 20260101000020_two.sql"
fresh_repo; echo "select 3;" > "$repo/$dir/20260101000020_zz.sql"; commit "add"
refuses "migration ajoutée de même version que la dernière publiée" "version 20260101000020 déjà publiée"
fresh_repo; echo "select 3;" > "$repo/$dir/020260101000030_zero.sql"; commit "add"
refuses "ordre des noms, celui des outils, même pour une version plus grande en nombre" "rangée avant"
fresh_repo; echo "select 3;" > "$repo/$dir/20260101000030_three.sql"; echo "select 4;" > "$repo/$dir/20260101000040_four.sql"
commit "add"
accepts "deux migrations ajoutées après la dernière publiée"
fresh_repo; echo "select 3;" > "$repo/$dir/20260101000030_three.sql"; echo "select 4;" > "$repo/$dir/20260101000030_four.sql"
commit "add"
refuses "deux migrations ajoutées de même version" "version 20260101000030 déjà prise par 20260101000030_four.sql"
fresh_repo; echo "select 3;" > "$work/three.sql"; ln -s "$work/three.sql" "$repo/$dir/20260101000030_three.sql"; commit "add"
refuses "migration ajoutée sous forme de lien symbolique" "pas un fichier ordinaire (mode 120000)"
fresh_repo; echo "select 3;" > "$repo/$dir/20260101000030_bad name.sql"; commit "add"
refuses "nom de migration invalide" "Nom de migration invalide"
fresh_repo; echo "-- changée" >> "$repo/$dir/20260101000010_one.sql"; commit "modify"
refuses "migration publiée modifiée" "Migrations publiées modifiées"
fresh_repo; git -C "$repo" rm -q "$dir/20260101000010_one.sql"; commit "delete"
refuses "migration publiée supprimée" "Migrations publiées modifiées"
fresh_repo; git -C "$repo" mv "$dir/20260101000010_one.sql" "$dir/20260101000030_one.sql"; commit "rename"
refuses "migration publiée renommée, même vers une version plus grande" "Migrations publiées modifiées"
fresh_repo; cp "$repo/$dir/20260101000010_one.sql" "$work/one.sql"
rm "$repo/$dir/20260101000010_one.sql"; ln -s "$work/one.sql" "$repo/$dir/20260101000010_one.sql"; commit "symlink"
refuses "migration publiée remplacée par un lien symbolique au même contenu" "Migrations publiées modifiées"
repo="$work/empty"; git init -q -b main "$repo"; echo "# OIKOS" > "$repo/README.md"; commit "main"
base="$(git -C "$repo" rev-parse HEAD)"; mkdir -p "$repo/$dir"; echo "select 1;" > "$repo/$dir/1_first.sql"; commit "add"
accepts "première migration d'un dépôt qui n'en a aucune"
fresh_repo
if (cd "$repo" && bash "$check" 0000000000000000000000000000000000000001 HEAD) > "$work/out" 2>&1; then
  fail "base inconnue : accepté à tort"
fi
echo "ok - base inconnue du clone : le contrôle échoue au lieu de ne rien voir"

echo "# Liste d'adoption du déploiement"
# shellcheck source=deploy.sh
source "$here/deploy.sh"
fresh_repo; previous="$base"
echo "select 3;" > "$repo/$dir/20260101000030_three.sql"
echo "-- changée" >> "$repo/$dir/20260101000020_two.sql"
echo "doc" >> "$repo/README.md"
commit "next"; version="$(git -C "$repo" rev-parse HEAD)"
expected="20260101000010_one.sql"
[ "$(adoption_list "$repo" "$previous" "$version" "$dir")" = "$expected" ] \
  || fail "adoption : seules les migrations inchangées de la version précédente (obtenu « $(adoption_list "$repo" "$previous" "$version" "$dir") »)"
echo "ok - adoption : migration inchangée retenue ; modifiée et nouvelle écartées"
git -C "$repo" rm -q "$dir/20260101000010_one.sql"; commit "delete"; version="$(git -C "$repo" rev-parse HEAD)"
[ -z "$(adoption_list "$repo" "$previous" "$version" "$dir")" ] || fail "adoption : migration supprimée retenue"
echo "ok - adoption : migration supprimée depuis écartée"
[ "$(adoption_list "$repo" "$previous" "$previous" "$dir" | tr '\n' ' ')" = "20260101000010_one.sql 20260101000020_two.sql " ] \
  || fail "adoption : même version, toutes les migrations dans l'ordre des noms"
echo "ok - adoption : même version, toutes les migrations, dans l'ordre"
if adoption_list "$repo" 0000000000000000000000000000000000000001 "$version" "$dir" > /dev/null 2>&1; then
  fail "adoption : version précédente inconnue du clone acceptée"
fi
echo "ok - adoption : version précédente inconnue du clone, échec (le déploiement s'arrête sans liste)"
