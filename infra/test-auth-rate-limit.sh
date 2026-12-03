#!/usr/bin/env bash
# Limites de débit de Supabase Auth par adresse du client (#1135), sur une pile jetable : Postgres, GoTrue réglé
# comme par `docker-compose.oikos.yml`, une passerelle, et Caddy avec le Caddyfile du dépôt.
# Il montre que GoTrue ne limite rien par adresse sans l'en-tête de `GOTRUE_RATE_LIMIT_HEADER` ; qu'avec la
# surcouche, une même adresse publique est refusée (429) au-delà de la limite sur /otp, /recover, /verify et
# /token, chacun avec son propre compteur, mais pas une autre ; qu'aucun en-tête forgé par le client ne contourne
# la limite ; et qu'une adresse privée (passerelle Docker) ne reçoit aucune limite, plutôt qu'un compteur commun
# (#1506).
# Passerelle : Envoy, avec les fichiers du compose officiel, si SUPABASE_DOCKER_DIR désigne son dossier `docker` ;
# sinon un Caddy qui retire `/auth/v1` comme elle. Images : GOTRUE_IMAGE, POSTGRES_IMAGE, CADDY_IMAGE.
# Rien n'est publié sur l'hôte. Conteneurs, volumes et réseaux, nommés par OIKOS_TEST_PREFIX, sont supprimés à la fin.
# Linux seulement : l'hôte joint les conteneurs par leur adresse sur les réseaux Docker, ce que Docker Desktop
# (macOS, Windows) ne permet pas. Deux réseaux prennent des plages de documentation que Caddy ne tient pas pour
# privées (198.51.100.0/24, 203.0.113.0/24) : le script s'arrête si l'hôte les route déjà ailleurs, et deux
# exécutions simultanées sur un même hôte se gêneraient.
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
prefix="${OIKOS_TEST_PREFIX:-oikos-auth-limit-$$}"
gotrue_image="${GOTRUE_IMAGE:-supabase/gotrue:v2.198.0}"
postgres_image="${POSTGRES_IMAGE:-postgres:17.12-alpine3.24}"
caddy_image="${CADDY_IMAGE:-caddy:2.10-alpine}"
work="$(mktemp -d)"
cleanup() {
  docker rm -f -v "$prefix-db" "$prefix-auth" "$prefix-gw" "$prefix-caddy" > /dev/null 2>&1 || true
  docker network rm "$prefix-a" "$prefix-b" "$prefix-c" > /dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
fail() { echo "$*" >&2; docker logs --tail 20 "$prefix-auth" >&2 || true; exit 1; }
[ "$(uname -s)" = Linux ] || fail "Linux requis : l'hôte doit joindre les conteneurs par leur adresse"
pull() { # trois essais : un registre qui hoquette ne fait pas échouer le contrôle ; une image présente est gardée
  local attempt
  docker image inspect "$1" > /dev/null 2>&1 && return 0
  for attempt in 1 2 3; do
    docker pull -q "$1" > /dev/null && return 0
    [ "$attempt" = 3 ] || sleep $((attempt * 10))
  done
  fail "image $1 : trois essais de téléchargement ont échoué"
}

# Réglages du service `auth` de la surcouche ; `${VAR:-défaut}` lit VAR dans l'environnement. Les débits de
# remplissage sont mis au plus bas : les 30 premières requêtes (rafale fixe de GoTrue) passent, aucune autre.
export OIKOS_AUTH_RATE_LIMIT_OTP=1 OIKOS_AUTH_RATE_LIMIT_VERIFY=1 OIKOS_AUTH_RATE_LIMIT_TOKEN_REFRESH=1
overlay_env=()
while IFS= read -r line; do
  name="${line%%:*}" value="${line#*: }"
  value="${value#\'}" value="${value%\'}"
  if [[ $value =~ ^\$\{([A-Z0-9_]+):-(.*)\}$ ]]; then
    var="${BASH_REMATCH[1]}" default="${BASH_REMATCH[2]}"
    value="${!var:-$default}"
  fi
  overlay_env+=(-e "$name=$value")
done < <(sed -n '/^  auth:$/,/^  [a-z]/s/^      \(GOTRUE_[A-Z_]*: .*\)$/\1/p' "$repo/infra/docker-compose.oikos.yml")
printf '%s\n' "${overlay_env[@]}" | grep -q '^GOTRUE_RATE_LIMIT_HEADER=.' \
  || fail "la surcouche ne règle pas GOTRUE_RATE_LIMIT_HEADER pour le service auth"

if [ -n "${SUPABASE_DOCKER_DIR:-}" ]; then
  gw_image="$(sed -n '/^  api-gw:$/,/^  [a-z]/s/^    image: *//p' "$SUPABASE_DOCKER_DIR/docker-compose.yml")"
  [ -n "$gw_image" ] || fail "aucune image api-gw dans $SUPABASE_DOCKER_DIR/docker-compose.yml"
  pull "$gw_image"
fi
for image in "$postgres_image" "$gotrue_image" "$caddy_image"; do pull "$image"; done

# L'hôte se présente à Caddy par la passerelle de chaque réseau : deux adresses publiques et une privée.
gw_a=203.0.113.1 gw_b=198.51.100.1
docker network create --subnet 203.0.113.0/24 --gateway "$gw_a" "$prefix-a" > /dev/null
docker network create --subnet 198.51.100.0/24 --gateway "$gw_b" "$prefix-b" > /dev/null
docker network create "$prefix-c" > /dev/null
docker run -d --name "$prefix-db" --network "$prefix-a" --network-alias db -e POSTGRES_PASSWORD=demo \
  "$postgres_image" > /dev/null
# Rôle et schéma qu'attend GoTrue (comme `hack/init_postgres.sql` de son dépôt) ; mot de passe de démonstration.
for _ in $(seq 1 60); do
  docker exec "$prefix-db" pg_isready -q -h 127.0.0.1 -U postgres 2> /dev/null && break
  sleep 1
done
docker exec -i "$prefix-db" psql -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres > /dev/null << 'SQL'
create user supabase_admin login createrole createdb replication bypassrls;
create user supabase_auth_admin noinherit createrole login password 'demo';
create schema if not exists auth authorization supabase_auth_admin;
grant create on database postgres to supabase_auth_admin;
alter user supabase_auth_admin set search_path = 'auth';
SQL

start_auth() { # réglages de base d'une instance de démonstration, puis ceux donnés en arguments
  docker rm -f -v "$prefix-auth" > /dev/null 2>&1 || true
  docker run -d --name "$prefix-auth" --network "$prefix-a" --network-alias auth \
    -e GOTRUE_API_HOST=0.0.0.0 -e GOTRUE_API_PORT=9999 -e API_EXTERNAL_URL=http://supabase.localhost:8080/auth/v1 \
    -e GOTRUE_DB_DRIVER=postgres -e GOTRUE_DB_DATABASE_URL=postgres://supabase_auth_admin:demo@db:5432/postgres \
    -e GOTRUE_SITE_URL=http://web.localhost:8080 -e GOTRUE_JWT_SECRET=demo-jwt-secret-for-a-throwaway-stack \
    -e GOTRUE_JWT_AUD=authenticated -e GOTRUE_JWT_EXP=3600 -e GOTRUE_EXTERNAL_EMAIL_ENABLED=true \
    -e GOTRUE_MAILER_AUTOCONFIRM=true -e GOTRUE_SMTP_MAX_FREQUENCY=1s "$@" "$gotrue_image" auth > /dev/null
}

if [ -n "${SUPABASE_DOCKER_DIR:-}" ]; then
  envoy="$SUPABASE_DOCKER_DIR/volumes/api/envoy"
  docker run -d --name "$prefix-gw" --network "$prefix-a" --network-alias api-gw --dns-option ndots:1 --dns-search . \
    -v "$envoy/envoy.yaml:/etc/envoy/envoy.yaml:ro" -v "$envoy/cds.yaml:/etc/envoy/cds.yaml:ro" \
    -v "$envoy/lds.template.yaml:/etc/envoy/lds.template.yaml:ro" \
    -v "$envoy/docker-entrypoint.sh:/docker-entrypoint.sh:ro" \
    -e ANON_KEY=demo-anon-key -e SERVICE_ROLE_KEY=demo-service-key -e SUPABASE_PUBLIC_URL=http://supabase.localhost:8080 \
    -e DASHBOARD_USERNAME=demo -e DASHBOARD_PASSWORD=demo --entrypoint /bin/sh "$gw_image" /docker-entrypoint.sh > /dev/null
else
  gw_image="$caddy_image (substitut)"
  printf ':8000 {\n\thandle_path /auth/v1/* {\n\t\treverse_proxy auth:9999\n\t}\n}\n' > "$work/gateway"
  docker run -d --name "$prefix-gw" --network "$prefix-a" --network-alias api-gw \
    -v "$work/gateway:/etc/caddy/Caddyfile:ro" "$caddy_image" > /dev/null
fi

# Caddy du dépôt en HTTP simple, joignable sur les trois réseaux.
sed -e 's/^{\$OIKOS_DOMAIN} {/http:\/\/web.localhost:8080 {/' \
    -e 's/^olympe\.{\$OIKOS_DOMAIN} {/http:\/\/olympe.localhost:8080 {/' \
    -e 's/^supabase\.{\$OIKOS_DOMAIN} {/http:\/\/supabase.localhost:8080 {/' \
    "$repo/infra/Caddyfile" > "$work/Caddyfile"
docker run -d --name "$prefix-caddy" --network "$prefix-a" -e OIKOS_ACME_EMAIL=ci@example.test \
  -e OIKOS_DOMAIN=jeu.example.test -v "$work/Caddyfile:/etc/caddy/Caddyfile:ro" "$caddy_image" > /dev/null
docker network connect "$prefix-b" "$prefix-caddy"
docker network connect "$prefix-c" "$prefix-caddy"
addr() { docker inspect -f "{{(index .NetworkSettings.Networks \"$prefix-$1\").IPAddress}}" "$prefix-caddy"; }
client_a="$(addr a)" client_b="$(addr b)" client_c="$(addr c)"

n=0
call() { # adresse de Caddy, point d'entrée, options de curl ; affiche le code HTTP. Un compte neuf par requête,
  # incrémenté par l'appelant (`call` tourne dans un sous-shell) : seule la limite par adresse peut jouer.
  local ip="$1" endpoint="$2" mail="joueur-$n@example.test" path data
  shift 2
  case "$endpoint" in
    otp) path=/auth/v1/otp data="{\"email\":\"$mail\"}" ;;
    recover) path=/auth/v1/recover data="{\"email\":\"$mail\"}" ;;
    verify) path=/auth/v1/verify data="{\"type\":\"email\",\"email\":\"$mail\",\"token\":\"000000\"}" ;;
    token) path='/auth/v1/token?grant_type=password' data="{\"email\":\"$mail\",\"password\":\"pas-le-bon\"}" ;;
  esac
  curl -sS --noproxy '*' -o "$work/body" -w '%{http_code}' -H 'Host: supabase.localhost' -H 'apikey: demo-anon-key' \
    -H 'Content-Type: application/json' -X POST -d "$data" "$@" "http://$ip:8080$path"
}
health() {
  curl -s --noproxy '*' --connect-timeout 5 -o /dev/null -w '%{http_code}' -H 'Host: supabase.localhost' \
    -H 'apikey: demo-anon-key' "http://$1:8080/auth/v1/health" || true
}
wait_auth() {
  local ip
  for _ in $(seq 1 60); do
    [ "$(health "$client_a")" = 200 ] && break
    sleep 1
  done
  for ip in "$client_a" "$client_b" "$client_c"; do
    [ "$(health "$ip")" = 200 ] || fail "Supabase Auth injoignable par Caddy en $ip (plage routée par l'hôte ?)"
  done
}
expect_ok() { # une adresse, un point d'entrée, un nombre de requêtes, un libellé, des options de curl : aucune
  local ip="$1" endpoint="$2" count="$3" label="$4" i code # n'est limitée
  shift 4
  for i in $(seq 1 "$count"); do
    n=$((n + 1))
    code="$(call "$ip" "$endpoint" "$@")"
    [ "$code" != 429 ] && [ "${code:0:1}" != 5 ] || fail "$endpoint, $label, n° $i : $code $(cat "$work/body")"
  done
  echo "  $endpoint, $label : dernière en $code"
}
expect_limited() { # une adresse, un point d'entrée, un libellé, des options de curl : refus de débit
  local ip="$1" endpoint="$2" label="$3" code
  shift 3
  n=$((n + 1))
  code="$(call "$ip" "$endpoint" "$@")"
  [ "$code" = 429 ] && grep -q over_request_rate_limit "$work/body" \
    || fail "$endpoint, $label : $code $(cat "$work/body"), attendu 429 over_request_rate_limit"
  echo "  $endpoint, $label : 429"
}

