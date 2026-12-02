#!/usr/bin/env bash
# Contrôle `ci` des migrations d'un changement, de <base> à <head> (ADR 0004), dans le clone courant :
#
#   check-migrations.sh <base> [<head>]
#
# 1. Une migration publiée est immuable : ni modifiée, ni supprimée, ni renommée, ni changée de type (fichier
#    remplacé par un lien symbolique). Un renommage compte comme une suppression.
# 2. Une migration ajoutée vient, dans l'ordre des noms (`LC_ALL=C`), après toutes celles de <base>, et sa version
#    n'y est pas déjà, ni dans une autre migration ajoutée. C'est un fichier ordinaire (mode 100644 ou 100755), pas un
#    lien symbolique ni un sous-module. Une base déployée applique les migrations dans l'ordre des fusions, une base neuve (`ci`,
#    `db:reset`) dans l'ordre des noms : une migration rangée avant la dernière déjà publiée serait jouée après elle
#    au déploiement, avant elle partout ailleurs. On la renumérote avant la fusion. Les migrations déjà publiées hors
#    d'ordre ne sont pas contrôlées.
set -euo pipefail
export LC_ALL=C

base="${1:?usage : check-migrations.sh <base> [<head>]}"
head="${2:-HEAD}"
dir=packages/db/supabase/migrations

# Liste lue avant tout filtre : un `git diff` en échec arrête le script au lieu de passer pour vide.
touched="$(git diff --no-renames --diff-filter=a --name-only "$base" "$head" -- "$dir")"
if [ -n "$touched" ]; then
  echo "::error::Migrations publiées modifiées, supprimées, renommées ou changées de type : $touched" >&2
  exit 1
fi

published="$(git ls-tree --name-only "$base" -- "$dir/")"
last=""
declare -A versions
while IFS= read -r path; do
  name="$(basename "$path")"
  [[ "$name" =~ ^([0-9]+)_.*\.sql$ ]] || continue
  versions[${BASH_REMATCH[1]}]=1
  if [[ "$name" > "$last" ]]; then last="$name"; fi
done <<< "$published"

added="$(git diff --no-renames --diff-filter=A --name-only "$base" "$head" -- "$dir")"
status=0
declare -A added_versions
while IFS= read -r path; do
  [ -n "$path" ] || continue
  name="$(basename "$path")"
  mode="$(git ls-tree "$head" -- "$path" | cut -d' ' -f1)"
  if ! [[ "$name" =~ ^([0-9]+)_[A-Za-z0-9_-]+\.sql$ ]] || [ "$(dirname "$path")" != "$dir" ]; then
    echo "::error::Nom de migration invalide : $path" >&2
    status=1
  elif [ "$mode" != 100644 ] && [ "$mode" != 100755 ]; then
    echo "::error::Migration ajoutée $name : pas un fichier ordinaire (mode ${mode:-inconnu})" >&2
    status=1
  elif [ -n "${versions[${BASH_REMATCH[1]}]:-}" ]; then
    echo "::error::Migration ajoutée $name : version ${BASH_REMATCH[1]} déjà publiée ; la renuméroter" >&2
    status=1
  elif [ -n "${added_versions[${BASH_REMATCH[1]}]:-}" ]; then
    echo "::error::Migration ajoutée $name : version ${BASH_REMATCH[1]} déjà prise par ${added_versions[${BASH_REMATCH[1]}]} ; la renuméroter" >&2
    status=1
  elif ! [[ "$name" > "$last" ]]; then
    echo "::error::Migration ajoutée $name : rangée avant $last, déjà publiée ; la renuméroter" >&2
    status=1
  fi
  [[ "$name" =~ ^([0-9]+)_ ]] && added_versions[${BASH_REMATCH[1]}]="${added_versions[${BASH_REMATCH[1]}]:-$name}"
  :
done <<< "$added"
exit "$status"
