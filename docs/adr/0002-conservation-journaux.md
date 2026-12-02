# ADR 0002 — Conservation des journaux et des clés d'idempotence

Date : 2026-11-14 · Statut : acceptée

## Contexte

Le jeu tient plusieurs journaux : commandes (`game.command_log`), événements de domaine, grand livre,
journal des stocks, ticks, lectures du back-office, refus avant exécution. La plupart sont en ajout
seul : la base y interdit toute modification et toute suppression de ligne, y compris au propriétaire
des tables, et c'est ce qui en fait des preuves. Deux exceptions : les exécutions de tick
(`telemetry.tick_runs`) ne sont protégées par aucun déclencheur, et les refus avant exécution
(`telemetry.api_refusals`) sont des compteurs, qui se mettent à jour mais ne peuvent que croître.
Rien ne fixait combien de temps on garde ces journaux, ni comment on s'en sépare. Or le journal des
commandes porte des identifiants de comptes et sert de mémoire d'idempotence : il ne peut ni grossir sans
fin, ni être purgé au hasard.

## Décision

| Journal | Conservation | Raison |
| --- | --- | --- |
| Grand livre, journal des stocks, échanges | Durée de vie du monde | Ce sont les comptes du jeu : un solde se recalcule depuis ses lignes |
| Journal des commandes | 90 jours | Audit et litiges ; au-delà, seuls les agrégats de la Vigie comptent |
| Événements de domaine | 90 jours | Liés aux commandes ; la chronique en garde ce qui doit durer |
| Clés d'idempotence | Celle de leur ligne de commande : 90 jours | Une clé rejouée après ce délai est traitée comme neuve |
| Exécutions de tick | 90 jours | Diagnostic |
| Lectures du back-office | 1 an | Trace d'accès aux outils d'administration |
| Refus avant exécution | 1 an | Compteurs horaires, sans identité |
| Fenêtres de limite de débit | 1 heure | Données éphémères, sans valeur d'audit ; purge par l'API |
| Appels de la passerelle IA (`telemetry.ai_calls`) | Rétention de la télémétrie, au moins 32 jours | Le plafond mensuel s'y lit ; sans texte de joueur (ADR 0005) ; purge par la fonction du propriétaire, comme les passages de tick et de clôture (migrations 41 et 50) |
| Messages de la discussion (`game.messages`, 6.6) | `chat.retentionDays` de la configuration : 30 jours au départ, jamais moins d'un jour | Conservation limitée des messages (18) ; purge par la fonction du propriétaire `game.purge_messages`, tâche du moteur distincte de celle de la télémétrie (migration 92) |
| Texte des consignes d'intendant (`game.steward_instructions.text`, 4.4) | `chat.retentionDays`, comme les messages, jamais moins d'un jour | Texte libre d'un joueur ; effacé par la fonction du propriétaire `game.purge_steward_instructions`, la consigne et sa proposition restant (migration 350) |
| Texte des messages aux marchands (`game.merchant_dialogues.text`, 8.1, #746) | Effacé par la réponse du moteur, dans la même écriture, sans attendre la conservation | Texte libre d'un joueur ; il ne vit que le temps d'attendre le moteur, le dialogue et sa réponse restant (migration 1210) |
| Opérations des intendants (`game.steward_operations`, 4.4) | `stewards.operationsRetentionDays` de la configuration : 30 jours au départ, jamais moins d'un jour | Un refus durable en inscrit une par tick ; purge par la fonction du propriétaire `game.purge_steward_operations`, qui garde la dernière de chaque intendant et celles du dernier tick de son monde (migration 440) |

- **Idempotence.** Un client ne renvoie une clé que tant qu'il attend une réponse (quelques minutes au
  plus) ; 90 jours couvrent très largement ce besoin. Aujourd'hui la clé vit dans sa ligne du journal
  des commandes, et la base garantit son unicité par compte (`unique (user_id, idempotency_key)`).
  **Cette garantie ne survit pas au partitionnement** : Postgres refuse une contrainte d'unicité qui ne
  contient pas la clé de partition, et l'élargir à la date laisserait la même clé entrer dans deux
  partitions. Au partitionnement du journal, les clés passeront donc dans une table dédiée, non
  partitionnée (compte, clé, commande, date), qui porte seule la contrainte d'unicité ; le registre y
  inscrit la clé dans la transaction de la commande. Cette table est purgée à 90 jours par la même
  tâche que les partitions. Le verrou consultatif du registre ne suffit pas seul : il ordonne deux
  requêtes simultanées, il ne remplace pas la contrainte.
- **Purge par partitions, jamais par suppression de lignes.** Les journaux à durée limitée seront
  partitionnés par mois (spécification 12) ; purger, c'est détacher puis supprimer une partition entière
  échue, par une migration ou une tâche du moteur exécutée au nom du propriétaire. Les déclencheurs qui
  interdisent `delete` et `truncate` restent en place : aucune ligne isolée ne peut disparaître.