echo "Passerelle : $gw_image ; GoTrue : $gotrue_image"
echo "Témoin, sans les réglages de la surcouche : aucune limite par adresse."
start_auth
wait_auth
expect_ok "$client_a" otp 40 '40 requêtes de la même adresse'
expect_ok "$client_a" token 40 '40 requêtes de la même adresse'

echo "Avec les réglages de la surcouche :"
start_auth "${overlay_env[@]}"
wait_auth
# Chaque point d'accès a son propre compteur : la même adresse, déjà limitée ailleurs, y a encore sa rafale.
for endpoint in otp recover verify token; do
  expect_ok "$client_a" "$endpoint" 30 '30 requêtes de la même adresse'
  expect_limited "$client_a" "$endpoint" 'même adresse, 31e requête'
  expect_limited "$client_a" "$endpoint" 'X-Oikos-Client-Ip forgé' -H 'X-Oikos-Client-Ip: 2001:db8::1'
  expect_limited "$client_a" "$endpoint" 'X-Oikos-Client-Ip forgé deux fois' \
    -H 'x-oikos-client-ip: 2001:db8::2' -H 'X-Oikos-Client-Ip: 2001:db8::3'
  expect_limited "$client_a" "$endpoint" 'X-Forwarded-For forgé' -H 'X-Forwarded-For: 2001:db8::4'
  expect_limited "$client_a" "$endpoint" 'Sb-Forwarded-For forgé' -H 'Sb-Forwarded-For: 2001:db8::5'
  expect_limited "$client_a" "$endpoint" 'X-Real-Ip et Forwarded forgés' \
    -H 'X-Real-Ip: 2001:db8::6' -H 'Forwarded: for="[2001:db8::7]"'
  expect_ok "$client_b" "$endpoint" 1 'une autre adresse, ensuite'
  # Si Caddy posait l'adresse privée, la 31e requête serait refusée ; s'il laissait passer l'en-tête forgé, la
  # première le serait, puisqu'il désigne l'adresse déjà limitée.
  expect_ok "$client_c" "$endpoint" 31 "adresse privée, en-têtes forgés à l'adresse limitée" \
    -H "X-Oikos-Client-Ip: $gw_a" -H "Sb-Forwarded-For: $gw_a"
done
docker logs "$prefix-auth" > "$work/auth.log" 2>&1
grep -q 'does not have a value for the rate limiting header' "$work/auth.log" \
  || fail "GoTrue n'a pas signalé les requêtes sans adresse"
echo "  adresse privée : GoTrue signale dans son journal les requêtes qu'il ne limite pas"
echo "Limites de débit de Supabase Auth par adresse : vérifiées."
