# ADR 0014 — Une écriture du grand livre se clôt avec sa transaction

Date : 2026-11-30 · Statut : acceptée

## Contexte

La relecture Fable des fusions `a-relire-fable` (#1093) a trouvé, dans cinq domaines, la même faille : le rôle de service pouvait ajouter des lignes à une écriture déjà validée, dans une transaction ultérieure, sans que les contrôles d'écriture entière soient rejoués (séquestre, revenu public des PNJ, prêts du temple, offrandes, dépenses du trésor, liturgies).
Rejouer un contrôle par nature d'écriture laissait toute nature future exposée par défaut.
`created_at` ne convient pas : l'appelant peut le fixer, et des jeux d'essai l'antidatent.
`xmin` ne convient pas non plus : il change dans une sous-transaction et se recycle.

## Décision

- Chaque écriture porte l'identifiant de la transaction principale qui l'a créée (`ledger_entries.created_xact`, de type `xid8`), posé par la base ; ce que l'appelant y écrit est écrasé.
- Un déclencheur ordinaire, non différable, refuse toute ligne dont l'écriture n'a pas été créée par la transaction en cours, quel que soit le rôle (#1099).
- Une écriture validée est donc close ; les natures qui doivent aussi être tenues dans la transaction qui les crée (dépenses du trésor, liturgies, prêts du temple depuis #1018, et à terme les autres) rejouent leur contrôle de forme à chaque ligne ajoutée.

## Conséquences

- Aucun chemin du moteur, de l'API ni de `packages/operations` n'ajoute une ligne à une écriture plus ancienne : un tel besoin futur passe par une écriture nouvelle.
- Les écritures d'avant la migration 400 n'ont pas d'identifiant : elles sont toutes closes.
- Une restauration logique (`pg_dump` puis rechargement) remet le compteur de transactions à zéro, et rouvrirait une ancienne écriture pour la seule transaction de même identifiant : après toute restauration logique, vider `created_xact` (procédure dans `infra/README.md`). Les sauvegardes prévues sont physiques (pgBackRest) et ne sont pas concernées.
- Chaque ligne coûte quelques lectures par clé primaire de plus, à l'insertion et à la validation.
