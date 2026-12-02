# 17. Feuille de route

Le lancement de la version 1.0 est visé en 32 semaines, en cinq phases dont chacune livre un jeu jouable et se clôt sur un critère mesurable. Les durées supposent un fondateur à temps partiel pilotant des agents ; elles sont à réviser après la phase 0.

> Schéma « feuille de route · 5 phases, 5 jalons » : voir le document source (non exporté en Markdown).

Chaque losange est une porte : la phase suivante ne démarre que si le critère est atteint.
Exception décidée par le propriétaire le 15 novembre 2026 : le serveur de préproduction de la phase 0 est reporté, et le développement des phases suivantes continue en local jusqu'à une version à mettre en ligne.

## Contenu par phase

- **Phase 0, fondations (2 semaines).** Dépôt, intégration continue, serveur de préproduction, authentification, grand livre, cadre de configuration, système de design.
- **Phase 1, prototype « une cité » (6 semaines).** Maison, domaines et ateliers, 15 biens, agora à carnet d'ordres, demande des PNJ, ticks, comptes, interface mobile, back-office v0.
- **Phase 2, alpha fermée (8 semaines).** 4 cités, transport maritime, immobilier, personnel et intendants, archonte, taxes et décrets, discussion, Charis et grâces, Pythie et chronique, modération v1, simulateur.
- **Phase 3, bêta ouverte (10 semaines).** 12 cités, 60 biens, banques et prêts, ligues et conflits, liturgies, ostracisme, Hybris, marchands PNJ négociateurs, Jeux, boutique, anglais, notifications push.
- **Phase 4, lancement 1.0 (6 semaines).** Accueil des nouveaux joueurs, finitions, tests de charge, support, versions pour les magasins d'applications, communication.
- **Après le lancement.** Sociétés et parts, tribunaux, colonies sur de nouvelles îles, Hadès et Hestia, mondes à règles spéciales.

## Critères de sortie

Le schéma des jalons n'est pas exporté en Markdown ; les critères ci-dessous en sont repris.
Le propriétaire a délégué aux agents, le 15 novembre 2026, leur emploi pour piloter les phases et les décisions d'équilibrage de la phase 1 (5.5).

- **Phase 0** : déploiement automatique en place.
  Le flux existe (`infra/deploy.sh`, `.github/workflows/deploy.yml`), mais il n'a tourné sur aucun serveur : le serveur de préproduction (#33) est reporté par décision du propriétaire, qui préfère développer et tester en local jusqu'à une version à mettre en ligne.
- **Phase 1** : dans une cité, un joueur peut, sur téléphone, acquérir des sites, produire et transformer les 15 biens, les vendre et les acheter à l'agora, et lire des comptes exacts ; une simulation de 30 jours avec maisons actives tient l'inflation mensuelle entre 0 % et 3 % ; le tableau de bord économique d'Olympe suit chaque robinet et chaque puits.

Vérification du critère de la phase 1, le 15 novembre 2026 :

