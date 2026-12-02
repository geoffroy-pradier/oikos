# Tickets — phase 4, lancement 1.0

À traiter dans l'ordre, après les tickets de la phase 3 (`docs/tickets/phase-3.md`).
Contenu de la phase (`docs/specs/17-feuille-de-route.md`) : accueil des nouveaux joueurs, finitions, tests de charge, support, versions pour les magasins d'applications, communication.
S'y ajoutent ce que 18 demande avant le lancement : indicateurs mesurables, surveillance, sauvegardes, conformité et revue de sécurité.

**Critère de sortie** (proposé par délégation du propriétaire, tiré de 17, 10, 14 et 18, mesurable par le code tant que le serveur est reporté) :

1. **Accueil.**
   Un compte neuf, à 360 px, en français comme en anglais, IA coupée, est mené en quinze minutes de jeu guidé à une première vente, puis reçoit ses objectifs quotidiens pendant sept jours (test de bout en bout).
2. **Charge.**
   Un banc de charge local joue 5 000 joueurs actifs par jour (14.1) contre l'API et le moteur ; ses seuils, écrits à la main, bornent le temps des commandes, des lectures et de la clôture.
3. **Finitions.**
   Chaque écran passe un contrôle d'accessibilité automatisé sans erreur AA, au clavier et à 360 px ; le premier affichage et la taille du paquet tiennent leur budget en `ci` (10).
4. **Support et conformité.**
   Un modérateur retrouve un compte, lit son historique, exporte ou efface ses données depuis Olympe ; les indicateurs de 18 se lisent dans Olympe ; une sauvegarde se restaure en local et la reprise est mesurée.
5. **Magasins.**
   L'enveloppe de l'application se construit en `ci` et ses fiches, captures et textes sont prêts en `fr` et en `en` ; la soumission et la communication publique attendent un humain.

Les indicateurs de 18 qui demandent des joueurs réels (rétention, sessions, part des joueurs qui paient, coût IA réel, disponibilité) se mesurent pendant la bêta.
Ils ne sont pas une porte de sortie de la phase tant que le serveur est reporté (exception décidée par le propriétaire en 17).

