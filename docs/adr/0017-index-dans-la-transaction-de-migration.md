# ADR 0017 — Un index se construit dans la transaction de sa migration

Date : 2026-12-02 · Statut : acceptée

## Contexte

L'ADR 0004 applique chaque migration en une transaction, qui contient son enregistrement.
Postgres refuse `create index concurrently` dans une transaction : un index ajouté à une table existante s'y construit donc en verrouillant la table en écriture le temps de la construction.
La migration 0601 (#729) a ainsi créé l'index unique `stock_ledger_trade_once` sur `game.stock_ledger`, le journal des stocks, qui grossit à chaque échange, récolte et voyage.
La relecture du domaine D13 (#1100) demande de trancher avant que ce journal soit volumineux.

## Décision

- Une migration reste une transaction ; aucune migration ne s'applique hors transaction, et aucune n'utilise `concurrently`.
- Un index sur une table existante se construit dans sa migration, sous `create index if not exists` pour le rejeu.
- Avant d'en écrire un, l'auteur estime le nombre de lignes de la table en production ; il le note dans la demande de fusion.
  Sous un million de lignes, la construction prend quelques secondes, pendant lesquelles les écritures de la table attendent : c'est admis, comme un déploiement.
  Au-delà, la construction sort de la migration : un ticket `needs-human` ajoute à `infra/apply-migrations.sh` une étape hors transaction, enregistrée à part, avant que l'index soit écrit.
- `stock_ledger_trade_once` ne change pas : la migration 0601 l'a déjà construit là où elle est passée, et son rejeu ne le reconstruit pas.

## Conséquences

- Le déploiement garde une seule façon d'appliquer une migration, et l'historique de l'ADR 0004 reste exact.
- Une migration qui indexe une grosse table bloque ses écritures : le seuil d'un million de lignes est un repère d'exploitation, pas un paramètre de jeu, et se revoit avec les mesures de la préproduction (spécification 14).
- Une contrainte d'unicité ajoutée à une table existante suit la même règle, puisqu'elle construit un index.
- `infra/apply-migrations.sh` pose `lock_timeout` au début de la transaction de chaque migration, après le verrou consultatif.
  Une migration qui attend un verrou plus longtemps que ce délai (`OIKOS_MIGRATION_LOCK_TIMEOUT_MS`, 5 000 ms par défaut) est annulée par Postgres, au lieu de mettre en file derrière elle les écritures du jeu.
  Le script retente alors sa transaction, enregistrement compris, après `OIKOS_MIGRATION_LOCK_RETRY_DELAY_S` secondes (10 par défaut), jusqu'à `OIKOS_MIGRATION_LOCK_ATTEMPTS` essais au total (5 par défaut).
  Si le verrou reste tenu, le déploiement échoue sans que la migration ni son enregistrement soient appliqués ; un humain décide avant de le relancer.
  Une autre erreur échoue au premier essai, sans nouvel essai.
  Le test `pnpm test:db:deploy` couvre l'échec après le délai et la réussite quand le verrou se libère entre deux essais.