- Parcours du joueur sur téléphone : tests de bout en bout de `apps/web` à 360 px (acquisition et changement de production d'un site, récolte d'une matière première et d'un atelier, ventes et achats à l'agora, comptes et compte de résultat).
- Comptes exacts : bilan et compte de résultat rapprochés du grand livre (tickets #73 et #155).
- Simulation de 30 jours : banc d'équilibrage du ticket #78, borné (coût du panier de 0 à 2 % sur vingt jours, besoins vitaux couverts à 98 % au moins) ; calibrage décrit en 5.5.
- Tableau de bord d'Olympe : masse monétaire, robinets et puits par jour de jeu, indice des prix et inflation (tickets #76, #181, #184).

Le critère est atteint par le code.
Il reste à l'éprouver avec des joueurs réels, ce qui attend le serveur.
La phase 1 se ferme quand ses derniers tickets de suivi le sont ; le passage en phase 2 ne demande pas de serveur (exception ci-dessus).

- **Phase 2** : critère retenu par délégation du propriétaire et écrit en tête de `docs/tickets/phase-2.md` (parcours de l'alpha IA coupée, économie à quatre cités, pilotage, communauté, IA).

Vérification du critère de la phase 2, le 19 novembre 2026 :

- Parcours de l'alpha : `apps/web/e2e/alpha-journey.spec.ts`, à 360 px, deux joueurs dans deux cités (Kallistè et Elaia), les trois usages d'IA coupés et aucun appel journalisé (#671).
  Il enchaîne chaque étape du point 1 : relance d'un site et salaires payés (#685), achat d'un navire, voyage et vente à l'agora de l'autre cité (#673), achat, location et rénovation d'un logement, intendant par formulaire, candidature et vote à l'élection, vote d'un décret, canal de cité et message privé, signalement, offrande, grâce, Pythie et chronique.
  Le parcours pose en base ce qui demanderait des jours de jeu (fonds, temps écoulé, usure, arrêt, citoyenneté, calendrier de l'élection, chronique et oracle du jour).
  La production des chroniques et des oracles de repli, IA coupée, est vérifiée par les tests d'intégration du moteur (#270, #271).
  Le clavier est vérifié écran par écran par les autres tests de bout en bout (`city-assembly`, `temple`, `city-chronicle`, `first-slice`, `messages`), à 360 px et 1 440 px ; la proposition d'un décret par l'archonte l'est par `city-assembly`.
- Économie à quatre cités : banc `apps/api/src/balance-world.bench.ts` (#281 à #283), job `balance` de `ci`, 10 jours de mise en route et 30 mesurés.
  Il tient dans chaque cité le coût du panier de 0 à 2 %, les besoins vitaux couverts à 98 % au moins et une population qui ne baisse pas ; la masse monétaire croît de moins de 200 % et la création nette des dix derniers jours ne dépasse pas 110 % de celle des dix premiers (5.5).
  La marge des ateliers reste entre la moitié et le double de la médiane des matières premières (#285).
  Il joue la configuration initiale calibrée par #283 et #668, à trois paramètres de scénario près, écrits dans `apps/api/src/balance/world.ts` : population divisée par huit, dotation de départ multipliée par cinq (15 000 oboles) et prix des logements divisés par cinq (5.5).
  La borne de −5 % à +25 % de la masse monétaire passe en phase 3, avec les liturgies.
  Depuis #721 (21 novembre 2026), le banc à douze cités tient cette borne.
  Le fonds de roulement de 2 000 oboles par armateur que #721 avait ajouté comme quatrième paramètre de scénario est retiré par #1026 : les armateurs du banc partent à moitié pleins, et le banc reste à trois paramètres (5.5).
  Depuis #764 (1er décembre 2026), le banc à douze cités joue aussi les prêts du temple, les banques, les dépôts, les prêts gagés, les prêts maritimes, la galère d'escorte et les pertes en mer, et tient la même borne (5.5, « Calibrage de la phase 3 »).
  Depuis #765 (2 décembre 2026), il joue aussi l'Hybris, Némésis, les marchands et les Jeux de la configuration, et tient la même borne (5.5, « Calibrage de la phase 3 (2/2) »).
- Pilotage : le tableau de bord d'Olympe porte chaque robinet et chaque puits du catalogue des comptes système, un test le compare au catalogue de la base et nomme ceux de la phase 2 (#670).
  Le simulateur (`pnpm --filter @oikos/api simulate`, #284) compare sur 30 jours une configuration candidate à la configuration de référence : inflation, masse monétaire, robinets et puits, couverture des besoins, population et marges par filière ; son module dans Olympe attend le serveur.
- Communauté : chaque étape d'un signalement est vérifiée contre la base, signalement, file d'Olympe, masquage, classement, sanction graduée, double validation d'une exclusion, appel et décision (#275 à #277), et l'écran de modération l'est au clavier.
  L'API refuse la discussion à un joueur réduit au silence et toute commande de jeu, sauf l'appel, à un joueur suspendu.
- IA : chaque usage (oracle, chronique, consigne d'intendant) a son repli, testé IA coupée ; celui de la consigne est le formulaire de règles (#268, #270, #271, #280).
  Le plafond mensuel se déduit du budget par joueur actif et par mois, au plus 0,10 €, et du nombre de joueurs actifs attendu ; un usage qui l'atteint est coupé jusqu'au mois suivant, ce que vérifie un test sur le fournisseur factice (#268).

Le critère est atteint par le code.
Il reste à l'éprouver avec des joueurs réels, ce qui attend le serveur (#33), comme le fournisseur d'IA réel (#269).

- **Phase 3** : critère retenu par délégation du propriétaire et écrit en tête de `docs/tickets/phase-3.md` (parcours de la bêta, IA coupée et en anglais ; économie à douze cités ; pilotage ; monnaie réelle sans avantage de puissance ; IA ; langues et notifications).

Vérification du critère de la phase 3, le 2 décembre 2026 :

- Point 1, parcours de la bêta : `apps/web/e2e/beta-journey.spec.ts` (#766, demande de fusion #1471 et ses deux suites), à 360 px, interface en anglais, IA coupée et aucun appel journalisé.
  Il enchaîne dans un monde de douze cités : emprunt au Trésor du temple et remboursement (#724, #725), dépôt dans la banque d'une autre maison et prêt gagé (#726 à #729), départ en mer avec un prêt maritime (#731), liturgie (#720), vote d'un ostracisme et de l'entrée dans une ligue (#722, #737), contribution à un conflit (#742), palier d'Hybris et présage (#734, #735), marché avec un marchand PNJ par formulaire (#744, #745), palmarès des Jeux et fiche d'une maison (#705, #748), achat d'un cosmétique chez le fournisseur factice (#753) et notification d'ordre exécuté (#759).
  Verdict : couvert ; la contribution au conflit n'engage que de la monnaie, car le joueur n'a ni vivres libres ni galère à ce moment du parcours.
  Le clavier et le français sont vérifiés écran par écran par les tests de bout en bout de chaque écran (`loans`, `banks`, `liturgies`, `leagues`, `conflict-contribution`, `hybris`, `merchants`, `city-games`, `house-profile`, `shop`, `notifications-*`, `english`) ; le parcours lui-même est en anglais seulement.
  Les finitions relevées par la relecture de #766 sont au ticket #1470.
- Point 2, économie à douze cités : banc `apps/api/src/balance-world.bench.ts`, job `balance` de `ci`, 10 jours de mise en route et 30 mesurés (#712, #714, #721, #764, #765, suites de calibrage #1244).
  Il joue soixante biens, terroirs resserrés et armateurs du banc (#714), liturgies, prêts, banques, risques en mer, Hybris, marchands et Jeux, et tient les bornes de la phase 1 dans chaque cité, la masse monétaire de −5 % à +25 %, les marges d'atelier entre la moitié et le double de la médiane des matières premières (#285) et les maisons PNJ de secours (#715 à #717 : elles tiennent la filière que nul ne tient et se retirent des autres).
  Les tests de configuration initiale (`packages/config/src/initial.test.ts`) vérifient qu'aucune cité ne produit tous les biens vitaux du panier de ses PNJ (#706, #714) et que chaque bien a un usage (#713).
  Verdict : couvert.
  Restent ouverts des durcissements du banc, qui ne changent pas ce verdict : liturgies où les maisons réinvestissent (#1150), pic d'Hybris déterministe (#1429), diagnostic embarqué d'une garde de clôture (#1430).
- Point 3, pilotage : le tableau de bord d'Olympe (`apps/admin/src/screens/Economy.test.tsx`) montre chaque robinet et chaque puits du catalogue des comptes système, en les comparant à `SYSTEM_ACCOUNT_KEYS` (#670), et le Gini du monde et de chaque cité (#718) ; la demande de fusion de #766 y nomme ceux de la phase 3.
  Le module Simulateur (`Simulator.test.tsx`, `SimulationReport.test.tsx`) lance une simulation sur une base distincte de celle du jeu (#761, #762, ADR 0016) et montre son rapport.
  Verdict : couvert.
  Reste ouverte la garde de chaque robinet par nature d'écriture du grand livre (#1384).
- Point 4, monnaie réelle sans avantage de puissance : avec le fournisseur factice (ADR 0015), un avis rejoué n'accorde rien de plus (`payments.integration.test.ts`, #751), un remboursement retire le droit (`payment-refund.integration.test.ts`, `fake-refund.integration.test.ts`, #754), un compte mineur ne peut rien acheter (`shop-checkout.integration.test.ts`, `ADULTS_ONLY`, #750) et la fondation de la maison est refusée avant 15 ans (`house-create-age.integration.test.ts`, `TOO_YOUNG`).
  Aucun droit vendu n'écrit au grand livre ni au journal des stocks (`payments.integration.test.ts`), et le schéma refuse une offre qui toucherait une valeur du jeu (pgTAP `751_shop.test.sql`).
  Verdict : couvert avec le fournisseur factice seulement ; le fournisseur réel attend un humain (#767).
  Reste ouvert le refus d'un achat dont le droit est déjà possédé (#1317).
- Point 5, IA : le dialogue des marchands (#746) et le pré-tri des signalements (#763) ont chacun leur repli, testé IA coupée (`merchant-dialogue-fallback.integration.test.ts`, `merchant-submit-dialogue.integration.test.ts`, `moderation-triage/task.integration.test.ts`).
  Le quota par maison et par jour du dialogue est tenu et doublé pour un Mécène (`patron-ai-quota.integration.test.ts`, #752), et le plafond mensuel coupe l'usage sans rien écrire (`merchant-dialogue-fallback.integration.test.ts`).
  Verdict : couvert avec le fournisseur d'IA factice ; le fournisseur réel attend un humain (#269).
- Point 6, langues et notifications : un test par application vérifie la parité des catalogues `fr` et `en` (jeu, Olympe, site, gabarits du moteur), `translationGaps` de `@oikos/contracts` (#756, #757).
  Les trois types ordre exécuté, navire arrivé et vote ouvert partent vers le service push factice dans la langue du compte, et rien ne part pour un type coupé (`fill.integration.test.ts`, `votes.integration.test.ts`, `deliver.integration.test.ts`, `plan.integration.test.ts`, #758 à #760).
  Verdict : couvert.
  Restent ouvertes des suites de la relecture : point d'envoi normalisé (#1295).

Le critère est atteint par le code ; aucun point n'est partiel.
Il reste à l'éprouver avec des joueurs réels, ce qui attend le serveur (#33).
Quatre tickets attendent un humain : le fournisseur de paiement réel (#767), la relecture juridique des conditions (#768), les clés de production des notifications push (#769) et le fournisseur d'IA réel (#269).
La phase 3 se ferme quand ses derniers tickets de suivi le sont ; le passage en phase 4 ne demande pas de serveur (exception ci-dessus).
Les tickets de la phase 4 sont dans `docs/tickets/phase-4.md` (#1473 à #1498).

## Ce qui est volontairement hors de la 1.0

Bourse des sociétés, tribunaux de joueurs, application native distincte, 3D, combat. Chacun de ces sujets doublerait un chantier ; ils attendent que l'économie de base soit stable.