**État de la phase 3.**
Son critère est vérifié par le code dans `docs/specs/17-feuille-de-route.md` (2 décembre 2026, #766).
Ses tickets de suivi encore ouverts sont listés dans `docs/etat.md` ; ils passent avant les tickets ci-dessous qui les touchent.
Le serveur de préproduction (#33), le fournisseur d'IA réel (#269), le fournisseur de paiement réel (#767), la relecture juridique (#768) et les clés push (#769) restent `needs-human`.

**Numérotation.**
Les numéros sont ceux des tickets GitHub, de #1473 à #1498, dépendances comprises.
Un ticket dont la demande de fusion dépasserait 400 lignes se découpe en demandes ordonnées (n/m).

**Tickets `needs-human`.**
Ce sont #1494 (comptes développeur et soumission aux magasins), #1495 (communication publique), #1496 (mise en ligne) et #1497 (bêta avec des joueurs réels).
Chacun dit ce qu'il faut de l'humain.

**Décisions prises en rédigeant ces tickets.**
Elles sont retenues par délégation du propriétaire, le 2 décembre 2026.

- **Paramètres neutres.** Comme en phase 3, tout nouveau paramètre entre neutre dans la configuration initiale.
- **Application des magasins.** Une enveloppe de l'application web installable (PWA) suffit pour la 1.0 ; l'application native distincte reste hors de la 1.0 (17).
- **Mentor sans IA.** Le mentor suit des règles et des textes écrits ; une IA ne fait que reformuler, avec ce texte pour repli (règle 6).
- **Charge locale.** Faute de serveur, la charge se mesure sur Supabase local ; ses seuils sont relatifs au matériel de `ci` et se recalent sur le serveur (14, #33).

## #1473 — Accueil guidé (1/2) : quinze minutes jusqu'à une première vente

### Contexte

Le nouveau joueur arrive sur une Maison vide ; 10 promet 15 minutes guidées qui mènent à une première vente.
Ce ticket écrit les étapes (site, récolte, ordre de vente) et leurs écrans.
Label : aucun.

### Spécification liée

`docs/specs/10-ux-ui.md (Exigences)`
`docs/specs/01-vision.md`

### Critères d'acceptation

- [ ] Étapes de l'accueil dans `packages/config`, une par geste (acquérir un site, récolter, vendre à l'agora), avec leur condition lue en base.
- [ ] Bandeau guidé sur Maison, Sites et Agora, qui ne bloque aucune commande et se masque ; textes `fr` et `en`.
- [ ] Test de bout en bout à 360 px : un compte neuf, IA coupée, vend son premier bien ; au clavier.

### Hors périmètre

Objectifs quotidiens, aide contextuelle.

### Dépendances

#766

## #1474 — Accueil guidé (2/2) : mentor et objectifs des sept premiers jours

### Contexte

10 prévoit des objectifs quotidiens du mentor pendant 7 jours.
Le mentor est un PNJ de règles : il lit l'état de la maison et propose l'objectif du jour.
Label : aucun.

### Spécification liée

`docs/specs/10-ux-ui.md (Exigences)`
`docs/specs/08-ia.md`

### Critères d'acceptation

- [ ] Table d'objectifs par jour dans la configuration ; état par compte écrit par une commande idempotente, sans récompense en monnaie ni en stock.
- [ ] Écran du mentor : objectif du jour, passés, suivants ; textes `fr` et `en`.
- [ ] Reformulation par l'IA facultative, coupée par défaut, avec le texte écrit pour repli ; test IA coupée.
- [ ] Test de bout en bout sur sept jours de jeu posés en base.

### Hors périmètre

Récompenses de jeu, parrainage.

### Dépendances

#1473

## #1475 — Aide contextuelle, états vides et glossaire en jeu

### Contexte

Les écrans de la phase 3 supposent un joueur qui connaît le vocabulaire (Timè, Hybris, liturgie).
L'aide dit chaque terme au bon endroit.
Label : aucun.

### Spécification liée

`docs/specs/10-ux-ui.md`
`docs/glossary.md`

### Critères d'acceptation

- [ ] Une aide courte par écran et par terme, tirée du glossaire, en feuille ; textes `fr` et `en`.
- [ ] Chaque liste vide dit quoi faire ensuite, avec le geste qui y mène.
- [ ] Parité des catalogues vérifiée par le test de #756 ; clavier et 360 px.

### Hors périmètre

Vidéos, tutoriels hors du jeu.

### Dépendances

#1473

## #1476 — Protection des nouveaux comptes : délais et plafonds

### Contexte

18 prévoit des délais pour les nouveaux comptes contre le multi-comptes et la domination des premiers arrivés.
Le ticket borne ce qu'un compte neuf peut transférer.
Label : `sensible`.

### Spécification liée

`docs/specs/18-indicateurs-risques-conformite.md (Risques)`
`docs/specs/04-systemes-gestion.md`

### Critères d'acceptation

- [ ] Plafond de transfert et délai avant la première vente d'un bien reçu, dans la configuration, écrits à zéro par défaut (neutre).
- [ ] Refus par code métier documenté, jamais par blocage silencieux ; écran qui dit pourquoi et jusqu'à quand.
- [ ] Tests d'intégration : aucun transfert contourne le plafond, ni par prêt, ni par don, ni par échange ; grand livre inchangé après refus.
- [ ] Paragraphe « Risques » dans la demande de fusion.

### Hors périmètre

Détection par graphe (#1477).

### Dépendances

#766

## #1477 — Détection du multi-comptes

### Contexte

18 nomme la détection par graphe et les fourchettes de prix contre le multi-comptes.
Le ticket relève des signaux et les montre à la modération ; il ne sanctionne pas seul.
Label : `sensible`.

### Spécification liée

`docs/specs/18-indicateurs-risques-conformite.md (Risques)`
`docs/specs/15-back-office-olympe.md`

### Critères d'acceptation

- [ ] Tâche du moteur qui relie les comptes par signaux écrits (appareil abonné, échanges répétés à prix hors fourchette) et écrit des alertes, jamais de sanction.
- [ ] Alertes lisibles dans Olympe par les modérateurs seuls, règles par ligne testées en pgTAP.
- [ ] Aucune donnée personnelle nouvelle : l'empreinte reste hors des réponses et des journaux (ADR 0002).
- [ ] Test sur un graphe construit à la main : vrais positifs et un cas voisin non signalé.

### Hors périmètre

Sanction automatique, blocage d'appareil.

### Dépendances

#1476

## #1478 — Finitions d'accessibilité de tous les écrans

### Contexte

10 exige contrastes AA, clavier, tailles réglables et aucune information portée par la couleur seule.
Le ticket les contrôle écran par écran.
Label : aucun.

### Spécification liée

`docs/specs/10-ux-ui.md (Exigences)`
`docs/adr/0011-refonte-graphique.md`

### Critères d'acceptation

- [ ] Contrôle automatisé (axe) de chaque écran du jeu et d'Olympe, dans les deux thèmes, à 360 et 1 440 px, sans erreur AA.
- [ ] Parcours au clavier de chaque feuille : foyer, ordre, retour du foyer à la fermeture.
- [ ] Écarts relevés corrigés ou listés dans le ticket avec leur raison.

### Hors périmètre

Lecteur d'écran sur appareils réels (humain).

### Dépendances

#766

## #1479 — Budgets de performance du client

### Contexte

10 demande un premier affichage en moins de 2,5 s en 4G et une application installable hors ligne.
Le job `ci` ne mesure aujourd'hui que la taille du paquet.
Label : aucun.

### Spécification liée

`docs/specs/10-ux-ui.md (Exigences)`
`docs/specs/16-developpement-agents.md (16.3)`

### Critères d'acceptation

- [ ] Budget de taille par route et de premier affichage (profil 4G simulé), écrit dans `packages/config/src/client.ts`, contrôlé en `ci`.
- [ ] Découpage des routes lourdes (Carte, Agora, Cité) si le budget l'exige.
- [ ] Mode hors ligne : dernières lectures consultables, écrans qui disent que l'écriture est coupée ; test de bout en bout.

### Hors périmètre

Mesures sur appareils réels.

### Dépendances

#766

## #1480 — Revue des textes et du contrôle visuel

### Contexte

Les textes de la phase 3 ont été écrits ticket par ticket, en deux langues.
Le lancement demande un ton et un vocabulaire uniformes, et des images de référence à jour.
Label : aucun.

### Spécification liée

`docs/specs/10-ux-ui.md (Contrôle visuel)`
`docs/glossary.md`

### Critères d'acceptation

- [ ] Relecture de `fr.json` et `en.json` contre le glossaire : un seul terme par notion, espaces insécables (#869).
- [ ] Contrôle visuel étendu aux écrans de la phase 3 (Cité, Finances, Hybris, Jeux, Boutique, Messages), thèmes clair et sombre, 360 et 1 440 px.
- [ ] Images de référence régénérées par la procédure de #700.

### Hors périmètre

Traduction vers une troisième langue.

### Dépendances

#1478

## #1481 — Banc de charge (1/3) : API de jeu

### Contexte

14.1 dimensionne pour 5 000 joueurs actifs par jour ; aucun test ne le vérifie.
Label : aucun.

### Spécification liée

`docs/specs/14-infrastructure.md (14.1)`
`docs/specs/11-architecture.md`

### Critères d'acceptation

- [ ] Générateur de charge dans `apps/api` : joueurs simulés qui enchaînent les commandes de l'agora, de la maison et de la cité contre Supabase local.
- [ ] Seuils écrits à la main : p95 et p99 des commandes, taux d'erreur nul hors refus métier, aucune écriture hors des journaux.
- [ ] Rapport publié par un job manuel de `ci`, comparé au précédent.

### Hors périmètre

Charge sur le serveur réel (#1497).

### Dépendances

#766

## #1482 — Banc de charge (2/3) : moteur, ticks et clôture

### Contexte

La clôture de jour de jeu doit tenir pour toutes les maisons d'un monde (5.5, 13).
Label : aucun.

### Spécification liée

`docs/specs/13-moteur-anti-triche.md`
`docs/specs/05-economie.md (5.5)`

### Critères d'acceptation

- [ ] Monde de 5 000 maisons posé en base ; durée du tick et de la clôture mesurée.
- [ ] Seuil de durée de la clôture, écrit à la main, bien en deçà de l'intervalle entre deux jours de jeu.
- [ ] Si le seuil est dépassé, le rapport nomme l'étape lente (`close-steps.ts`).

### Hors périmètre

Optimisation du SQL (ticket de suivi par étape).

### Dépendances

#1481

## #1483 — Banc de charge (3/3) : lectures, temps réel et index

### Contexte

Le client lit par des vues et Realtime (11) ; ce chemin doit tenir 5 000 joueurs.
Label : aucun.

### Spécification liée

`docs/specs/11-architecture.md`
`docs/specs/14-infrastructure.md`

### Critères d'acceptation

- [ ] Lecture simultanée des vues de chaque écran par des joueurs simulés ; seuil de durée par vue.
- [ ] Plans d'exécution des vues les plus lues relevés ; index manquants ajoutés par migration (ADR 0017).
- [ ] Nombre de canaux Realtime par client borné et vérifié.

### Hors périmètre

Réplique en lecture (14.5), qui attend le serveur.

### Dépendances

#1481

## #1484 — Limites de débit de l'API de jeu

### Contexte

Une commande répétée en boucle coûte cher et ouvre des abus (18, risque d'exploitation).
Label : `sensible`.

### Spécification liée

`docs/specs/11-architecture.md`
`docs/specs/18-indicateurs-risques-conformite.md`

### Critères d'acceptation

- [ ] Limite par compte et par commande, dans la configuration, neutre au départ puis calibrée par #1481.
- [ ] Refus `RATE_LIMITED` documenté, avec le délai d'attente ; aucune écriture au refus.
- [ ] Tests : un compte ne gêne pas un autre ; la limite se relâche avec le temps ; rejeu idempotent non compté deux fois.
- [ ] Paragraphe « Risques » dans la demande de fusion.

### Hors périmètre

Limites de débit de Supabase Auth (#1135).

### Dépendances

#1481

## #1485 — Console de support dans Olympe

### Contexte

15 prévoit les outils du support ; le modérateur n'a aujourd'hui que la file des signalements.
Label : `sensible`.

### Spécification liée

`docs/specs/15-back-office-olympe.md`
`docs/specs/18-indicateurs-risques-conformite.md`

### Critères d'acceptation

- [ ] Recherche d'un compte par pseudonyme ou identifiant ; fiche avec maison, sanctions, commandes récentes, achats, sans naissance déclarée.
- [ ] Chaque lecture et chaque action de support est écrite dans le journal d'audit, avec son auteur.
- [ ] Règles par ligne testées en pgTAP : seuls les rôles de support lisent ; le joueur ne lit rien de cette fiche.
- [ ] Paragraphe « Risques » dans la demande de fusion.

### Hors périmètre

Réponse aux joueurs par courriel.

### Dépendances

#1456

## #1486 — Aide et contact dans le jeu

### Contexte

Un joueur bloqué n'a aucun moyen de demander de l'aide ; 18 nomme la charge de modération et de support.
Label : aucun.

### Spécification liée

`docs/specs/18-indicateurs-risques-conformite.md`
`docs/specs/10-ux-ui.md`

### Critères d'acceptation

- [ ] Écran Aide dans Réglages : questions fréquentes `fr` et `en`, et formulaire de demande (motif, texte borné) qui crée un dossier lu dans Olympe.
- [ ] Rien n'est envoyé par courriel : sans serveur de courrier, le dossier reste dans Olympe.
- [ ] Le texte du dossier reste hors du journal des commandes, comme celui d'un appel.

### Hors périmètre

Courriels transactionnels (#1495).

### Dépendances

#1485

## #1487 — Export et effacement des données depuis Olympe

### Contexte

18 demande l'export et la suppression depuis le back-office ; le joueur exporte déjà ses comptes (#753).
Label : `sensible`.

### Spécification liée

`docs/specs/18-indicateurs-risques-conformite.md (Conformité)`
`docs/conformite/registre-des-traitements.md`

### Critères d'acceptation

- [ ] Export complet d'un compte (données personnelles, maison, achats, sanctions) par un rôle de support, journalisé.
- [ ] Effacement qui anonymise le compte et garde le grand livre intact et rapproché.
- [ ] Registre des traitements et politique de confidentialité mis à jour, durée de conservation comprise (#1421).
- [ ] Tests : un compte effacé n'apparaît plus dans aucune vue ; le grand livre reste rapproché.

### Hors périmètre

Contrat de sous-traitance du fournisseur d'IA (#269).

### Dépendances

#1485, #1421

## #1488 — Indicateurs de 18 dans Olympe

### Contexte

18 fixe huit indicateurs ; seule l'inflation se lit aujourd'hui.
Label : aucun.

### Spécification liée

`docs/specs/18-indicateurs-risques-conformite.md`
`docs/specs/15-back-office-olympe.md`

### Critères d'acceptation

- [ ] Rétention à 1, 7 et 30 jours, sessions par joueur actif, part de joueurs ayant voté ou écrit, contrats entre joueurs, part qui paient, coût IA par joueur actif.
- [ ] Calculs écrits en SQL sur des événements existants, testés sur un jeu de données construit à la main, cibles lues dans la configuration.
- [ ] Aucune donnée personnelle : agrégats seulement ; alerte écrite quand une cible n'est pas tenue.

### Hors périmètre

Mesure avec des joueurs réels (#1497).

### Dépendances

#766

## #1489 — Sauvegardes et reprise après sinistre, testées en local

### Contexte

18 demande une sauvegarde continue testée ; 14.3 la laisse à la charge de l'exploitant.
Label : aucun.

### Spécification liée

`docs/specs/14-infrastructure.md (14.3)`
`docs/specs/18-indicateurs-risques-conformite.md`

### Critères d'acceptation

- [ ] Procédure de sauvegarde et de restauration écrite dans `docs/exploitation/`, sans secret.
- [ ] Script qui restaure une sauvegarde sur une base vide ; test qui rapproche le grand livre avant et après.
- [ ] Durée de reprise mesurée et écrite.

### Hors périmètre

Stockage objet des sauvegardes (compte tiers, #1496).

### Dépendances

#766

## #1490 — Supervision et procédures d'exploitation

### Contexte

Une seule personne exploite le serveur (18) : il lui faut des alertes et des procédures écrites.
Label : aucun.

### Spécification liée

`docs/specs/14-infrastructure.md`
`docs/specs/18-indicateurs-risques-conformite.md`

### Critères d'acceptation

- [ ] Liste des alertes (clôture en retard, avis de paiement rejeté, file de notifications bloquée, plafond d'IA atteint) lues par la Vigie d'Olympe.
- [ ] Procédures par incident dans `docs/exploitation/` : que lire, que faire, qui prévenir.
- [ ] Test de la Vigie : chaque alerte se déclenche et se lève sur une base de test.

### Hors périmètre

Outils de supervision externes (#1496).

### Dépendances

#1489

## #1491 — Revue de sécurité de fin de phase

### Contexte

Règle 4 : toute table exposée a ses règles par ligne testées ; la phase 3 en a ajouté beaucoup.
Label : `sensible`.

### Spécification liée

`docs/specs/11-architecture.md`
`docs/specs/12-modele-donnees.md`

### Critères d'acceptation

- [ ] Inventaire généré de chaque table et vue exposée, avec le test pgTAP qui la couvre ; un test échoue si une table exposée n'en a pas.
- [ ] Revue des commandes de la phase 3 : schémas, idempotence, événements ; écarts corrigés ou en tickets.
- [ ] Aucun secret dans le dépôt ; `.env.example` à jour.
- [ ] Paragraphe « Risques » dans la demande de fusion.

### Hors périmètre

Test d'intrusion externe (humain).

### Dépendances

#1484, #1384, #1455

## #1492 — Enveloppe de l'application pour les magasins

### Contexte

17 prévoit des versions pour les magasins ; l'application native distincte est hors de la 1.0.
Label : aucun.

### Spécification liée

`docs/specs/17-feuille-de-route.md`
`docs/specs/10-ux-ui.md (Exigences)`

### Critères d'acceptation

- [ ] ADR : enveloppe de la PWA pour les magasins (choix de l'outil, ce qu'elle ne fait pas), décision écrite.
- [ ] Projet d'enveloppe dans le dépôt, construit en `ci` sans clé de signature.
- [ ] Notifications push et achats : la version native n'ouvre aucun paiement hors du fournisseur de la boutique ; test de la règle de 9.

### Hors périmètre

Signature, soumission (#1494).

### Dépendances

#1479

## #1493 — Fiches des magasins et site public

### Contexte

Les fiches de magasin et le site demandent des textes, des captures et des mentions, en deux langues.
Label : aucun.

### Spécification liée

`docs/specs/11-architecture.md`
`docs/specs/18-indicateurs-risques-conformite.md (Conformité)`

### Critères d'acceptation

- [ ] Textes des fiches (titre, description, mots-clés, classification d'âge à partir de 15 ans) en `fr` et `en`.
- [ ] Captures générées par le contrôle visuel, aux tailles demandées.
- [ ] Pages du site (`apps/site`) : conditions, confidentialité, mentions, liens depuis les fiches ; parité des catalogues testée.

### Hors périmètre

Publication (#1494, #1495).

### Dépendances

#1492, #768

## #1494 — Soumission aux magasins d'applications

### Contexte

Les comptes développeur, la signature et la soumission demandent une identité, un moyen de paiement et des secrets.
Ce que l'humain fournit : l'ouverture des comptes Apple et Google au nom de l'exploitant, les certificats et clés de signature saisis comme secrets, la soumission et les réponses aux relectures.
Ce que font ensuite les agents : l'enveloppe signée en `ci` avec ces secrets, les corrections demandées par les relectures.
Label : `needs-human` (compte tiers, secret, moyen de paiement).

### Spécification liée

`docs/specs/17-feuille-de-route.md`
`docs/specs/14-infrastructure.md`

### Critères d'acceptation

- [ ] Comptes ouverts et vérifiés par l'humain.
- [ ] Clés de signature saisies sur le serveur de build par l'humain, jamais dans le dépôt, noms documentés dans `.env.example`.
- [ ] Version soumise, acceptée ou corrigée selon les retours.

### Hors périmètre

Application native distincte.

### Dépendances

#1492, #1493, #33

## #1495 — Communication publique

### Contexte

Annonce, réseaux et courriels de lancement demandent des comptes, un domaine et des secrets.
Ce que l'humain fournit : le nom de domaine, les comptes de communication, le service de courriel transactionnel et ses clés, la décision d'annoncer.
Ce que font les agents : les textes d'annonce en `fr` et `en`, le calendrier, les gabarits de courriel.
Label : `needs-human` (domaine, compte tiers, secret).

### Spécification liée

`docs/specs/01-vision.md`
`docs/specs/18-indicateurs-risques-conformite.md`

### Critères d'acceptation

- [ ] Textes et calendrier d'annonce rédigés par les agents dans `docs/`.
- [ ] Domaine et comptes ouverts par l'humain.
- [ ] Courriels transactionnels essayés sur un compte de test par l'humain.

### Hors périmètre

Publicité payante.

### Dépendances

#1493, #33

## #1496 — Mise en ligne : serveur, domaine et production

### Contexte

Rien ne tourne hors du poste local : 14 décrit le serveur, et #33 est reporté.
Ce que l'humain fournit : la commande du serveur, le domaine, les secrets de production, la validation du déploiement sur étiquette de version.
Ce que font les agents : les procédures de #1489 et #1490 jouées sur le serveur, les corrections que la mise en ligne révèle.
Label : `needs-human` (serveur, domaine, déploiement en production).

### Spécification liée

`docs/specs/14-infrastructure.md`

### Critères d'acceptation

- [ ] Serveur de préproduction, puis de production, en service, déploiement automatique vérifié.
- [ ] Sauvegarde restaurée sur le serveur, supervision en marche.
- [ ] Charge de #1481 à #1483 rejouée sur le serveur et seuils recalés.

### Hors périmètre

Montée en gamme du serveur (14.5).

### Dépendances

#33, #1489, #1490

## #1497 — Bêta avec des joueurs réels et mesure des indicateurs

### Contexte

Les cibles de 18 se mesurent sur des joueurs, ce qui demande un serveur et des invitations.
Ce que l'humain fournit : l'invitation des joueurs, la lecture des indicateurs, la décision de lancer.
Label : `needs-human` (serveur, joueurs réels).

### Spécification liée

`docs/specs/18-indicateurs-risques-conformite.md`
`docs/specs/17-feuille-de-route.md`

### Critères d'acceptation

- [ ] Rétention, sessions, disponibilité et coût IA mesurés sur quatre semaines et écrits dans `docs/`.
- [ ] Cibles de 18 recalées sur ces mesures ; écarts ouverts en tickets.
- [ ] Séance de jeu hebdomadaire tenue (16.3).

### Hors périmètre

Réglages d'équilibrage sans simulation (5.5).

### Dépendances

#1488, #1496

## #1498 — Vérification du critère de sortie de la phase 4

### Contexte

Le critère en tête de ce fichier se vérifie par le code, comme ceux des phases 1 à 3.
Label : aucun.

### Spécification liée

`docs/specs/17-feuille-de-route.md`

### Critères d'acceptation

- [ ] Vérification de chaque point écrite dans `docs/specs/17-feuille-de-route.md`, avec les tests et les tickets qui le couvrent, et ce qui attend un humain.
- [ ] `docs/etat.md` mis à jour.
- [ ] Tickets d'après-lancement rédigés d'après 17 (sociétés et parts, tribunaux, colonies).

### Hors périmètre

Mesures avec des joueurs réels (#1497).

### Dépendances

#1473 à #1493
