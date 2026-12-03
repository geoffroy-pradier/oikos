# Infrastructure OIKOS

Socle de déploiement décrit dans `docs/specs/14-infrastructure.md`. Ce dossier ne contient **aucun secret** :
toutes les valeurs sensibles vivent dans le fichier `.env` du serveur, créé et rempli par un humain.

| Fichier | Rôle |
| --- | --- |
| `docker-compose.oikos.yml` | Surcouche au compose officiel de Supabase : désactive les services inutiles, ajoute API, moteur et Caddy |
| `Caddyfile` | HTTPS, fichiers statiques du client et du back-office, proxy vers l'API et Supabase |
| `docker/static.sh`, `docker/Dockerfile.static` | Construction du client joueur et du back-office, image de transport `oikos-static` |
| `install-static.sh` | Sur le serveur : copie les fichiers de l'image dans `static/releases/`, bascule par lien symbolique |
| `test-static.sh` | Contrôle lancé par `ci` : construction, installation, service par Caddy, en-têtes de sécurité |
| `test-auth-rate-limit.sh` | Contrôle lancé par `ci` : limites de débit de Supabase Auth par adresse, derrière le `Caddyfile` (voir plus bas) |
| `backup/pgbackrest.conf`, `backup/backup.sh` | Archivage continu et sauvegardes vers un stockage objet |
| `.env.example` | Variables OIKOS à ajouter au `.env` de Supabase |

En local, rien de tout cela n'est nécessaire : `pnpm db:start` lance Supabase par sa CLI (`packages/db/supabase/`).

## Installation sur un VPS, pas à pas

Les étapes marquées 👤 exigent un humain (commande de serveur, domaine, secrets : voir `CLAUDE.md`).

1. 👤 **Commander le VPS** (Debian 12 ou Ubuntu 24.04, 8 Go de mémoire au minimum, voir 14.1) et un bucket de stockage objet pour les sauvegardes.
2. 👤 **DNS** : faire pointer `<domaine>`, `supabase.<domaine>` et `olympe.<domaine>` vers le serveur.
3. **Durcir le serveur** : compte non root, connexion SSH par clé uniquement, pare-feu limité aux ports 22, 80 et 443, `fail2ban`, mises à jour de sécurité automatiques.
4. **Installer Docker Engine** et le greffon Compose (v2.24 ou plus, requis pour `!reset` et `!override`).
5. **Préparer l'arborescence** dans `/opt/oikos` :
   ```bash
   git clone --depth 1 --branch <étiquette-épinglée> https://github.com/supabase/supabase supabase
   git clone https://github.com/geoffroy-pradier/oikos oikos
   mkdir -p static/web static/admin
   cp supabase/docker/.env.example supabase/docker/.env
   cat oikos/infra/.env.example >> supabase/docker/.env
   ```
   La version de Supabase est épinglée (une étiquette dont le compose nomme la passerelle `api-gw` ; les plus anciennes utilisent `kong` et ne conviennent pas à la surcouche) : on ne suit jamais `master` en production, et toute montée de version passe d'abord par la préproduction.
6. 👤 **Remplir `supabase/docker/.env`** : générer tous les secrets Supabase en suivant la documentation officielle d'auto-hébergement (mot de passe Postgres, secret JWT, clés d'API, identifiants du tableau de bord), renseigner les adresses publiques (`SITE_URL`, `API_EXTERNAL_URL`, `SUPABASE_PUBLIC_URL`), le SMTP du service d'e-mails transactionnels, puis les variables `OIKOS_*` et `PGBACKREST_*`. Fixer `PGRST_DB_SCHEMAS=public` : aucun autre schéma ne doit être exposé par PostgREST (`game` n'est lisible qu'à travers les vues de `public`).
7. **Démarrer** :
   ```bash
   cd /opt/oikos/supabase/docker
   docker compose -f docker-compose.yml -f ../../oikos/infra/docker-compose.oikos.yml up -d
   ```
   Caddy obtient les certificats au premier démarrage. La passerelle Supabase n'est pas publiée sur l'hôte : Caddy ne relaie que `/auth/v1`, `/rest/v1`, `/realtime/v1` et `/storage/v1`, et répond 404 au reste (Studio, pg-meta, MCP). Postgres n'écoute que sur `127.0.0.1`.
