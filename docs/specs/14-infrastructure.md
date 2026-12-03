# 14. Infrastructure

Oui, Supabase auto-hébergé sur un VPS OVH convient, à condition de prendre au moins 8 Go de mémoire et d'accepter d'en assurer soi-même l'exploitation. La documentation de Supabase donne 4 Go et 2 cœurs comme minimum et recommande 8 Go et 4 cœurs ou plus ([source](https://supabase.com/docs/guides/self-hosting/docker)) ; le jeu ajoute l'API, le moteur et la supervision par-dessus.

## 14.1 Dimensionnement

| Environnement | Machine | Usage |
| --- | --- | --- |
| Développement et alpha | VPS OVH de 12 Go environ | Supabase allégé, API, moteur, jusqu'à quelques centaines de joueurs |
| Production (bêta et lancement) | VPS OVH 8 vCores, 24 Go, 200 Go NVMe | Cible de 5 000 joueurs actifs par jour |
| Préproduction | Petit VPS séparé, ou le VPS d'alpha recyclé | Tests de migration et de charge |

OVH affiche la configuration 8 vCores, 24 Go et 200 Go NVMe à partir de 19,96 € HT par mois, avec sauvegarde quotidienne incluse et montée en gamme en un clic ([source](https://www.ovhcloud.com/fr/vps/)). Les tarifs VPS ont augmenté en 2026 et le prix plancher dépend de la durée d'engagement : à vérifier dans le panier au moment de commander.

Banc de charge (#1481) : le dimensionnement pour 5 000 joueurs actifs par jour est vérifié par un banc, lancé à la main (`pnpm test:load`, workflow `load`), jamais par `ci`.
Des joueurs simulés, tous en même temps, enchaînent les commandes de l'agora, de la maison et de la cité contre Supabase local, avec une pause entre deux commandes.
Le banc échoue si le p95 ou le p99 des commandes dépasse son seuil, si une commande échoue pour une raison technique (un refus métier n'en est pas une), ou si le grand livre n'est pas équilibré après la charge.
Après la charge, comptes, stocks et écritures doivent encore être le cumul exact des journaux en partie double : c'est ainsi que le banc vérifie qu'aucune écriture n'a eu lieu hors des journaux.
Les seuils sont écrits à la main dans `apps/api/src/load/thresholds.ts` ; ce ne sont pas des constantes d'équilibrage du jeu.
Le rapport JSON est publié comme artefact du workflow, et son résumé le compare au passage précédent.
La charge sur le serveur réel est l'objet de #1497.

## 14.2 Composition du serveur

Tout tourne en conteneurs Docker Compose derrière un proxy Caddy qui gère le HTTPS.

| Service | Rôle | Mémoire indicative |
| --- | --- | --- |
| Postgres (Supabase) | Base unique | 8 à 10 Go |
| Kong, Auth, PostgREST, Realtime, Storage, Studio, pooler | Services Supabase conservés | 2 à 3 Go |
| API de jeu (2 instances) | Commandes | 1 Go |
| Moteur | Ticks, tâches, IA | 1 Go |
| Caddy | HTTPS, fichiers statiques du client et du back-office | 0,2 Go |
| Prometheus, Grafana, Loki | Métriques et journaux | 1,5 Go |
| Uptime Kuma, GlitchTip | Disponibilité, erreurs applicatives | 1 Go |

La base du jeu est unique ; seul le simulateur d'Olympe joue, en local, sur une seconde base distincte (`SIMULATOR_DATABASE_URL`, ADR 0016), que le serveur n'a pas encore.

Les services Supabase inutiles au jeu (analytique Logflare, transformation d'images, fonctions Edge) sont désactivés pour économiser la mémoire. La logique métier vit dans l'API de jeu, pas dans des fonctions Edge.

## 14.3 Ce que l'auto-hébergement vous laisse à charge

- **Sauvegardes** : la sauvegarde OVH du disque ne suffit pas. Archivage continu des journaux Postgres avec pgBackRest vers un stockage objet OVH, pour restaurer à la minute près, et test de restauration mensuel automatisé.
- **Mises à jour** : versions Supabase épinglées, montées de version d'abord en préproduction.
- **Redémarrage de la base** : une session fermée par Postgres pendant une commande ou un tick (mise à jour, bascule, `pg_terminate_backend`) ne fait échouer que ce travail.
  L'API répond `INTERNAL` et écrit sa trace d'audit par une autre connexion ;
  la clé d'idempotence reste réutilisable. Le moteur rejoue le tick ou la clôture au passage suivant, une seule fois.
  Ni l'API ni le moteur ne s'arrêtent : chaque connexion du pool a un écouteur d'erreur.
  Dans l'API, une annulation impossible sur une connexion morte est ignorée (la base a déjà tout annulé) ;
  dans le moteur, elle fait échouer le passage, qui sera rejoué.
- **Sécurité** : pare-feu limité aux ports 80, 443 et SSH par clé, Studio et Grafana accessibles uniquement par VPN (WireGuard ou Tailscale), secrets hors dépôt, rotation des clés, fail2ban.
- **Limites de débit de Supabase Auth** : GoTrue ne limite par adresse les demandes de lien, inscriptions, ouvertures de lien et jetons que s'il lit l'adresse du client dans un en-tête (#1135).
  Caddy la pose dans `X-Oikos-Client-Ip`, en écrasant toute valeur venue du client, et la surcouche du compose fait lire cet en-tête à GoTrue ; au-delà de la limite, réponse 429.
  Chaque point d'accès a son propre compteur.
  Une adresse privée (passerelle Docker, relais non déclaré) serait commune à des joueurs sans lien entre eux : Caddy n'en transmet aucune, et ces requêtes ne sont pas limitées plutôt que toutes refusées ensemble (#1506).
  Valeurs, mise en service, retour arrière et adresse réelle derrière Cloudflare ou en IPv6 : `infra/README.md`.
- **En-têtes de sécurité** : Caddy sert le client joueur et Olympe avec une politique de contenu stricte (fichiers du domaine, API de jeu sous ce même domaine, Supabase sous `supabase.<domaine>` ;
  aucun script ni style en ligne hors empreinte déclarée, aucune inclusion dans une autre page), sans détection du type de contenu, en HTTPS seul.
  Olympe ne transmet aucune adresse aux autres sites. Ces en-têtes accompagnent toute réponse, erreurs produites par Caddy comprises (fichier absent, API injoignable) ;
  l'en-tête `Server` n'est pas retiré. Le contrôle des clients statiques de `ci` compare la politique servie à l'attendu, vérifie ces en-têtes sur les réponses 200, 404 et 502, et que les pages servies les respectent.
- **Protection** : Cloudflare en façade (offre gratuite) pour le cache, le pare-feu applicatif et les attaques par saturation.
- **E-mails** : envoi transactionnel par un service spécialisé (Brevo ou équivalent), pas depuis le VPS.
  Les courriels de connexion existent en français et en anglais (#757).
  Supabase Auth ne choisit pas un gabarit par langue : un seul gabarit par type de courriel (`magic_link`, `confirmation`) porte les deux textes et choisit d'après `locale` dans les métadonnées de l'utilisateur.
  Le client y recopie la langue du compte à chaque ouverture de session et à chaque changement, et la joint à la demande de lien pour un compte qui n'existe pas encore (celle de l'écran de connexion).
  Sans `locale`, le courriel est en français ; son objet, fixe, est bilingue.
  Les gabarits sont dans `packages/db/supabase/templates/`, déclarés dans `packages/db/supabase/config.toml` (Supabase local et `ci`) ; la production auto-hébergée reprend les mêmes fichiers, avec le serveur de courriel (#33).

Pour le prototype, un projet Supabase Cloud gratuit reste une option pour avancer avant d'installer le serveur : le schéma et les migrations sont identiques.

## 14.4 Déploiement

GitHub Actions construit les images, les publie sur le registre GitHub et déploie par SSH : préproduction à chaque fusion, production sur étiquette de version, après validation humaine.
Les migrations sont appliquées avant le basculement des conteneurs et doivent rester compatibles avec la version précédente du code.
Seules les migrations absentes de `supabase_migrations.schema_migrations` (la table de la CLI Supabase) sont appliquées, chacune en une transaction avec son enregistrement ;
une migration en échec arrête le déploiement sans être enregistrée.
Une migration peut commencer par un contrôle préalable qui l'arrête, sans rien réécrire, quand une donnée écrite par le code précédent la rendrait dangereuse : le déploiement échoue, et un humain décide avant de le relancer (migration 0602, spécification 12).
Un index sur une table existante se construit dans la transaction de sa migration, sans `concurrently` (ADR 0017).
Chaque migration s'applique sous un `lock_timeout` (5 s par défaut) et est retentée quelques fois (5 essais, 10 s d'écart) si un verrou la bloque ;
si le verrou reste tenu, le déploiement échoue sans rien appliquer de cette migration, et le jeu n'est pas figé par une attente en file (ADR 0017, variables `OIKOS_MIGRATION_LOCK_*` de `.env.example`).
Realtime crée son schéma avant la première migration qui y pose des règles (ADR 0008) : la CLI le fait en local et en `ci`, et en production le service `realtime` doit être en bonne santé avant l'application des migrations.
Une base déployée avant cette table est reconnue à ce qu'aucune migration n'y est enregistrée alors que le schéma `game` existe : les migrations de la version précédente y sont enregistrées sans être rejouées (`infra/README.md`).
La suite entière reste rejouable, vérifiée en `ci`.

## 14.5 Trajectoire de montée en charge

1. Monter le VPS en gamme.
2. Sortir Postgres sur une machine dédiée.
3. Ajouter une réplique en lecture pour les vues du client et le back-office.
4. Ouvrir un nouvel Âge (un monde = une base) plutôt que de grossir indéfiniment un monde.

## 14.6 Budget mensuel indicatif

| Poste | Estimation |
| --- | --- |
| VPS de production | 20 à 30 € HT |
| VPS de préproduction | 5 à 12 € HT |
| Stockage objet des sauvegardes | 2 à 5 € |
| Nom de domaine, e-mails transactionnels | 5 à 15 € |
| API de modèles d'IA | Variable, plafonnée dans le back-office |

Ces montants sont des ordres de grandeur à confirmer sur les grilles en vigueur.
