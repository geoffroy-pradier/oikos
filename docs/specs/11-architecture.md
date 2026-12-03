# 11. Architecture technique

Tout le projet est en TypeScript, dans un seul dépôt, au-dessus de Supabase auto-hébergé : le client lit par Supabase, écrit par une API de jeu, et un moteur séparé fait tourner la simulation. Un seul langage du navigateur à la base de données simplifie le travail des agents et permet de partager les formules entre client, serveur et simulateur.

> Schéma « architecture · 2 clients, 3 services, 1 base » : voir le document source (non exporté en Markdown).

Les lectures et le temps réel passent par Supabase, toute action de jeu par l'API ; seul le moteur parle au fournisseur d'IA.

## 11.1 Principe : lectures par Supabase, écritures par l'API de jeu

- **Lectures** : le client interroge des vues exposées par l'API automatique de Supabase, protégées par les règles de sécurité par ligne. Les mises à jour en direct passent par Supabase Realtime.
- **Temps réel** (ADR 0008, #274) : seule la base diffuse, en canaux privés de Realtime, et seulement des identifiants ; le client relit ensuite par les vues.
  Un abonnement est autorisé par une règle par ligne sur `realtime.messages`, et aucun client ne peut y écrire, donc diffuser.
  Quand Realtime ne répond pas, l'écran relit à intervalle régulier et le dit.
- **Notifications push** (#758) : push web standard, sans service tiers autre que le service push du navigateur.
  Le client abonne l'appareil par une commande de l'API, comme toute écriture ; le moteur seul envoie (#759), hors de toute transaction de jeu, signé par la clé privée VAPID, vers les seuls services push admis (`@oikos/config/push`), relus avant chaque envoi.
  Les clés VAPID sont des variables d'environnement documentées dans `.env.example` : la publique (`VITE_VAPID_PUBLIC_KEY`) est servie au client dans sa configuration, la privée (`VAPID_PRIVATE_KEY`) n'est lue que par le moteur.
  En local et en test, une paire neuve est générée par `pnpm --silent vapid:keys` ; la paire de production attend le serveur et un humain (#769).
- **Écritures** : aucune table de jeu n'est modifiable depuis le client. Toute action passe par une commande de l'API de jeu, qui vérifie le jeton Supabase, valide, applique les règles dans une transaction et écrit.
- **Paiement** (ADR 0015, #751) : `shop.checkout` ouvre une commande et rend l'adresse de la page de paiement du fournisseur ; le fournisseur répond par un avis signé, reçu par une route de l'API hors des commandes (`POST /api/payments/:provider/notices`), sans jeton de joueur.
  La route vérifie la signature, puis règle la commande et accorde ses droits dans une seule transaction, une fois par avis et par commande ; un avis mal signé est refusé et compté pour la Vigie.
- **Simulation** : un service moteur exécute les ticks, la clôture quotidienne, les événements et les appels IA, via une file de tâches stockée dans Postgres.
- **Configuration versionnée** : les versions sont immuables et leurs activations, programmées, sont tenues en ajout seul (`config.activations`).
  Un tick ou une clôture lit la version en vigueur à son instant avant d'ouvrir sa transaction, sans verrou sur les activations, et l'enregistre : c'est elle qui fait foi pour le rejouer.
  Garanties de la base sur les activations et limite assumée : 13 (ticket 208).
- **Règle calculée depuis l'état du jeu** : quand le service et les joueurs lisent la même valeur dérivée de la base et de la configuration, son calcul est une fonction SQL plutôt que `packages/sim`, ainsi le taux d'une cité (`game.city_rates`, ticket 262).
  Raison : la vue des joueurs ne peut appeler que du SQL, et une seule définition évite que l'écran annonce une valeur que l'API ne prélève pas ; `packages/sim` garde les calculs purs qui ne lisent pas la base (la taxe d'un échange à un taux donné).

## 11.2 Choix techniques

| Couche | Choix | Raison |
| --- | --- | --- |
| Dépôt | Monorepo pnpm et Turborepo | Types et schémas partagés, une seule intégration continue |
| Client joueur | React, Vite, TypeScript, TanStack Router et Query, Tailwind CSS, composants shadcn/ui | Application statique légère à servir, écosystème très bien maîtrisé par les agents de code |
| Hors ligne et installation | PWA avec service worker (Workbox), push web | Une seule base de code web et mobile |
| Carte | PixiJS sur canvas, données vectorielles | Fluide sur mobile avec des centaines de parcelles |
| Graphiques | Lightweight Charts pour les prix, Recharts pour les comptes | Chandeliers et séries temporelles natifs |
| Magasins d'applications | Capacitor, en phase 4 | Emballe la même application web |
| Site vitrine | Astro, statique | Référencement, coût nul |
| API de jeu | Node.js 24, Hono, Zod, Kysely | Commandes typées, transactions SQL explicites |
| Moteur | Node.js 24, pg-boss pour les tâches et pour l'horloge (une tâche planifiée chaque minute joue les ticks échus) | Pas de Redis à exploiter au départ |
| Cœur de simulation | Paquet TypeScript pur, sans entrée-sortie | Testé, rejouable, partagé avec le simulateur d'équilibrage |
| Données | PostgreSQL de Supabase, extensions pgvector, pg\_cron, pg\_partman | Une seule base, sauvegarde simple |
| Authentification | Supabase Auth : e-mail, lien magique, Google, Apple, Discord | Standard, double authentification pour le back-office |
| Temps réel | Supabase Realtime en mode diffusion par canal | Discussion, tickers de marché, notifications |
| Fichiers | Supabase Storage | Blasons, illustrations |
| IA | Passerelle interne vers une API de modèles, pgvector pour la mémoire | Fournisseur interchangeable |
| Paiement | Stripe Checkout et webhooks, derrière l'interface de `packages/payments` ; fournisseur factice tant qu'aucun compte n'est ouvert (ADR 0015) | TVA et factures gérées |
| Back-office | Application React séparée, mêmes composants | Isolement de sécurité |
| Tests | Vitest, fast-check, pgTAP, Playwright, k6 | Unitaires, propriétés, sécurité par ligne, bout en bout, charge |

## 11.3 Structure du dépôt

```text
oikos/
  apps/
    web/          client joueur (PWA)
    admin/        back-office Olympe
    api/          API de jeu (commandes)
    engine/       moteur : ticks, taches, IA
    site/         site vitrine
  packages/
    sim/          coeur de simulation pur
    contracts/    schemas Zod des commandes et evenements
    operations/   coeur des commandes partage par l'API et le moteur (ADR 0009)
    config/       schemas et valeurs d'equilibrage
    ui/           systeme de design
    db/           migrations SQL, types generes, tests pgTAP
    ai/           passerelle IA, prompts versionnes
    payments/     interface du fournisseur de paiement, fournisseur factice
  infra/          docker compose, Caddy, sauvegardes
  docs/           specifications par systeme, decisions d'architecture
```

## 11.4 Contrat d'une commande

Chaque action de jeu est une commande nommée (`market.placeOrder`, `site.startRecipe`, `city.castVote`), décrite par un schéma d'entrée, un schéma de sortie et une liste d'erreurs métier.
Une commande porte une clé d'idempotence, s'exécute dans une seule transaction et produit des événements de domaine (`OrderMatched`, `ShipArrived`) qui alimentent le temps réel, la télémétrie et la chronique.
Le tick en produit aussi, sans commande, dans sa propre transaction : un `TradeExecuted` par achat des PNJ, par exemple.
Le lancement compte environ 90 commandes.
Une commande de jeu agit pour la maison du compte authentifié, sans désigner de monde ni de maison : un compte a au plus une maison dans tout le jeu, tous mondes confondus (décision de #604).
La base le garantit par un déclencheur (`houses_one_per_account`), qui sérialise les fondations d'un même compte et refuse sous le nom `houses_one_per_user` ; `house.create` refuse donc en `HOUSE_ALREADY_EXISTS` un compte qui a déjà sa maison, dans ce monde ou dans un autre.
Le déclencheur ne revérifie pas les maisons déjà là : un compte qui en a hérité plusieurs d'avant cette règle les garde, et agit par la plus ancienne (date de création, puis identifiant).
Le client web ouvre sur cette même maison : il lit les maisons du compte dans cet ordre et n'en garde que la première, et ne tombe plus en erreur de chargement sur un compte à deux maisons (#1102).
Il ne lit une fondation concurrente validée qu'au niveau READ COMMITTED des commandes : sous REPEATABLE READ ou SERIALIZABLE, il refuse toute maison nouvelle ou changeant de compte en échec de sérialisation (`40001`).
Toute lecture de *la* maison du compte passe par `accountHouseId` (`@oikos/operations`), jamais par `user_id` seul.
Seuls lisent toutes les maisons d'un compte des tests d'existence (`house.create`, `accountHasHouse`), l'exclusion d'un compte, qui annule les ordres de chacune, `market.cancelOrder` et la récusation d'un modérateur.
Décision (#1095) : `market.cancelOrder` cherche l'ordre parmi toutes les maisons du compte, pour qu'un compte hérité retire aussi le reste d'un ordre de ses autres maisons et en libère le séquestre ou le stock réservé ; il rend le séquestre à la trésorerie de la maison de l'ordre.
Raison : le jeu vise un seul monde, un Âge sur un serveur, avant tout découpage (01), et une saison ne recommence pas le monde (03) ; c'est l'option la plus simple qui ne laisse aucune commande choisir une maison au hasard.
Le jour où un second Âge accueillera des comptes déjà joueurs, chaque commande devra désigner sa maison, et une migration nouvelle retirera ce déclencheur.
Une commande, comme une lecture d'Olympe, exige un jeton de Supabase Auth valide dont le compte existe encore : un jeton signé reste valide jusqu'à son expiration, même si son compte a été effacé depuis (remise à zéro de la base, suppression, effacement en douceur).
Un compte absent est refusé en `UNAUTHENTICATED`, comme un jeton invalide, avant la limite de débit et le journal des commandes : rien n'est écrit, la clé d'idempotence n'est pas consommée (#565).
Le rôle de service n'a aucun droit sur le schéma `auth` : il ne lit que la réponse de `game.auth_user_exists`, un booléen, et aucun joueur n'exécute cette fonction.

## 11.5 Supabase local en CI

En local, Supabase écoute sur les ports 54321 à 54329 de `packages/db/supabase/config.toml`.
Ces ports sont dans la plage éphémère de Linux (32768 à 60999) : sur un runner de GitHub Actions, une connexion sortante de l'agent peut en prendre un avant le job, et `supabase start` échoue alors (« address already in use »).
En `ci` et en `balance-nightly`, `infra/ci-supabase-start.sh` décale donc ces ports de 40000 (14320 à 14329, hors de cette plage).
Il le fait en réécrivant `config.toml` dans la copie de travail du job : le fichier reste la seule source des ports, et la configuration des développeurs ne change pas.
Il écrit `SUPABASE_DB_PORT` et `DATABASE_URL` dans l'environnement du job ; les tests de bout en bout lisent les adresses dans `supabase status`.
Si un de ces ports est tout de même occupé, le script nomme le processus et le port, et échoue tout de suite.
Supabase Auth local n'applique pas ses limites de débit par adresse IP : GoTrue ne les compte que s'il lit l'adresse du client dans un en-tête, que la CLI ne fixe pas, et il n'applique pas sa limite d'e-mails quand la confirmation des adresses est désactivée pour toute l'instance (`enable_confirmations = false`), comme ici (#953).
Les tests de bout en bout ne s'y heurtent donc pas, et `config.toml` ne porte pas de section `[auth.rate_limit]`, qui n'aurait d'effet ni en local ni en production.
La production auto-hébergée, elle, les applique : Caddy transmet l'adresse du client à GoTrue (14.3, #1135).
Une connexion de test en échec dit sa cause : le message affiché et la réponse de Supabase Auth, à la demande du lien comme à son ouverture (`signIn`, `apps/web/e2e/helpers.ts`).
Un job de bout en bout en échec affiche aussi les réponses en erreur et les avertissements du conteneur de Supabase Auth.
Les essais d'intégration partagent une base : l'essai d'une boucle « tous les mondes » du moteur la restreint à ses mondes (`onlyWorlds`, `@oikos/engine/worlds.integration-fixtures`) ; ceux de `runAllStewards` y ajoutent un monde leurre hors de la restriction, avec un tick, qui prouve qu'elle tient sans dépendre du reste de la base (#1520).
Un monde en échec y est simulé par `failingWorld`, qui refuse toute requête portant son identifiant : une panne du fournisseur d'IA ne ferait pas échouer le monde, la passerelle la change en repli.
Ces aides ne s'importent que dans les essais et leurs jeux d'essai (règle ESLint `no-restricted-imports`).