8. **Appliquer les migrations** depuis un poste autorisé, par tunnel SSH vers le port Postgres :
   ```bash
   pnpm exec supabase db push --workdir packages/db --db-url "$DATABASE_URL"
   ```
   Les migrations sont appliquées avant le basculement des conteneurs et restent compatibles avec la version précédente du code.
   Le service `realtime` doit être en bonne santé avant la première application : il crée son schéma (`realtime.messages`) à la première vérification de santé de son locataire, et la migration de la diffusion des messages (ADR 0008) y pose les règles d'abonnement.
   Sans ce schéma, cette migration n'écrit pas les règles et l'annonce par un avertissement : les canaux privés restent fermés, l'onglet Messages relit à intervalle régulier.
   Vérifier après la première application que `select count(*) from pg_policies where schemaname = 'realtime' and tablename = 'messages'` rend 4 ; sinon, une fois Realtime en bonne santé, rejouer la migration `20261116000220_chat_broadcast.sql` par `psql -f`, elle est rejouable.
   Ces règles sont posées par `postgres`, qui n'est pas propriétaire de `realtime.messages` : il ne le peut que par l'extension `supautils` de l'image Postgres de Supabase, dont le réglage `supautils.policy_grants` lui accorde cette table.
   La production doit donc tourner sur la même image Postgres de Supabase, avec ce réglage (`show supautils.policy_grants` doit citer `realtime.messages`) ; sur une autre image, la migration échoue faute de droits.
   `supabase db push` les enregistre dans `supabase_migrations.schema_migrations`, la table que lit ensuite `deploy.sh` (voir « Migrations au déploiement »).
   Les migrations créent le rôle `oikos_service` (sans connexion), qui porte les seuls droits de l'API et du moteur.
   👤 Créer ensuite le compte de connexion des services, membre de ce rôle, avec un mot de passe généré (jamais dans le dépôt), et le placer dans `OIKOS_DATABASE_URL` :
   ```sql
   create role oikos_app login password '<mot de passe généré>' in role oikos_service;
   ```
   Les services ne se connectent jamais avec le propriétaire des tables : ils ne peuvent ni supprimer une écriture, ni modifier un solde ou un stock hors des journaux.
   `OIKOS_DATABASE_URL` vise Postgres directement ou un pooler en mode session, jamais Supavisor en mode transaction (port 6543).
   Le moteur tient en effet un verrou consultatif de session, sur une connexion dédiée, pendant qu'il écrit la chronique des cités (#271) : derrière un pooler en mode transaction, ce verrou ne tiendrait pas, et deux moteurs pourraient appeler l'IA pour la même chronique.
9. **Sauvegardes** : installer pgBackRest à côté de Postgres avec `backup/pgbackrest.conf`, activer l'archivage (`archive_mode=on`, `archive_command='pgbackrest --stanza=oikos archive-push %p'`), créer la stanza (`pgbackrest --stanza=oikos stanza-create`), puis planifier `backup/backup.sh full` le dimanche et `backup/backup.sh diff` les autres jours. Tester une restauration chaque mois sur la préproduction.
   Après une restauration logique (`pg_dump` rechargé), et non physique, vider `game.ledger_entries.created_xact` (`update game.ledger_entries set created_xact = null`, sous le propriétaire, gardes levées le temps de la commande) : le compteur de transactions repart de zéro (ADR 0014).
10. **Accès d'administration** : Studio et les outils de supervision ne sont joignables que par VPN (WireGuard ou Tailscale) ; aucun n'est relayé par le `Caddyfile`. Le premier super-administrateur d'Olympe est inscrit en base par un humain : voir `docs/exploitation/acces-olympe.md`.
11. 👤 **Cloudflare** en façade (cache, pare-feu applicatif), une fois le domaine vérifié.
    Avant d'activer son proxy, déclarer ses plages d'adresses dans le `Caddyfile` (option globale `servers`, `trusted_proxies static <plages publiées par Cloudflare>` et `client_ip_headers CF-Connecting-IP`), sinon toutes les limites de Supabase Auth par adresse s'appliquent aux quelques relais de Cloudflare (voir « Limites de débit de Supabase Auth »).

