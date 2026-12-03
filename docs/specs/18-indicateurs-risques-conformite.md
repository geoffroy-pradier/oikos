# 18. Indicateurs, risques et conformité

## Indicateurs de réussite

| Indicateur | Cible au lancement |
| --- | --- |
| Rétention à 1, 7 et 30 jours | 40 %, 20 %, 10 % |
| Sessions par joueur actif et par jour | 3 ou plus |
| Joueurs actifs ayant voté ou écrit dans la semaine | 50 % |
| Joueurs actifs engagés dans un contrat avec un autre joueur | 30 % |
| Inflation mensuelle | 0 % à 3 % |
| Disponibilité | 99,5 % |
| Part des joueurs actifs qui paient | 3 % |
| Coût IA par joueur actif et par mois | Moins de 0,10 € |

Ces cibles sont des hypothèses de travail à recaler sur les mesures de l'alpha.

Ces cibles se lisent dans Olympe, module Indicateurs (15.1, #1488), et dans la section `indicators` de la configuration, qui porte aussi les fenêtres de mesure.
La page n'affiche que des agrégats : un numérateur, un dénominateur et la part qui en résulte, jamais un compte ni une maison.
`game.launch_indicators` les calcule en SQL, pour le seul service de jeu ; `GET /api/admin/indicators` les compare aux cibles, pour les rôles de la Vigie et de l'Économie.
Un joueur actif est un compte qui a passé une commande dans la fenêtre (`indicators.windowDays`, 7 jours), hors opération d'intendant, comme dans la Vigie ; le jour est le jour UTC.
La rétention à n jours est la part des joueurs dont la première commande tombe dans la fenêtre qui finit n jours pleins avant la mesure, et qui commandent de nouveau le jour n après leur premier jour.
Les joueurs qui ont voté ou écrit sont ceux dont une maison a voté (élection, décret, ostracisme) ou écrit un message dans la fenêtre ; le scrutin des cités pour l'hégémon n'y compte pas, car il est déposé au nom d'une cité.
Un contrat entre joueurs est un bail ou un prêt de banque en vigueur dans la fenêtre entre les maisons de deux comptes distincts ; une maison PNJ n'y compte pas.
Un joueur qui paie a un droit de patron en vigueur à l'instant de la mesure ; le seul fournisseur de paiement est factice (ADR 0015), la mesure est donc celle des commandes factices jusqu'à un vrai fournisseur.
Le coût IA est la somme des coûts estimés de `telemetry.ai_calls` sur `indicators.costWindowDays` (30 jours), divisée par les joueurs actifs de cette période.
Décision (#1488) : les sessions par joueur actif n'ont aucune source en base (le journal des commandes n'a ni session ni connexion), donc Olympe les affiche « non mesuré » et n'en estime rien ; la mesure attend un événement de session.
Sans joueur à compter, une mesure est « inconnue », jamais nulle, et aucune alerte ne s'y applique.
Une cible non tenue paraît en tête de la page, par une alerte écrite.

## Risques

| Risque | Parade |
| --- | --- |
| Périmètre trop large | Tranches verticales, liste « hors 1.0 » tenue, une cité jouable avant tout le reste |
| Économie qui dérive | Grand livre, tableau des robinets et puits, simulateur, trois leviers sans patch |
| Population insuffisante par cité | Un seul monde, peu de cités ouvertes au départ, maisons PNJ de complément |
| Domination des premiers arrivés | Hybris, liturgies, foncier fini mais concessions à durée limitée, classements des nouveaux |
| Multi-comptes | Détection par graphe, fourchettes de prix, délais pour les nouveaux comptes |
| Coût ou panne de l'IA | Quotas, cache, lots nocturnes, textes de repli, jeu jouable sans IA |
| Exploitation du serveur par une seule personne | Sauvegarde continue testée, supervision, procédures écrites, préproduction |
| Charge de modération | Pré-tri par IA, modérateurs bénévoles, outils de sanction graduée |
| Code produit par agents difficile à maintenir | Contrats typés, revues systématiques, petites fusions, décisions d'architecture écrites |

## Conformité

- **RGPD** : hébergement en France, registre des traitements, politique de confidentialité, export et suppression depuis le back-office, contrat de sous-traitance avec le fournisseur d'IA, aucune donnée personnelle dans les prompts au-delà du pseudonyme.
- **Mineurs** : inscription à partir de 15 ans, âge du consentement numérique en France ; achats réservés aux majeurs.
  Dans la phase 3 (#750), le joueur déclare son mois et son année de naissance à la fondation de sa première maison, et rien de plus : ni jour, ni pièce d'identité, ni contrôle parental.
  `house.create` refuse un compte qui n'a pas 15 ans révolus au jour de la commande, dans le fuseau de l'horloge du jeu (`TOO_YOUNG`), sans rien enregistrer de plus.
  Décision (le jour de naissance est inconnu) : le mois de naissance compte en entier, de sorte que l'âge n'est jamais surestimé ; né en mars 2008, on a 18 ans révolus le 1er avril 2026, jour compris (`isAdult`, `packages/sim`).
  Les deux âges sont des règles de droit, pas d'équilibrage : ils vivent dans `packages/config` (`AGE_RULES`), hors de la configuration versionnée, et Olympe ne les règle pas.
  Une déclaration se corrige vers un âge plus jeune par le joueur (`account.correctBirth`), ouverte même à un compte suspendu, car rectifier sa donnée n'est pas jouer ; vers un âge plus grand seulement par l'équipe (`admin.correctBirth`, 15.3), jamais pour son propre compte, et la base garde ce sens.
  Un compte corrigé sous 15 ans garde sa maison : le contrôle parental est hors du périmètre ; il n'est plus majeur, et n'achète rien.
  Un compte sans déclaration (d'avant #750, ou qui n'a pas fondé de maison) n'est pas majeur ; il en fait une par `account.declareBirth` (#1319), aux bornes de la fondation, ouverte même à un compte suspendu, comme la correction.
  Le client l'offre dans les Réglages, qui exigent une maison : un compte sans maison ne l'atteint que par l'API, et sa fondation garde alors cette déclaration.
  Une déclaration se fait une fois : une seconde est refusée (`BIRTH_ALREADY_DECLARED`), car elle se corrige et ne se remplace pas, et de deux déclarations simultanées la base n'en garde qu'une.
  Décision (#1319) : la fondation d'un compte qui a déjà déclaré garde sa déclaration, sans la remplacer par la naissance saisie, et refuse (`TOO_YOUNG`) si l'une ou l'autre n'a pas 15 ans révolus.
  Une naissance postérieure au mois en cours est refusée, à la fondation, à la déclaration comme à la correction : par le contrat au-delà du mois en cours au fuseau le plus avancé (UTC+14), comme la base, et par la commande au fuseau du jeu (`TOO_YOUNG` à la fondation, `BIRTH_IN_FUTURE` à la déclaration et à la correction).
  Donnée personnelle : seul le compte lit sa déclaration (`public.my_birth`, 12) ; aucune vue publique, aucun événement, aucune réponse ni aucun journal ne la porte, pas même l'empreinte de l'entrée d'une commande (`personalFields`, ADR 0002).
  Il en reste des traces dérivées, au registre des traitements : le code `TOO_YOUNG` d'un refus dit une tranche d'âge, et une correction par l'équipe lui apprend une borne (15.3).
  Elle part avec le compte ; elle figure au registre des traitements et dans la politique de confidentialité (`docs/conformite/`).
- **Contenus** : conditions d'utilisation, charte de conduite, procédure de signalement et d'appel, conservation limitée des messages.
  Dans la phase 2 (ticket 275), le joueur signale un message sous un motif de la configuration (6.6), et voit en tête de chaque écran ses sanctions pas encore finies, avec leur effet, leur motif, leur fin (« sans fin » pour une exclusion) et le moyen d'en faire appel (10).
  Décision (le ticket ne dit pas de quelle sanction on fait appel) : on fait appel d'une sanction pas encore finie, une seule fois, par un texte d'au plus `moderation.maxAppealLength` caractères (1 000) ; une sanction finie ne se conteste plus (`SANCTION_ENDED`).
  L'appel ne suspend pas la sanction ; il est tranché par `admin.decideAppeal` (15.1, #276), par un autre compte que l'auteur de la sanction et que le compte sanctionné, et accueilli, il la lève.
  La modération peut aussi lever une sanction sans appel, et retirer une exclusion proposée (15.1, #531).
  `game.my_sanctions()` a un type rendu figé (ADR 0006) ; une sanction levée y finit à l'instant de sa levée.
  Le joueur lit la décision sur ses appels par une fonction et une vue nouvelles (#529, `game.my_appeal_decisions()`, `public.my_appeal_decisions`) : une ligne par appel tranché, avec la sanction, la décision (accueilli ou rejeté) et son instant, jamais l'auteur de la décision ni de la levée.
  Comme pour ses sanctions, il ne lit que ses propres appels, et rien d'une exclusion encore à valider.
  L'annonce des sanctions dit la décision sous l'appel : accueilli (la sanction est levée) ou rejeté (elle est maintenue), avec sa date.
  Décision (ambiguïté du ticket) : une sanction finie dont l'appel est tranché, dont celle qu'un appel accueilli a levée, reste annoncée, sans son effet et avec sa fin, jusqu'à ce que le joueur masque cet avis.
  Ce choix est gardé dans le navigateur, pour ce compte et sur cet appareil seulement, sans écriture en base ni durée de la configuration ; un autre appareil montre de nouveau l'avis.
  Le texte de l'appel est gardé avec la sanction, pas dans le journal des commandes.
  La liste initiale des termes interdits est vide : elle relève de la charte de conduite, que le responsable communauté remplit par Olympe.
- **Commerce** : conditions de vente, droit de rétractation, TVA, mentions légales. Aucun mécanisme de hasard payant.
- **Propriété intellectuelle** : la mythologie grecque est libre ; les illustrations et textes générés sont revus pour écarter toute ressemblance avec une œuvre existante.

Une relecture par un juriste des conditions d'utilisation et de vente est à prévoir avant la bêta ouverte.
Les mentions de vente et de rétractation des écrans d'achat (9, #754) en font partie : elles sont écrites en `fr` et en `en`, en attente de cette relecture.