- **D'ici le partitionnement, rien n'est purgé, sauf la télémétrie, les messages et les opérations d'intendant** (passages de tick et de clôture depuis la migration 41, appels de la passerelle IA depuis la migration 50, messages de la discussion depuis la migration 92), supprimés par les fonctions du propriétaire à la durée de la configuration.
  Le texte des consignes d'intendant est effacé de même depuis la migration 350 : la ligne reste, sans son texte.
  Les opérations des intendants se suppriment ligne à ligne de même depuis la migration 440, sauf la dernière de chaque intendant (position de la file de ses règles) et celles du dernier tick de son monde (clés d'idempotence que le moteur relit).
  Leur garde n'admet que la suppression d'une opération de plus d'un jour, sous le réglage local de la purge, que seul le propriétaire, qui a le droit de supprimer, pourrait poser hors d'elle.
  Si plusieurs moteurs tournaient en même temps, l'un pourrait voir purgée une opération d'un tick qu'il mène encore ; la contrainte unique du journal des commandes l'arrête alors, sans double effet, tant que ce journal n'est pas purgé.
  Un refus durable d'intendant n'écrit plus une ligne par tick au journal des commandes et aux événements depuis #621, dès qu'une version de configuration règle son repos : une règle refusée se repose `stewards.refusalRestTicks` ticks sans être tentée (spécification 04, 4.4).
  Décision (#621) : ce repos plutôt que le partitionnement, qui emporte la clé primaire du journal, la table dédiée des clés et le registre de l'API ; il divise le volume des refus durables sans supprimer aucune ligne de journal.
  Chaque opération inscrite garde sa ligne du journal des commandes et sa clé : la contrainte unique protège ses rangs comme avant, même une fois l'opération purgée.
  Ne pas écrire au journal un refus identique au précédent aurait laissé sans clé une opération que la purge peut supprimer, et que la contrainte n'aurait plus protégée.
  La base ne garde pas ce repos : une garde qui refuserait l'inscription d'un refus changerait ce refus en panne, dont la trace sans clé s'écrit à chaque passage du moteur.
  Le partitionnement reste à livrer avant l'alpha fermée : le repos borne la pente de ces journaux, pas leur taille.
  Une panne durable d'intendant n'inscrit plus qu'une trace sans clé par intendant et par durée de tick (`clock.tickMinutes`) depuis #1095, au lieu d'une à chaque passage du moteur, soit chaque minute ; le journal du moteur garde chaque panne.
  Décision (#1095) : ni repos ni plafond qui ferait passer la file d'une panne à la règle suivante.
  Une panne est une erreur inattendue (bogue, base indisponible), sans effet ni clé : la sauter demanderait d'inscrire l'opération, donc de prendre sa clé, pour une opération que rien n'a refusée, et cacherait le bogue.
  L'intendant reste donc sur ce rang tant que dure la panne, que la Vigie compte (`stewardOperations24h`, 15.4) à raison d'une trace par tick.
  Les messages se suppriment ligne à ligne, par date, et non par partition : leur conservation se compte en jours et change avec la configuration, ce qu'un découpage par mois ne suit pas.
  La garde des messages refuse toute autre suppression, même au propriétaire, comme celle des passages de clôture.
  Pour le reste, les volumes du prototype ne le justifient pas, et une purge improvisée affaiblirait les garanties d'immuabilité.
  Le partitionnement et la tâche de purge sont à livrer avant l'ouverture à des joueurs réels (alpha fermée).
- **Données personnelles.** Les journaux ne contiennent que des identifiants de comptes, jamais d'adresse
  ni de contenu saisi hors des entrées de commande. Ces durées sont à porter au registre des traitements
  (spécification 18) ; l'effacement d'un compte se traite par dissociation de l'identifiant dans le
  service d'authentification, pas par réécriture des journaux.
  Le texte d'un message n'entre pas au journal des commandes : `chat.post` n'y laisse de son entrée que la taille et l'empreinte (`redactInput`, comme une commande d'administration refusée).
  Il ne vit que dans `game.messages`, à la conservation de la discussion, et ni la réponse ni l'événement `MessagePosted` ne le portent.
  Une empreinte de texte très court se devine par essais : seule l'administration lit ce journal.
  Il en va de même d'une consigne d'intendant (`steward.submitInstruction`, #280) : son texte ne vit que dans `game.steward_instructions`, jusqu'à son effacement à la conservation de la discussion.
  Il en va de même d'un message à un marchand (`merchant.submitDialogue`, #746) : le journal des commandes ne garde de `{offerId, text}` que la taille et l'empreinte, et son texte ne vit que dans `game.merchant_dialogues`, jusqu'à la réponse du moteur qui l'efface.
  Il est envoyé au fournisseur de la passerelle IA comme donnée, jamais écrit au journal de ses appels.
  Le mois et l'année de naissance (#750) se devineraient par leur empreinte en quelques milliers d'essais : une commande nomme ses données personnelles (`personalFields`), que le registre retire de l'entrée avant le journal, de sa forme en clair comme de son empreinte ; le rejeu d'une clé compare l'entrée sans elles.
  Un nom de banque ou de ligue refusé par le filtre de vocabulaire (`MESSAGE_REJECTED`) n'entre pas non plus au journal des commandes (#1419).
  L'option `redactOnRefusal` du registre en retire le seul champ du nom (`bank.found`, décret `league_found`), et seulement pour ce refus ; `redactInput` effacerait toute l'entrée.
  Le reste de l'entrée (capital, droit) reste au journal, et après un succès l'entrée est complète, le nom étant dans la table du jeu.
  Le rejeu d'une clé refusée compare l'entrée sans le nom.

## Historique de modération (#1421)

Décision (#1421) : `admin.sanctions` et `game.reports` sont en ajout seul, comme les autres journaux de preuve de cet ADR.
Le service n'y supprime ni ne vide aucune ligne, et aucune garde de suppression n'y est ajoutée (#1102) : seul le propriétaire de la base peut en retirer une, et ce geste demande un humain.
Décision (ambiguïté du ticket) : la durée est de trois ans après la fin de la sanction (levée, échue ou retirée), ou après le traitement du signalement.
Une exclusion non levée se garde tant qu'elle court, puis trois ans après sa levée.
Cette durée couvre la récidive et les recours, et reste courte devant la durée de vie du monde ; elle est une décision d'exploitation, hors de `packages/config`, et le propriétaire est invité à la confirmer.
Rien n'est purgé d'ici là : la purge sera une fonction du propriétaire, livrée avec le partitionnement avant l'alpha fermée, et son exécution en production demande un humain.
L'effacement d'un compte ne supprime aucune ligne de cet historique : il dissocie l'identifiant dans le service d'authentification (effacement en douceur, suppression de l'adresse et des données d'identité), comme pour les autres journaux.
La ligne reste alors à l'identique, et son identifiant de compte, sans personne derrière lui, devient un pseudonyme.
Cela vaut pour tous les rôles nommés : compte sanctionné, auteur, validateur, personne qui propose la levée, la lève ou tranche l'appel, et traitant d'un signalement.
Les clés `admin.sanctions.*_by`, `admin.sanctions.user_id` et `game.reports.resolved_by` vers `auth.users` restent sans action en suppression : elles refusent une suppression dure du compte, qui n'est pas le chemin d'effacement.
Aucune migration n'est donc nécessaire pour ce chemin, et aucun ticket de changement de clé n'est ouvert.
Le test pgTAP `1421_moderation_retention` fige ce comportement : suppression dure refusée par la clé de chaque colonne, effacement en douceur qui laisse les lignes inchangées.
Une suppression dure resterait de toute façon refusée pour tout joueur qui a une maison (`game.houses.user_id`), ce qui est le même choix pour la même raison.
Le texte libre d'un signalement ou d'une sanction (motif, appel) reste lié à un pseudonyme et à la même durée ; le texte du message signalé suit, lui, la conservation de la discussion (6.6).

## Conséquences

- Les durées ci-dessus sont des décisions d'exploitation, pas des paramètres d'équilibrage : elles vivent
  dans la tâche de purge, pas dans `packages/config`.
  Exceptions : la rétention de la télémétrie, la conservation des messages et celle des opérations d'intendant vivent dans `packages/config`.
  La conservation des messages est une règle connue des joueurs (#273), la Vigie suit la rétention de la télémétrie, et celle des opérations d'intendant borne ce que la fiche du site montre au joueur (4.4).
- Une clé d'idempotence rejouée plus de 90 jours après sa commande exécute la commande à nouveau. Aucun
  client ne garde une clé aussi longtemps.
- Tant que le partitionnement n'est pas fait, les tables grossissent : la Vigie doit rester lisible grâce
  aux index sur la date et sur les commandes d'administration (migration 16).
- La purge exige un rôle propriétaire : le rôle de service ne peut supprimer aucune ligne de journal.
- Le partitionnement du journal des commandes emporte une migration de l'idempotence (table dédiée) et
  de la clé primaire, qui devra inclure la date. La liste des tables à partitionner de la spécification 12
  est à aligner sur ce tableau dans le même ticket.
- `telemetry.tick_runs` devra recevoir les mêmes déclencheurs d'immuabilité que les autres journaux
  avant que sa conservation n'ait valeur de preuve.