## Déploiement automatique

Le flux `.github/workflows/deploy.yml` s'exécute à chaque fusion sur `main`.

1. **Images** : l'API et le moteur sont empaquetés en un fichier chacun (`infra/docker/bundle.mjs`), mis dans une image `node:24-alpine` sans dépendance ni outil de construction (`infra/docker/Dockerfile`, utilisateur non root), puis publiés sur `ghcr.io/<propriétaire>/oikos-api` et `oikos-engine` avec l'empreinte du commit et l'étiquette `main`. Le jeton fourni par GitHub Actions suffit.
2. **Clients statiques** (tâche `static`) : le client joueur et le back-office sont construits (`infra/docker/static.sh`) et publiés dans l'image de transport `ghcr.io/<propriétaire>/oikos-static`. L'adresse publique de Supabase et sa clé publique sont figées dans les fichiers à la construction : la tâche ne publie rien tant que les variables de dépôt `VITE_SUPABASE_URL` et `VITE_SUPABASE_PUBLISHABLE_KEY` n'existent pas.
3. **Déploiement** (tâche `deploy`, inactive par défaut) : `infra/deploy.sh` est copié sur le serveur puis exécuté. Il tire les images de la version, applique les seules migrations nouvelles (voir ci-dessous), démarre l'API — et le moteur si son image existe — sur la nouvelle version, puis interroge `/api/health`. Une fois l'API en bonne santé, `infra/install-static.sh` remplace `static/web` et `static/admin` par les fichiers de la même version (chaque version est copiée dans `static/releases/`, `web` et `admin` sont des liens symboliques remplacés par un renommage atomique ; la version précédente est conservée ; sans image `oikos-static` pour cette version, les clients restent tels quels, mais un registre injoignable fait échouer le déploiement). Caddy est recréé quand le `Caddyfile` a changé. Le fichier `.env` n'est modifié qu'en cas de succès : au moindre échec, les conteneurs sont relancés sur la version qu'il contient et la tâche est rouge. Les migrations, compatibles avec la version précédente du code, ne sont pas annulées.

### Migrations au déploiement

`deploy.sh` confie les migrations à `infra/apply-migrations.sh`, copié avec lui sur le serveur. Celui-ci n'applique que les fichiers dont la version (préfixe du nom) est absente de `supabase_migrations.schema_migrations` (colonnes `version`, `name`, `statements`, celles de la CLI Supabase), dans l'ordre des noms, chacun en une transaction qui contient son enregistrement : une migration en échec n'est pas enregistrée, les suivantes ne sont pas appliquées, et le déploiement revient à la version précédente. Les migrations déjà enregistrées ne sont jamais rejouées : un état intermédiaire d'une suite rejouée n'est plus exposé aux joueurs. Deux exécutions simultanées sont sérialisées par un verrou consultatif et n'appliquent chaque migration qu'une fois. Chaque transaction pose un `lock_timeout` et est retentée si un verrou la bloque (`OIKOS_MIGRATION_LOCK_TIMEOUT_MS`, `OIKOS_MIGRATION_LOCK_ATTEMPTS`, `OIKOS_MIGRATION_LOCK_RETRY_DELAY_S`, voir `.env.example`) ; après le dernier essai, le déploiement échoue sans rien appliquer de cette migration. Test : `pnpm test:db:deploy`, en `ci`, dans des bases jetables.

**Une migration publiée est immuable** : une fois sur `main`, elle n'est plus modifiée, supprimée ni renommée, et toute correction passe par une migration nouvelle. Une migration enregistrée n'étant jamais rejouée, une modification sur place ne serait jamais déployée. `ci` refuse un tel changement, remplacement d'un fichier par un lien symbolique compris (étape « Published migrations are immutable and added ones come last », `infra/check-migrations.sh`), et `apply-migrations.sh` s'arrête, avant d'appliquer quoi que ce soit, si l'empreinte md5 qu'il a enregistrée d'une migration (colonne `oikos_md5`, propre au script : la CLI la laisse vide) diffère de celle de son fichier.

**Une migration ajoutée vient après toutes les migrations publiées**, dans l'ordre des noms.
Une base déployée applique les migrations dans l'ordre des fusions, une base neuve (`ci`, `db:reset`, rejeu) dans l'ordre des noms : une migration rangée avant une migration déjà publiée passerait au déploiement après elle, et partout ailleurs avant elle.
`ci` refuse donc une demande de fusion qui ajoute une migration rangée avant la dernière de la branche de base (premier parent du commit de fusion testé), ou de même version qu'une migration publiée ou qu'une autre migration ajoutée : on la renumérote avant la fusion.
Une migration ajoutée est un fichier ordinaire, jamais un lien symbolique.
Les 21 migrations déjà publiées hors de cet ordre ne sont pas contrôlées ; aucun écart d'empreinte du schéma n'en résulte aujourd'hui (#1111).
Test du contrôle et de la liste d'adoption de `deploy.sh`, sur des dépôts git jetables : `bash infra/test-migration-checks.sh`, en `ci` (job `static`).

**Base déjà déployée sans cette table** (migrations rejouées par l'ancien `deploy.sh`) : elle est reconnue à ce qu'aucune migration n'est enregistrée alors que le schéma `game` existe. Les migrations de la version précédente (`OIKOS_VERSION` du `.env`, lues par `git ls-tree`) dont le fichier n'a pas changé depuis (`git diff --quiet`) sont alors enregistrées sans être rejouées ; les autres, comme les nouvelles, sont appliquées. Sans version précédente connue, le déploiement s'arrête sans rien modifier : un humain enregistre les migrations déjà passées (`supabase migration repair --status applied <version>` ou insertion dans la table) avant de relancer. Une table qui n'enregistre qu'une partie des migrations passées (`supabase db push` à l'installation, puis l'ancien `deploy.sh`) n'est pas reconnue ainsi : les absentes sont rejouées une fois, ce que la rejouabilité permet.

La rejouabilité reste exigée (CLAUDE.md, règle 9) : `pnpm test:db:replay` rejoue la suite entière en `ci`, après `db:reset` puis sur la base remplie par les tests d'intégration.

Pour l'activer, un humain doit, une fois le serveur prêt :

- créer les secrets de dépôt `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS` ;
- créer les variables de dépôt `VITE_SUPABASE_URL` (`https://supabase.<domaine>`) et `VITE_SUPABASE_PUBLISHABLE_KEY` (clé publique « anon » de l'instance : publique par nature, ce n'est pas un secret) ;
- dans le `.env` de Supabase : ajouter `https://olympe.<domaine>` à `ADDITIONAL_REDIRECT_URLS` (sinon le lien de connexion du back-office ramène sur le client joueur) et activer le second facteur TOTP de Supabase Auth, exigé par le back-office (variables `GOTRUE_MFA_TOTP_ENROLL_ENABLED` et `GOTRUE_MFA_TOTP_VERIFY_ENABLED` du service `auth` ; à confirmer sur la version épinglée lors de l'installation) ;
- pour le locataire de Realtime (table `_realtime.tenants`, ou l'API d'administration de Realtime selon la version épinglée) : n'admettre que les canaux privés (`private_only`), pour qu'aucun client ne diffuse, même hors de la base, et porter la limite de connexions simultanées (`max_concurrent_users`, 200 par défaut) à la cible de 13 (1 500), puis redémarrer le service `realtime` (ADR 0008) ;
- créer la variable de dépôt `DEPLOY_ENABLED` avec la valeur `true`, et protéger l'environnement GitHub `preproduction` s'il doit exiger une approbation ;
- sur le serveur : l'utilisateur de déploiement doit pouvoir lancer `docker compose`, écrire dans `/opt/oikos/oikos` (clone Git) et dans `/opt/oikos/supabase/docker/.env`, et lire les images du registre (`docker login ghcr.io` avec un jeton en lecture seule si le dépôt est privé). Attention : l'accès à Docker équivaut à un accès root, et ce `.env` contient tous les secrets du serveur ; ce compte doit être réservé au déploiement ;
- Caddy et la base doivent déjà tourner (`docker compose up -d` une première fois, étape 7) : le contrôle de santé passe par Caddy.

Cache : Caddy sert les fichiers nommés par leur empreinte (`/assets/*`) avec un cache définitif, et fait toujours revalider la coquille (`index.html`) et le service worker ; un fichier d'une version disparue répond 404, sans mise en cache.

En-têtes de sécurité : Caddy ajoute aux deux clients une politique de contenu (`Content-Security-Policy`) qui n'admet que les fichiers du domaine, l'API de jeu et `supabase.<domaine>` — la variable `VITE_SUPABASE_URL` doit donc valoir exactement `https://supabase.<domaine>`, sinon le navigateur bloque les appels à Supabase. Le script de thème en ligne du client joueur est admis par son empreinte, écrite dans le `Caddyfile` : si `apps/web/index.html` change ce script, `infra/test-static.sh` échoue et affiche l'empreinte à y reporter. Cloudflare (étape 11) ne doit ni réécrire les pages ni y injecter de script, qui serait bloqué.

Retour arrière manuel : relancer, depuis l'interface de GitHub, l'exécution du flux `deploy` d'un commit antérieur ; ou, sur le serveur, `bash /opt/oikos/oikos/infra/deploy.sh <empreinte du commit précédent>`. Les migrations de ce commit sont déjà enregistrées : aucune n'est rejouée ni annulée. Un commit antérieur au ticket 218 porte l'ancien `deploy.sh`, qui rejoue toute sa suite : sur le serveur, préférer la seconde forme.

Limites : le script n'a encore tourné sur aucun serveur réel ; le contrôle de santé ne porte que sur l'API (une réplique suffit à le valider, le moteur n'est pas contrôlé) ; un retour arrière automatique ne concerne que les conteneurs (les clients statiques, remplacés en dernier, ne le sont qu'après un contrôle de santé réussi) ; la production (étiquette de version, validation humaine) aura son propre flux.

## Limites de débit de Supabase Auth

GoTrue limite par adresse du client les demandes de lien et inscriptions (`/otp`, `/magiclink`, `/signup`, `/recover`, `/resend`, `PUT /user`), les ouvertures de lien (`/verify`) et les jetons (`/token`).
Chacun de ces points d'accès a son propre compteur, même ceux qui partagent une valeur (`internal/api/apilimiter` de GoTrue, un limiteur par point d'accès) : une adresse limitée sur `/otp` garde sa rafale sur `/recover`, `/verify` et `/token`.
Les compteurs vivent dans la mémoire du conteneur `auth` et repartent de zéro quand il redémarre.
Il ne le fait que s'il lit cette adresse dans l'en-tête nommé par `GOTRUE_RATE_LIMIT_HEADER` : sans cet en-tête, il ne limite rien (`internal/api/middleware.go`, même code de v2.197.0 à v2.199.0 ; constaté par l'essai ci-dessous).
La surcouche nomme cet en-tête `X-Oikos-Client-Ip` ; Caddy y pose l'adresse du client (`{client_ip}`), en écrasant toute valeur envoyée par le client, et retire `Sb-Forwarded-For`, que GoTrue sait lire aussi.
Quand cette adresse est privée (filtre `client_ip private_ranges` : 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 127.0.0.0/8, fd00::/8, ::1), Caddy retire l'en-tête au lieu de le poser (#1506).
Une telle adresse est celle d'une passerelle Docker ou d'un relais non déclaré, commune à des joueurs sans lien entre eux : un mauvais réglage laisse alors passer ces requêtes au lieu de les refuser toutes ensemble.
GoTrue ne lit que la première valeur de l'en-tête : `X-Forwarded-For` ne convient pas, car sa première valeur vient du client dès qu'un relais de confiance (Cloudflare) ajoute la sienne à la suite.
Valeurs : `OIKOS_AUTH_RATE_LIMIT_OTP`, `OIKOS_AUTH_RATE_LIMIT_VERIFY` et `OIKOS_AUTH_RATE_LIMIT_TOKEN_REFRESH` (`.env.example`), en requêtes par tranche de 5 minutes et par adresse, après une rafale de 30 que GoTrue accorde toujours.
Au-delà, GoTrue répond 429 (`over_request_rate_limit`), que l'écran de connexion explique (#953).
Le Supabase local et la CI n'en appliquent aucune (spécification 11.5), et c'est voulu.

Mise en service 👤 : `deploy.sh` recrée Caddy quand le `Caddyfile` change, mais pas le service `auth` ; un humain applique ses réglages par `docker compose -f … -f … up -d auth`.
L'ordre est indifférent : un GoTrue réglé qui ne reçoit pas l'en-tête ne limite rien et l'écrit dans son journal (« request does not have a value for the rate limiting header »), et un en-tête que GoTrue ne lit pas est sans effet.
Vérification, depuis un poste : 31 envois coup sur coup d'un code faux à `POST https://supabase.<domaine>/auth/v1/verify` (en-tête `apikey`, corps `{"type":"email","email":"…","token":"000000"}`) ; les 30 premiers répondent 403, le suivant 429, et une autre adresse reçoit aussitôt 403.

Caddy doit voir l'adresse publique du client, sinon des joueurs sans lien entre eux partagent une même limite, ou n'en ont aucune :
- derrière Cloudflare, seulement une fois ses plages déclarées (étape 11) ;
- en IPv6, Docker relaie les ports publiés par son relais en espace utilisateur quand le réseau du compose n'a pas d'IPv6 : Caddy voit alors l'adresse de la passerelle Docker pour tous ces clients.
  Cette adresse étant privée, ces clients ne sont pas limités du tout, et GoTrue l'écrit dans son journal à chaque requête.
  À vérifier en préproduction depuis une adresse IPv6, par l'essai ci-dessus : 31 réponses 403 sans 429 et ce message dans `docker compose logs auth` désignent ce cas ; donner alors l'IPv6 au réseau du compose ou ne publier Caddy qu'en IPv4.
- derrière un relais public non déclaré (Cloudflare avant l'étape 11), le filtre ne protège de rien : ses adresses sont publiques, et ses clients partagent ses compteurs.

Retour arrière 👤, si des joueurs sont refusés à tort (429 en série sans abus) :
1. relever les trois valeurs `OIKOS_AUTH_RATE_LIMIT_*` dans le `.env` du serveur (par exemple `100000` : la rafale reste de 30, mais elle se remplit à nouveau en moins d'une seconde), puis `docker compose -f docker-compose.yml -f ../../oikos/infra/docker-compose.oikos.yml up -d auth` depuis `/opt/oikos/supabase/docker` ; le conteneur `auth` est recréé, ce qui coupe Supabase Auth quelques secondes et remet les compteurs à zéro ;
2. ou couper toute limite par adresse : retirer du `Caddyfile` la ligne `request_header @public_client X-Oikos-Client-Ip {client_ip}`, puis recréer Caddy (`… up -d --force-recreate caddy`) ; GoTrue ne reçoit plus d'adresse, ne limite plus rien et l'écrit dans son journal.
   Cette modification du clone `/opt/oikos/oikos` est provisoire : un déploiement qui change le `Caddyfile` échoue sur `git checkout` tant qu'elle reste (l'annuler par `git -C /opt/oikos/oikos checkout -- infra/Caddyfile`) ; la correction durable passe par une demande de fusion.

La première voie est préférable : elle garde `.env` comme seule source des réglages et survit aux déploiements.

Test : `bash infra/test-auth-rate-limit.sh`, en `ci` (job `build`), sur une pile jetable (Postgres, GoTrue réglé comme par la surcouche, une passerelle, Caddy avec ce `Caddyfile`).
Il montre que GoTrue ne limite rien sans les réglages de la surcouche, puis qu'avec eux la 31e requête d'une même adresse publique sur `/otp`, `/recover`, `/verify` et `/token` est refusée (429), y compris avec `X-Oikos-Client-Ip`, `X-Forwarded-For`, `Sb-Forwarded-For`, `X-Real-Ip` ou `Forwarded` forgés, et qu'une autre adresse ne l'est pas.
Chaque point d'accès y garde sa rafale après la limite d'un autre.
Une adresse privée n'est jamais limitée, même au-delà de 30 requêtes et avec un en-tête forgé qui désigne une adresse déjà limitée.
Il suppose Linux (l'hôte joint les conteneurs par leur adresse) et tire ses images en trois essais ; Postgres y est figé (`postgres:17.12-alpine3.24`).
La passerelle est un substitut, sauf avec `SUPABASE_DOCKER_DIR=/opt/oikos/supabase/docker` : l'Envoy de la version épinglée, avec ses fichiers ; `GOTRUE_IMAGE` choisit la version de GoTrue.

## Réglages de la base

- **Pas de compilation à la volée pour les clients** (ticket 155, migration 40) : `alter role authenticated set jit = off` et de même pour `anon`. Les règles par ligne du grand livre donnent à la lecture des flux de trésorerie un coût estimé qui déclencherait la compilation, pour un surcoût de plusieurs fois la lecture (mesure : `BENCH_DATABASE_URL=… pnpm --filter @oikos/db bench:cash-flows`, dans une base neuve dédiée, migrations et seed appliqués ; jamais la base de développement partagée). Le rôle de service (API, moteur) garde le réglage de la base. L'image Postgres de Supabase n'embarque pas toujours la compilation à la volée (`select pg_jit_available()`) : le réglage est alors sans effet, et reste le bon si l'on change d'image ou d'hébergeur.
- **PostgREST ne lit pas ces réglages à chaque requête** : il lit les réglages des rôles à son démarrage, puis à chaque rechargement de son cache de schéma ou de sa configuration selon sa version, et les applique aux requêtes. Le déclencheur d'événements de Supabase qui provoque ce rechargement ne réagit pas à `alter role`, et `deploy.sh` ne redémarre pas le conteneur `rest` : la migration 40 se termine donc par `notify pgrst, 'reload schema'` et `notify pgrst, 'reload config'`. Toute migration future qui change un réglage de rôle doit faire de même.
- **Vérification, par PostgREST lui-même** (le catalogue, `select rolname, rolconfig from pg_roles where rolname in ('anon', 'authenticated')`, ne dit que ce que PostgREST appliquera après rechargement) : la fonction `public.client_jit()`, exécutable par `anon` et `authenticated` seulement (ni `service_role` ni `oikos_service`), rend le réglage de la requête en cours. Après chaque déploiement qui touche aux réglages des rôles :

  ```sh
  curl -s "$SUPABASE_URL/rest/v1/rpc/client_jit" -H "apikey: $ANON_KEY" -H 'Content-Type: application/json' -d '{}'
  # attendu : "off" (même vérification avec le jeton d'un joueur dans Authorization: Bearer)
  ```

  Si la réponse est `"on"`, sur le serveur, avec les fichiers compose de `deploy.sh` (ou redémarrer le conteneur `rest`), puis vérifier à nouveau :

  ```sh
  docker compose -f /opt/oikos/supabase/docker/docker-compose.yml -f /opt/oikos/oikos/infra/docker-compose.oikos.yml \
    exec db psql -U postgres -c "notify pgrst, 'reload schema'" -c "notify pgrst, 'reload config'"
  ```

## État et limites

- La surcouche est validée par `docker compose config` contre le compose officiel de Supabase, mais n'a pas encore tourné sur un serveur réel : la première installation en préproduction fait foi et corrigera ce document.
- L'intégration fine de pgBackRest dans le conteneur Postgres de Supabase reste à faire lors de l'installation.
- Olympe est servi comme site statique, son API relayée sous son domaine ; la restriction d'accès par VPN ou liste d'adresses (spécification 15.4) est à poser avant d'y brancher la moindre donnée (ticket 10).
- Supervision (Prometheus, Grafana, Loki, Uptime Kuma, GlitchTip) : ticket ultérieur.
