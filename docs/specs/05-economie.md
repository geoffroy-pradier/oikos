# 5. Économie

L'économie est fermée et comptabilisée en partie double : chaque drachme et chaque unité de bien a une origine et une destination tracées. Les joueurs fixent tous les prix ; les PNJ n'interviennent que comme consommateurs finaux et comme prêteur de dernier ressort.

## 5.1 Les biens

Le lancement compte 60 biens en quatre niveaux. Le catalogue est une table de configuration : ajouter un bien ne demande aucun code.

Retirer un bien (décision de #191). Un bien détenu ou en carnet est un actif de joueur : le retirer de la configuration le rendrait invendable sans le détruire, ce qui revient à confisquer sa valeur.
Une version de configuration qui retire un bien que l'état du monde porte encore, dans n'importe quel monde (stock non nul, réservé ou non ;
ordre ouvert d'achat, donc séquestre, ou de vente ; cargaison d'un voyage pas encore arrivé, sortie du stock au départ et qui y revient à l'arrivée), est donc refusée à la programmation (`CONFIG_GOOD_IN_USE`, qui nomme chaque bien), et Olympe le dit avant, sous la version (15.4) ;
la publication, elle, l'accepte, pour qu'on prépare le retrait.
Les chandeliers et le prix observé d'un bien (5.3) ne bloquent pas son retrait : ce sont des historiques, qui ne portent ni monnaie ni stock ;
ils restent en base et lisibles. Un retour arrière vers une version sans ce bien est refusé de même.
C'est le contraire du choix fait pour les recettes (4.2) : une recette retirée arrête un site sans rien prendre au joueur, alors qu'un bien retiré figerait son stock et sa monnaie.
Pour retirer un bien, on attend qu'il ne soit plus détenu, ou on le rachète (décision de #229).
Rachat : la commande d'Olympe `admin.buyBackGood`, réservée au super-administrateur et tracée, vaut pour un bien que la configuration en vigueur connaît encore.
Elle exige une version à venir qui retire le bien, programmée ou publiée après la version en vigueur (15.4, #1110).
En une transaction, tous mondes confondus, elle annule chaque ordre ouvert du bien comme son joueur l'aurait fait (séquestre rendu à la trésorerie, réservation levée), puis rachète tout son stock, de toutes les maisons et dans toutes les cités, au prix de référence de la configuration en vigueur.
Chaque maison est payée par une écriture du grand livre (`admin.good_buyback`), depuis le robinet du rachat de son monde (5.5) ; son stock part, par le journal des stocks, vers l'extrémité système `good_buyback`, dont rien ne ressort.
Chaque maison concernée reçoit un événement de domaine `GoodBoughtBack` (bien, unités, oboles, prix, ordres annulés), même sans unité quand seul un ordre d'achat la concernait ; chaque ordre annulé produit aussi son `OrderCancelled`.
La commande porte les totaux qu'Olympe a montrés (maisons, unités, ordres annulés, oboles) : si l'état du monde n'est plus celui-là (ordre placé, récolte, rachat déjà fait), elle est refusée sans rien faire (`BUYBACK_CHANGED`), comme un prix changé.
Décision (#728) : un bien dont du stock garantit un prêt de banque non remboursé ne se rachète pas, et donc ne se retire pas, tant que son gage n'est pas libéré ; la commande est refusée sans rien faire (`GOOD_PLEDGED`).
Décision (#1093) : de même, tant que du bien est en mer, sur un voyage pas encore arrivé, la commande est refusée sans rien faire (`GOOD_AT_SEA`).
Si le bien était racheté pendant le voyage, sa cargaison reviendrait au stock à l'arrivée, invendable sous une version qui le retire et bloquant toute version suivante qui le retire aussi : on rachète après l'arrivée.
Dans les comptes de la maison (4.1), son paiement tombe parmi les autres flux, hors exploitation : ce n'est ni une vente à l'agora ni une dotation.
Le rachat ne convertit le bien en aucun autre, et n'est pas annoncé dans la chronique.
Le contrôle porte sur l'état du monde au moment de la programmation : ce qui est acquis entre elle et la clôture (production, achat) n'est pas rattrapé.
Repli pour ce cas, ou pour un bien retiré avant ce contrôle : le stock reste au journal des stocks et le séquestre au grand livre, rien n'est créé ni détruit ;
aucun nouvel ordre n'est accepté (`GOOD_NOT_FOUND`), les PNJ n'achètent plus le bien, mais un ordre ouvert s'annule toujours, sans lire la configuration (le séquestre d'un achat revient à la trésorerie, la réservation d'une vente est levée) ;
une version qui rend le bien rend le marché. Le client joueur n'a de nom traduit que pour les biens de ses fichiers de traduction : un bien ajouté par Olympe y est montré par son identifiant.

| Niveau | Exemples | Nombre |
| --- | --- | --- |
| Matières | Blé, orge, olives, raisin, figues, bois, miel, argile, marbre, cuivre, étain, fer, argent, laine, peaux, lin, poisson, sel | 18 |
| Intermédiaires | Farine, farine d'orge, huile, moût, planches, bronze, fer forgé, fil, tissu, toile de lin, cuir, charbon, pigments, cire, lingots d'argent, blocs de marbre | 16 |
| Finis | Pain, vin, amphores, galettes d'orge, poisson salé, garum, lampes à huile, sandales, outils, vêtements, céramique peinte, parfums, bijoux, meubles, statues, armes, voiles, bougies, mosaïques, gâteaux de figues | 20 |
| Services | Fret, logement, spectacle, banquet, crédit, escorte | 6 |

Décision (#708, ambiguïté de cette section) : les soixante biens sont les 54 biens stockables du catalogue (18 matières, 16 intermédiaires, 20 finis) et les six services, qui sont des mécaniques et non des lignes du catalogue.
Depuis #708, la configuration initiale compte les dix-huit matières premières : aux huit de la phase 2 s'ajoutent orge, lin, figues, peaux, miel, marbre, cuivre, étain, fer et argent, chacune avec sa recette (4.2).
Leur prix de référence et leur élasticité sont dans la configuration.
Au prix de référence, entretien et salaires déduits, la marge nette quotidienne de chacune de leurs recettes est entre la moitié et le double de la médiane des huit matières premières de la phase 2 (899 oboles) : un test de la configuration le vérifie, bornes écrites à la main.
Décision (paramètres neutres, #708) : aucun bien nouveau n'entre dans un panier des PNJ, dans l'indice des prix ni dans le domaine d'un dieu ; #713 règle les paniers.
D'ici les ateliers de #709 et ces paniers, ils ne s'échangent qu'entre maisons.
Depuis #709, la configuration initiale compte les seize intermédiaires : aux quatre de la phase 2 (farine, huile d'olive, charbon de bois, tissu) s'ajoutent douze biens, chacun avec la recette d'un atelier (4.3).
Le tableau donne l'atelier, ses intrants et son extrant par cycle, la durée du cycle et la marge nette quotidienne au prix de référence, entretien et salaires déduits.

| Bien (prix de référence) | Atelier | Intrants par cycle | Extrant par cycle | Cycle | Marge |
| --- | --- | --- | --- | ---: | ---: |
| Farine d'orge (9) | `mill_barley` | 10 orges | 9 | 60 min | 682 |
| Moût (30) | `press_must` | 10 raisins | 6 | 120 min | 898 |
| Planches (20) | `saw_planks` | 8 bois | 6 | 90 min | 834 |
| Bronze (32) | `smelt_bronze` | 6 cuivres, 1 étain, 1 charbon | 9 | 180 min | 924 |
| Fer forgé (42) | `forge_iron` | 6 fers, 2 charbons | 5 | 120 min | 916 |
| Fil (24) | `spin_thread` | 10 lins | 8 | 120 min | 922 |
| Cuir (55) | `tan_leather` | 6 peaux, 2 sels | 5 | 240 min | 856 |
| Toile de lin (60) | `weave_linen` | 3 fils | 3 | 180 min | 796 |
| Pigments (30) | `grind_pigments` | 8 argiles, 2 cuivres | 6 | 180 min | 770 |
| Cire (48) | `render_wax` | 6 miels, 1 charbon | 7 | 240 min | 778 |
| Lingots d'argent (150) | `cast_silver` | 4 argents, 2 charbons | 4 | 360 min | 924 |
| Blocs de marbre (56) | `cut_marble` | 8 marbres | 6 | 240 min | 886 |

Décision (#709) : les recettes de la phase 2 ne changent pas.
Le vin reste fait de raisin et d'amphores, le tissu de laine : les marges de #285 et les mesures des bancs restent celles d'avant.
Le moût et la toile de lin sont de nouveaux biens à côté du vin et du tissu, pas leurs intrants.
Un test de la configuration borne la marge de chaque atelier nouveau entre la moitié et le double de la médiane des matières premières de la phase 2 (899 oboles, écrite à la main).
Chaque intermédiaire et chaque matière première est l'intrant d'au moins une recette, sans exception depuis #711 : voir plus bas.
Comme pour les matières de #708, aucun intermédiaire nouveau n'entre dans un panier des PNJ, dans l'indice des prix ni dans le domaine d'un dieu.
Depuis #710, la configuration initiale compte dix biens finis : aux trois de la phase 2 (pain, vin, amphores) s'ajoutent sept biens du quotidien, chacun avec la recette d'un atelier (4.3).

| Bien (prix de référence) | Atelier | Intrants par cycle | Extrant par cycle | Cycle | Marge |
| --- | --- | --- | --- | ---: | ---: |
| Galettes d'orge (16) | `bake_cakes` | 6 farines d'orge, 1 charbon | 8 | 90 min | 866 |
| Poisson salé (30) | `salt_fish` | 6 poissons, 2 sels | 5 | 120 min | 706 |
| Garum (100) | `brew_garum` | 10 poissons, 3 sels, 1 amphore | 3 | 240 min | 676 |
| Lampes à huile (40) | `mould_lamps` | 1 huile d'olive, 3 argiles | 4 | 180 min | 858 |
| Sandales (75) | `make_sandals` | 2 cuirs, 2 fils | 3 | 120 min | 742 |
| Outils (100) | `forge_tools` | 3 fers forgés, 3 planches | 3 | 240 min | 616 |
| Vêtements (110) | `sew_clothes` | 3 tissus, 3 fils | 3 | 240 min | 724 |

Décision (#710) : la liste de départ du ticket est tenue telle quelle, avec les intrants suivants.
Les galettes consomment la farine d'orge, les sandales le cuir et le fil, les outils le fer forgé et les planches, les vêtements le tissu et le fil, les lampes l'huile d'olive.
Le poisson salé et le garum se font de poisson et de sel ; le garum se met en amphore, seul bien fini qui sert d'intrant.
Les recettes de la phase 2 ne changent pas, et aucun bien fini nouveau n'est l'intrant d'un autre, sauf l'amphore, que consomme l'atelier de garum : pas d'autre chaîne de biens finis.
Un test de la configuration borne la marge de chaque atelier nouveau entre la moitié et le double de la médiane des matières premières de la phase 2 (899 oboles, écrite à la main).
Décision (#710) : chaque atelier livre au moins trois unités par cycle.
Raison : l'atelier inspiré (7.1) ajoute ⌊extrant × 35 % ⌋ unités, et le test des grâces exige qu'il en ajoute au moins une au plus petit extrant d'un atelier.
Les cuirs, fers forgés, planches et farines d'orge trouvent preneur : la liste d'attente de #709 ne garde plus que sept intermédiaires et la figue, que #711 consomme.
Décision (paramètres neutres, #710) : aucun des sept biens n'entre encore dans un panier des PNJ, dans l'indice des prix ni dans le domaine d'un dieu ; #713 règle les paniers.
Un test de la configuration tient la liste des biens finis que les paniers n'achètent pas encore, comme pour les intermédiaires.
Depuis #711, la configuration initiale compte vingt biens finis : aux dix de la phase 2 et de #710 s'ajoutent dix biens de luxe et d'ouvrage, chacun avec la recette d'un atelier (4.3).

| Bien (prix de référence) | Atelier | Intrants par cycle | Extrant par cycle | Cycle | Marge |
| --- | --- | --- | --- | ---: | ---: |
| Céramique peinte (55) | `paint_ceramics` | 6 argiles, 1 pigment, 1 charbon | 4 | 240 min | 802 |
| Parfums (125) | `blend_perfumes` | 4 huiles d'olive, 1 cire | 3 | 360 min | 766 |
| Bijoux (200) | `craft_jewelry` | 2 lingots d'argent, 2 bronzes | 3 | 360 min | 876 |
| Meubles (140) | `build_furniture` | 8 planches, 2 cuirs | 3 | 240 min | 832 |
| Statues (200) | `carve_statues` | 5 blocs de marbre, 1 bronze | 3 | 480 min | 796 |
| Armes (175) | `forge_weapons` | 6 bronzes, 3 fers forgés | 3 | 360 min | 760 |
| Voiles (130) | `sew_sails` | 3 toiles de lin, 3 fils | 3 | 240 min | 760 |
| Bougies (32) | `dip_candles` | 2 cires, 1 fil | 6 | 120 min | 802 |
| Mosaïques (190) | `lay_mosaics` | 4 blocs de marbre, 4 pigments | 3 | 360 min | 836 |
| Gâteaux de figues (42) | `press_fig_cakes` | 8 figues, 2 moûts | 6 | 180 min | 834 |

Décision (#711) : les navires n'entrent pas au catalogue.
Ils restent achetés à la cité (4.6, `ship.acquire`) : un bien échangeable à l'agora en ferait un second marché de navires, que la flotte ne prévoit pas.
Les voiles prennent leur place parmi les vingt biens finis.
Décision (#711) : la liste de départ du ticket est ajustée sur un point.
Les cordages sont remplacés par les gâteaux de figues.
Raison : la liste ne donnait de débouché ni à la figue ni au moût, et les gâteaux de figues les consomment tous deux.
Le lin, lui, est déjà l'intrant du fil.
Les intrants sont les suivants.
Les bijoux consomment l'argent et le bronze, les armes le bronze et le fer forgé, les statues et les mosaïques le marbre taillé, les voiles la toile de lin et le fil, les meubles les planches et le cuir.
La céramique prend l'argile et les pigments, les parfums l'huile d'olive et la cire, les bougies la cire et le fil.
Aucun bien fini nouveau n'est l'intrant d'un autre, et les recettes d'avant ne changent pas.
Chaque atelier livre au moins trois unités par cycle, pour la même raison qu'en #710.
Un test de la configuration borne la marge de chaque atelier nouveau entre la moitié et le double de la médiane des matières premières de la phase 2 (899 oboles, écrite à la main).
Décision (#711) : les soixante biens sont au complet, et plus aucune liste d'attente d'intrant ne reste.
Chaque matière première et chaque intermédiaire est l'intrant d'au moins une recette : un test de la configuration initiale nomme le bien sans débouché, sans aucune exception.
La figue, le moût, le bronze, la toile de lin, les pigments, la cire, les lingots d'argent et les blocs de marbre y entrent avec #711.
Seuls restaient en attente les dix-sept biens finis de #710 et #711, que les paniers des PNJ n'achetaient pas encore : #713 vide cette liste et la retire.
Décision (paramètres neutres, #711) : jusqu'à #713, aucun des dix biens n'entrait dans un panier des PNJ ni dans le domaine d'un dieu, et aucun n'entre dans l'indice des prix.
Depuis #713, chaque bien du catalogue a un usage : l'intrant d'une recette, le panier d'une classe de PNJ (5.2), une offrande qu'un dieu accepte (7.1), un bien de fête (7.5) ou de rénovation (4.5).
Un test de la configuration initiale nomme le bien sans usage, sans aucune exception.
Les dix-sept biens finis de #710 et #711 entrent dans les paniers des classes aisées, en confort et en luxe, et chacun dans le domaine d'un dieu ; l'indice des prix ne change pas (5.5).
Chaque bien du catalogue a son pictogramme dessiné (10, direction artistique ; les douze intermédiaires de #709 et les dix-sept biens finis de #710 et #711 sont dessinés à la main, dans le trait et les aplats des autres) ; un bien sans dessin propre prend celui de son niveau (corbeille, ballot ficelé, coffre) quand l'écran connaît ce niveau, sinon une caisse neutre.
Depuis #873, la vue `good_tiers` publie au client le niveau de chaque bien de la configuration en vigueur (12) : un bien ajouté par Olympe sans dessin propre prend celui de son niveau dans tous les écrans du jeu.
Un bien que la vue ne connaît pas, ou dont elle n'a pas encore été lue, garde la caisse ; un service aussi, faute de dessin de niveau.

## 5.2 La demande finale

Chaque cité a une population de PNJ répartie en quatre classes de revenu, inspirées des classes de Solon. Chaque classe a un panier de besoins (vital, confort, luxe) et une sensibilité au prix et à la qualité. La population croît quand ses besoins sont couverts et émigre sinon : approvisionner sa cité est un enjeu collectif.

La quantité demandée par tick suit une élasticité constante autour d'un prix de référence :

```latex
Q = Q_0 \cdot N \cdot \left(\frac{P}{P_{ref}}\right)^{-\varepsilon} \cdot \left(1 + \beta \cdot \frac{q - 50}{50}\right)
```

Où N est la population de la classe, P le meilleur prix offert, ε l'élasticité du bien (0,3 pour le pain, 1,8 pour les bijoux), q la qualité et β la sensibilité de la classe à la qualité. Tous ces coefficients sont des paramètres du back-office.

Trois précisions rendent cette formule applicable à un carnet d'ordres, et bornent la création de monnaie.

- **Prix par niveau.** Le carnet présente plusieurs prix à la fois. Les PNJ achètent de l'offre la moins chère à la plus chère, chaque unité au prix demandé par son vendeur ; à chaque niveau de prix P, la quantité cumulée achetée ne dépasse jamais Q(P). « Le meilleur prix offert » est le cas d'un carnet à un seul niveau.
- **Budget.** La formule seule ne borne pas la dépense : pour un bien vital (ε inférieur à 1), la recette des vendeurs croît sans limite avec le prix.
  Chaque classe a donc un revenu par tick, paramètre du back-office, et la dépense des PNJ d'une cité pour un bien ne dépasse jamais, sur la durée, le budget que ce revenu lui alloue ;
  à un tick donné, elle peut le dépasser du report du budget non dépensé des ticks précédents (voir plus bas).
  Le revenu d'une classe est réparti entre les biens de son panier au prorata de leur dépense de référence (Q0 × prix de référence) ;
  le budget d'un bien est la somme des parts des classes, arrondie à l'obole inférieure.
  C'est le levier « revenu des classes PNJ » de la section 5.5.
  Depuis #632, ce revenu par tick est un plafond : les achats des PNJ d'une cité sont payés par sa bourse (5.5, 12), que remplissent les salaires et l'hébergement versés par les maisons et le revenu public.
  Si la bourse ne couvre pas le revenu du tick de toutes ses classes (somme des revenus × populations ÷ 1 000, arrondie à l'obole supérieure, `tickIncome`), le budget de chaque bien est réduit dans la proportion bourse ÷ revenu, arrondi à l'obole inférieure (`purseBudget`).
  Une fête ou une caravane relève les budgets au-delà du revenu : la proportion se prend alors sur le plus grand du revenu et de la somme des budgets du tick relevés, bourse ÷ ce plus grand (`purseBudgets`, #1096).
  Sans cela, une bourse qui couvre le revenu mais pas la hausse laisserait les biens servis les premiers, dans l'ordre alphabétique, la prendre en entier.
  La dépense d'un tick d'une cité, hausses des fêtes et des caravanes comprises, ne dépasse jamais ce qui reste dans sa bourse : aucun achat ne la rend débitrice, et une bourse vide n'achète rien.
  Ce qu'un tick ne dépense pas du budget d'un bien se reporte au tick suivant (#675), par cité et par bien (table `npc_demand_carry`).
  Sans ce report, l'arrondi aux unités entières perdrait de la demande : à Kallistè, un budget de 13 oboles par tick ne paie qu'un sel à 7 quand la demande (1,52 unité par tick) en veut deux un tick sur deux, et au plus 66 % du besoin vital en sel serait servi, quelle que soit l'offre.
  Avec le report, 13 oboles en paient un, les 6 restantes et 13 de plus en paient deux au tick suivant, et tout le besoin est servi.
  Le report est borné à un nombre d'unités du bien au prix de réserve, paramètre du back-office (`market.npcBudgetCarryUnits`, 2 au départ ; `budgetCarryCap`).
  Il grossit à chaque tick de ce que le tick avait le droit de dépenser et n'a pas dépensé, que l'offre du carnet ou la bourse de la cité l'ait empêché.
  Pendant une pénurie de l'offre comme de la bourse, il grossit donc jusqu'à sa borne, et pas au-delà : il ne devient pas une épargne sans limite, et la dépense d'un tick ne dépasse jamais son budget de plus de ce nombre d'unités.
  Une bourse vide ne le fait pas grossir : son budget du tick, réduit dans la proportion bourse ÷ revenu, est nul.
  Un tick sans aucune offre de vente du bien au prix de réserve ou en dessous le laisse tel quel, comme le report de demande.
  Le paramètre vaut au moins 2.
  Une seule unité ne suffirait pas : quand le budget d'un tick ne paie pas une unité, la demande d'une unité arrivée avant que le report puisse la payer est perdue (voir « Unités entières »), et un report déjà plafonné attendrait la suivante sans plus rien accumuler ; avec un bien vendu au prix de réserve, jusqu'à un tiers du budget se perd.
  Une version de configuration publiée sans ce paramètre ne reporte rien : elle garde son comportement.
  Le report lu à un tick est ramené à la borne de la version en vigueur : un report écrit sous un prix de réserve ou une borne plus hauts ne les prolonge pas.
  Le budget offert à un tick pour un bien est son budget du tick, réduit par la bourse et relevé par les fêtes et caravanes comme ci-dessus, plus le report, dans la seule limite de l'excédent de ce qui reste dans la bourse sur les budgets du tick de ce bien et des biens de la cité qui restent à servir (`offeredNpcBudget`) ; le tout ne dépasse jamais ce qui reste dans la bourse.
  Les biens sont servis dans un ordre fixe : sans cette limite, les reports des premiers prendraient sur une bourse courte la part proportionnelle des suivants, que la règle de la bourse leur garantit.
  Le report suivant est ce à quoi le tick avait droit, son budget du tick et le report lu, moins ce qu'il a dépensé, borné : ce que la bourse n'a pas laissé offrir reste dû, pour une bourse regarnie.
  Le report ne vient que du revenu des ticks déjà joués : sur la durée, les PNJ ne dépensent jamais plus que leur revenu cumulé, et un budget qui ne couvre pas la demande est dépensé en entier.
- **Unités entières.** La demande est un nombre réel et les biens se comptent en unités : la fraction non servie d'un tick est reportée au tick suivant.
  La demande non servie faute d'offre, elle, n'est pas reportée.
  Le report est toujours inférieur à une unité ; il est celui de la demande au dernier niveau de prix examiné.
  Un tick sans aucune vente au prix de réserve ou en dessous laisse le report tel quel : sans prix offert, la demande n'a pas de valeur.
  Il laisse de même le report du budget non dépensé (« Budget »).
  Une unité voulue que le budget du tick ne paie pas ne se reporte pas comme demande, puisque le report reste inférieur à une unité : c'est le budget non dépensé, reporté, qui paie une unité suivante.
- **Population.** À chaque clôture quotidienne, la population de chaque classe de chaque cité évolue d'après la couverture du jour de ses besoins vitaux : quantités servies sur quantités demandées, en points de base.
  Au-dessus du seuil de couverture, la classe croît, en proportion de l'excédent, jusqu'au taux de croissance quand la couverture est complète (exactement au seuil, elle ne bouge pas ;
  un seuil de 100 % ne fait croître qu'à couverture complète, au taux plein) ;
  en dessous, elle émigre, en proportion du manque, jusqu'au taux d'émigration quand rien n'est servi.
  La variation est arrondie vers zéro, à l'habitant entier, puis la population est tenue entre deux bornes exprimées en part de sa population initiale.
  Seuil, taux et bornes sont des paramètres du back-office (`populationDynamics`) ;
  une version de configuration publiée sans eux laisse la population constante, à sa valeur initiale.
  Une classe compte au plus 100 millions d'habitants : au-delà, le calcul ne serait plus exact en entiers, et cette limite l'emporte sur la borne haute.
  Le calcul est pur (`nextPopulation`, `packages/sim`) : croissant en couverture comme en population, toujours entier et dans les bornes.
- **État de la population.** La population par cité et par classe est un état du monde (table `npc_population`), distinct de la configuration.
  C'est le moteur qui le crée : au premier tick de demande qui connaît une cité et une classe, la classe naît à sa population de configuration.
  La même règle vaut pour un monde déjà en service, un monde neuf, une cité ou une classe ajoutée plus tard : il n'y a pas de reprise de données, parce que seul le moteur sait quelle configuration est en vigueur à un instant de jeu.
  Ensuite la configuration ne fixe plus la population, elle ne donne que la référence de ses bornes ;
  la demande et le budget des PNJ se calculent sur la population courante.
  Une classe retirée de la configuration garde son état, que plus rien ne lit ni ne fait évoluer ;
  Olympe le dit avant la programmation et la fait confirmer par la version qui la retire alors que la version en vigueur la contient encore, pas par les suivantes, qui la laissent absente ;
  réintroduite puis retirée de nouveau, elle se fait confirmer de nouveau (15.2).
  Réintroduite par une version ultérieure (décision de #200), elle reprend cet état : la demande et le budget de ses PNJ se calculent dès le premier tick sur la population gardée, et la première clôture qui suit un jour mesuré la ramène dans les bornes de la nouvelle configuration.
  Repartir de la population initiale demanderait d'effacer un état du monde, ce que le service de jeu ne peut pas faire, ou de relire l'historique des versions pour savoir que la classe a été retirée ;
  une cité absente de la configuration n'a pas d'état. La population n'évolue qu'à la clôture : la base refuse une évolution hors de la transaction qui enregistre la clôture de son jour (`daily_closes`), donc sur une clôture déjà enregistrée comme sur un jour sans clôture, une seconde évolution pour le même jour de jeu et tout retour en arrière ;
  le service de jeu ne peut ni supprimer un état ni en changer la cité ou la classe.
  La population et la dernière couverture retenue de chaque classe sont des données publiques de la cité, comme les prix du marché : tout joueur connecté les lit pour toutes les cités de son monde (vue `city_population` : habitants, couverture en points de base, jour de jeu de la clôture qui l'a retenue ;
  ces deux dernières sont vides tant qu'aucune clôture n'a fait évoluer la classe), un visiteur anonyme ne lit rien.
- **Mesure de la couverture.** « Demandé » est le besoin de référence : pour chaque bien vital du panier de la classe, Q0 × N ÷ 1000 par tick, soit sa demande au prix de référence et à qualité neutre, que le marché offre quelque chose ou non (sans offre, la demande à un prix n'a pas de valeur ;
  le besoin, si). « Servi » est la part de la classe dans les unités de ce bien que les PNJ de la cité ont achetées pendant le tick, au prorata des besoins de référence de toutes les classes qui veulent le bien, vital pour elles ou non : il n'est jamais servi plus d'unités qu'il n'en a été acheté.
  La couverture d'une classe agrège ses biens vitaux au plus simple : somme des unités servies sur somme des unités demandées, tous biens vitaux confondus, bornée à 100 % et arrondie au point de base inférieur.
  Un seul rapport par classe, lisible par le joueur et vérifiable à la main ;
  un minimum ou une moyenne des rapports par bien demanderait une mesure par bien et par classe, et ferait émigrer une classe pour un seul bien manquant, si mineur soit-il dans son panier.
  Conséquences assumées : un bien vital acheté au-delà du besoin (prix sous la référence) compense en partie un autre qui manque, et un bien pèse à proportion de ses unités, pas de sa valeur.
  À l'inverse, un bien vendu cher est moins acheté, donc moins servi : avec les valeurs initiales (élasticités de 0,3 à 0,5, seuil à 100 % depuis le calibrage de #78, 5.5), un bien vital vendu durablement au-dessus de son prix de référence fait passer la couverture sous le seuil, à moins qu'un autre bien vital, vendu sous le sien et acheté au-delà du besoin, ne compense.
  La cherté fait émigrer comme la pénurie ; c'est un réglage de l'équilibrage.
  Chaque tick de demande ajoute ces deux quantités, en unités réelles, à la mesure du jour de jeu de son instant de jeu (table `npc_vital_coverage` : une ligne par cité, classe et jour de jeu, non exposée aux clients).
  La clôture qui ouvre un jour lit la mesure de la veille et ne remet rien à zéro : ni un tick ni une clôture rejoués ne comptent deux fois.
  Seul un tick joué pendant son intervalle alimente la mesure. Un tick rattrapé (joué après la fin de son intervalle, moteur arrêté ou en retard) achète ce que le carnet offre, mais ne compte ni dans le demandé ni dans le servi : les ticks rejoués d'affilée vident un carnet que personne n'a pu regarnir entre eux, et compteraient une pénurie que le marché n'a pas connue.
  Un jour mesuré en partie donne donc la couverture des ticks joués à l'heure ;
  le premier tick à l'heure après une panne, lui, est mesuré contre le carnet que le rattrapage a laissé.
  Une classe sans aucune mesure la veille ne bouge pas : une panne du moteur ne fait ni croître ni émigrer.
  Une mesure sans rien de demandé (classe vide, ou sans bien vital) vaut couverture complète.
  Un tick de la veille validé après la clôture (deux moteurs à la même seconde) arrive trop tard pour elle : il complète la mesure, sans effet.
  La clôture garde dans son résumé, par classe, la couverture retenue et la population avant et après ;
  elle fait évoluer la population avant de prélever l'entretien (5.5).
- **Affichage.** L'onglet Cité montre au joueur la population de sa cité, classe par classe, et la couverture des besoins vitaux retenue à la dernière clôture (vue `city_population`) ; tant qu'aucun tick de demande n'a créé l'état, il le dit.
- **Cités.** Une cité du monde est rattachée à sa population de configuration par son identifiant court (`slug`). Une cité absente de la configuration n'a pas de demande de PNJ.
- **Fêtes de la cité** (#263, 7.5). Pendant une fête appliquée de sa cité, la demande des PNJ de chacun des biens de la fête est relevée, à tout prix, et son budget du tick avec elle, arrondi à l'obole inférieure.
  La hausse, en points de base, est la part de `decrees.models.festival.demandBoostBps` que fait la dépense de la fête par jour : ⌊demandBoostBps × montant ÷ (maxOboles × jours)⌋, montant et jours ramenés au plus aux maximums du modèle en vigueur.
  Elle vaut donc toute la hausse pour une fête au montant maximal d'un seul jour ; une fête plus longue ou moins coûteuse relève moins la demande chaque jour.
  Plusieurs fêtes d'un même bien s'ajoutent, ensemble au plus `demandBoostBps` ; une configuration sans cette hausse, ou qui ne borne plus les fêtes, ne relève rien.
  Le besoin mesuré pour la couverture ne change pas : ce que les PNJ achètent en plus pendant une fête compte comme servi au-delà du besoin (couverture bornée à 100 %).
  Le calcul est pur (`festivalDemandBoosts`, `packages/sim`).
  La hausse se calcule à chaque tick sur le montant voté, ramené au maximum du modèle en vigueur à ce tick, et non sur le montant payé à la clôture : les deux ne diffèrent que si la configuration a changé entre-temps.
  Un tick du jour de jeu D joué avant la validation de la clôture qui ouvre D (clôture en retard, ou en cours) ne voit pas encore la fête : la fête commence pour lui au tick suivant.
  Une fête est un puits, mais la demande qu'elle crée fait payer des achats par la bourse des PNJ de la cité (avant #632, par le robinet des PNJ).
  Ordre de grandeur : sur toute sa durée, une fête fait payer à la bourse au plus `demandBoostBps` ÷ 10 000 × (dépense de référence d'un jour de ses biens) ÷ `maxOboles` fois son montant, quels que soient son montant et sa durée, et seulement si l'offre suit.
  Avec la configuration initiale (Kallistè, 144 ticks par jour), la dépense de référence d'un jour vaut environ 31 000 oboles pour le pain, 8 400 pour le vin, 8 200 pour le poisson et 7 200 pour l'huile : la fête la plus favorable (pain, vin, poisson) en mobilise environ 47 700, soit 1,6 fois `maxOboles` (30 000).
  À 5 000 points, la dépense induite vaudrait donc jusqu'à 0,8 fois le montant de la fête, qui ne serait presque plus un puits ; la valeur initiale est de 2 500 points, soit au plus 0,4 fois le montant environ.
  Ce réglage, comme les bornes des fêtes, se fait dans Olympe par une version de configuration.
- **Caravanes étrangères** (#267, 7.4). Pendant les jours de jeu d'une caravane de sa cité, la demande des PNJ du bien de la caravane est relevée de son ampleur, comme pour une fête, budget du tick compris.
  Plusieurs caravanes du même bien ne s'ajoutent pas : seule la plus forte compte.
  Décision : la hausse d'une caravane s'ajoute à celle des fêtes du même bien (fêtes bornées ensemble par `demandBoostBps`, lui-même au plus 10 000, caravane par son ampleur, au plus 10 000).
  Quand les deux se cumulent au plus fort, la demande au prix de référence va donc jusqu'au triple du besoin (+200 %), et le budget du tick de ce bien jusqu'au triple du sien (#446), plus le report du budget non dépensé (« Budget »).
  Comme pour une fête, le besoin mesuré ne change pas, et le jour est celui du tick ; une caravane est une demande de plus, que la bourse des PNJ paie si l'offre suit et si elle le peut.
- **Événements.** Chaque achat des PNJ émet un événement de domaine `TradeExecuted`, le même qu'un échange entre joueurs, sans ordre d'achat (`buyOrderId` nul) et sans commande : il est écrit dans la transaction du tick, donc jamais pour un tick annulé ou simulé à blanc.

**Prix de réserve des PNJ.** Les PNJ n'achètent pas un bien au-delà d'un multiple de son prix de référence (paramètre du back-office, 3 au départ).
 Le budget borne la dépense totale ; le prix de réserve empêche qu'un vendeur seul capte ce budget avec une poignée d'unités à prix démesuré.
 Le revenu initial de chaque classe vaut 125 % de la dépense de référence de son panier ;
 un site accumule au plus trois jours de production.

**Paniers des classes aisées (#713).** Les thètes gardent le panier de la phase 2 : le peuple achète le prix (4.3).
Les zeugites, les hippeis et les pentacosiomédimnes y ajoutent les dix-sept biens finis de #710 et #711, en confort et en luxe, sans besoin vital nouveau.

| Classe | Confort | Luxe | Revenu (avant) | Part publique |
| --- | --- | --- | ---: | ---: |
| Zeugites | Galettes d'orge, poisson salé, gâteaux de figues, lampes, bougies, sandales, outils, vêtements | | 84 (73) | 8 690 |
| Hippeis | Poisson salé, gâteaux de figues, bougies, lampes, sandales, vêtements, garum | Céramique peinte, parfums, meubles, armes | 107 (82) | 7 663 |
| Pentacosiomédimnes | Bougies, garum | Vêtements, céramique peinte, parfums, bijoux, meubles, statues, mosaïques, armes, voiles | 188 (120) | 6 382 |

Le panier de la phase 2 de chaque classe ne change pas : besoins vitaux, mesure de la couverture et panier de l'indice des prix (5.5) restent ceux d'avant.
Les quantités sont dans la configuration ; un test vérifie que les PNJ des douze cités, à leur population initiale, demandent chaque jour au prix de référence au moins l'extrant d'un jour d'un atelier de chaque bien nouveau.
Le revenu d'une classe aisée suit son panier : 125 % de sa dépense de référence, arrondi à l'obole supérieure.
Décision (#713) : le revenu public d'un jour de chaque classe reste celui d'avant ses biens nouveaux.
Sa part publique (5.5) est celle qui rend le revenu d'avant, arrondie au point inférieur ; les thètes gardent 10 000 points.
Raison : avec 10 000 points, le revenu public créerait environ 10 % de monnaie de plus chaque jour, alors que les bancs ne vendent aucun de ces biens, et la masse du banc à quatre cités approcherait sa borne de 200 %.
Les achats de ces biens sont payés par la bourse de la cité, que remplissent le revenu public, les salaires et l'hébergement (5.5).
Limite connue : une bourse que ces achats vident réduit le budget de chaque bien de la cité, besoins vitaux compris (« Budget » plus haut) ; le calibrage des ateliers qui font ces biens, et dont les salaires vont à la bourse, en jugera.

## 5.3 Les marchés

- **Agora** : un carnet d'ordres par cité et par bien (ordres à cours limité, exécution immédiate, historique des prix en chandeliers). Taxe de marché fixée par la cité.
  L'écran Agora affiche une cité à la fois : la cité d'origine de la maison par défaut, ou une autre cité où elle a un stock ou un site (vues `my_inventories` et `my_sites`).
  Carnet, historique des prix et ordres en attente suivent la cité choisie ; l'écran ne propose pas d'ordre dans une cité où la maison n'a rien.
  Décision (#1095) : la commande `market.placeOrder`, elle, accepte un ordre dans toute cité du monde de la maison ; #672 ne mettait hors périmètre que l'écran.
  Une vente n'y porte que sur le stock libre de la maison dans cette cité, et un achat y laisse le bien, que seuls la flotte et les caravanes déplacent (4.6) : un ordre à distance ne transporte rien.
  Raison : refuser cet ordre ajouterait à la commande et aux intendants une règle de présence, sans rien ôter au transport ni au négoce entre cités.
  Dans la première version : un ordre s'exécute à son arrivée contre le côté opposé du carnet, du mieux placé au moins bien placé (la vente la moins chère pour un achat, l'achat le plus offrant pour une vente), puis par ancienneté à prix égal ;
  chaque échange se fait au prix de l'ordre qui attendait. Le reste attend dans le carnet.
  Un ordre de vente réserve le stock qu'il propose (ce stock ne peut plus sortir par un autre chemin tant que l'ordre est ouvert).
  Un ordre d'achat qui attend met son prix sous séquestre : prix limite × reste quitte la trésorerie de la maison pour son compte de séquestre, qui paie le vendeur à chaque exécution ;
  la base garantit que ce compte retient exactement la somme des restes à payer des achats ouverts de la maison, et qu'il ne paie que les échanges de cette maison ou sa propre trésorerie (12).
  Un achat ne dépense jamais plus que la trésorerie : il s'exécute pour la part qu'elle peut payer, de la vente la moins chère à la plus chère ;
  son reste n'attend que si la trésorerie, une fois les échanges payés, peut en retenir le prix en entier, sinon il est annulé et l'achat le signale.
  Il n'est refusé que si rien n'est possible : pas une unité payable, ni de quoi retenir le prix d'un ordre en attente.
  Un ordre ouvert s'annule par sa maison : ce qui a déjà été servi reste acquis, le reste quitte le carnet, le stock qu'une vente réservait est libéré et la monnaie qu'un achat retenait revient à la trésorerie.
  Une suspension ou une exclusion n'empêche pas cette annulation, et une exclusion validée annule elle-même tous les ordres ouverts du compte (15.4, #528).
  Une maison n'échange pas avec elle-même : son ordre ignore ses propres ordres du côté opposé, même mieux placés, et peut donc attendre à côté d'eux à un prix qui les croise.
  Les autres joueurs ne voient du carnet que la quantité par côté et par niveau de prix, jamais l'identité des maisons.
  Taxe de marché : chaque échange, entre joueurs comme avec les PNJ, prélève sur le vendeur une taxe proportionnelle à son montant brut (prix × quantité), dans la même écriture que le paiement ;
  l'acheteur paie le brut, le vendeur reçoit le net. Règlement d'un échange, tenu par la base : son écriture débite le brut, prix × quantité, en une seule ligne, du compte de l'acheteur (pour les PNJ, la bourse des PNJ de la cité du marché depuis #632, le robinet des achats des PNJ avant ;
  pour un joueur, son séquestre si son ordre attendait dans le carnet, sa trésorerie s'il arrive), et le crédite en entier, réparti entre la trésorerie du vendeur (le net), le puits de la taxe de marché du monde (la part détruite) et le trésor de la cité du marché (le reste de la taxe) ;
  une part nulle n'a pas de ligne. Un échange de 5 unités à 8 réglé par une écriture de 30 est donc refusé.
  La base ne lit pas la configuration : le taux appliqué, lui, est vérifié par la commande, qui calcule la taxe.
  Elle ne borne pas non plus la part détruite ni celle du trésor (décision du ticket 205) : sans le taux ni la part de la configuration, la seule borne d'un échange est que chaque part est positive ou nulle et que leur somme est le brut, ce que le règlement impose déjà (« part détruite ≤ taxe » n'ajoute rien : la taxe est cette somme).
  Vérifier que les échanges d'une même transaction ont des parts compatibles avec un même taux et une même part demanderait à la base de reconnaître la transaction et de supposer qu'elle n'applique qu'une version de configuration, pour un contrôle qui n'attraperait pas l'erreur la plus probable, un taux faux appliqué à tous les échanges.
  Une erreur de répartition déplace de la monnaie entre le vendeur, le puits et la cité sans en créer ;
  elle est exclue par le calcul de la taxe (`packages/sim`, testé par propriétés) et par les tests de la commande et du tick.
  Deux paramètres du back-office, en points de base (1 pour 10 000) : le taux, borné à 50 %, et la part de la taxe qui est détruite, le reste allant au trésor de la cité (5.6).
  Ce taux est celui du monde : une cité le remplace sur son agora par un décret appliqué (5.6, 6.3), et chaque échange est taxé au taux de la cité du marché ; la part détruite reste celle du monde.
  Arrondi à l'obole, par échange et toujours vers le haut : taxe = ⌈brut × taux⌉, part détruite = ⌈taxe × part⌉, trésor = taxe − part détruite, net = brut − taxe.
  L'arrondi ne joue donc jamais en faveur de la monnaie en circulation, et découper une vente en petits ordres ne fait jamais payer moins (arrondie vers le bas, la taxe d'un échange de moins de 1 ÷ taux oboles serait nulle).
  En contrepartie, un échange paie au plus une obole de plus que le taux exact : une vente servie en plusieurs échanges peut rapporter quelques oboles de moins que le net annoncé pour un échange unique.
  Un taux nul ne prélève rien ; une version de configuration publiée avant la taxe se lit avec un taux nul.
  La revente d'un bien immobilier entre maisons (#257, 4.5) paie la même taxe, à la cité du bien, par le même calcul et la même répartition, dans son écriture `property.sale`.
  Le taux et la part détruite sont des règles du jeu publiques : les joueurs connectés les lisent (vue `market_rules`), rien d'autre de la configuration du marché ne l'est.
  Le taux en vigueur de chaque cité (5.6) se lit dans la vue `city_rates`, une ligne par cité, et la feuille de vente annonce le net au taux de la cité du marché, avec la part détruite du monde ; sans taux de la cité lisible, il n'annonce rien plutôt que le taux du monde.
  Décision (ticket 262, qui demandait ce taux dans `market_rules`) : une vue à part, parce que les taux sont une ligne par cité quand `market_rules` est une ligne pour tout le jeu, et que sa colonne `market_tax` rend la section de la configuration telle quelle, sans valeur calculée en base (pgTAP 019).
  Historique des prix : les échanges d'un bien dans une cité, entre joueurs comme avec les PNJ, sont résumés par période en chandeliers (table `price_candles`) : ouverture (prix du premier échange de la période), plus haut, plus bas, clôture (prix du dernier), volume (unités échangées) et montant (somme des prix × quantités, brut, avant taxe de marché).
  Une période est l'intervalle [début, début + durée), son début étant un multiple de la durée depuis l'époque Unix, en temps universel ;
  une période sans échange n'a pas de chandelier. La durée est un paramètre du back-office (`priceHistory.candleMinutes`, d'une minute à une journée ;
  une heure pour une version de configuration publiée avant l'historique) et chaque chandelier porte la sienne : en changer ouvre une nouvelle série à côté de l'ancienne, sans la réécrire.
  L'ouverture et la clôture suivent l'ordre d'exécution des échanges, qui départage ceux d'une même transaction.
  Une étape du tick, après les achats des PNJ, remplit les chandeliers de chaque monde : elle relit les échanges depuis le début de la période qui précède le dernier chandelier de la série, recalcule en entier chaque chandelier concerné et remplace la ligne de même clé, si bien que rejouer un tick ne double rien.
  Elle relit la période précédente parce qu'un échange est daté du début de sa transaction et peut être validé après le calcul de sa période ;
  un échange validé plus tard encore n'est pas rattrapé. Une série vide (monde neuf, durée changée) est reconstruite depuis le premier échange.
  Le rang d'exécution d'un échange est donné par la base, unique, et le service de jeu ne choisit ni ce rang ni la date d'un échange.
  La base refuse un chandelier incohérent (période mal alignée, prix hors de l'intervalle plus bas – plus haut, volume nul, montant hors de plus bas × volume – plus haut × volume).
  C'est un agrégat des échanges, recalculable, dont ni la monnaie ni les stocks ne dépendent : le moteur le remplit et en recalcule les valeurs, sans jamais en supprimer.
  L'historique est une donnée publique du marché, comme le carnet agrégé : tout joueur connecté lit celui de toutes les cités de son monde (vue `price_candles`), sans identité de maison ni d'ordre ;
  un visiteur anonyme ne lit rien. La durée des chandeliers et la fenêtre du prix observé sont des règles publiques, lues par les joueurs connectés avec la taxe (vue `market_rules`, section `priceHistory` de la version en vigueur).
  Affichage de l'historique : l'écran montre la série en cours, c'est-à-dire les chandeliers dont la durée est celle de la configuration en vigueur.
  Après un changement de durée, l'ancienne série reste en base et recouvre la nouvelle dans le temps ;
  rien dans les chandeliers ne dit laquelle est en cours, le client lit donc la durée dans `market_rules` et n'affiche que cette série.
  Le dernier prix est la clôture du chandelier le plus récent de la série.
  Le graphique trace les chandeliers sur une échelle verticale logarithmique, du plus bas au plus haut de ceux qu'il montre : un doublement de prix occupe partout la même hauteur, et un échange à un prix aberrant n'écrase pas les autres.
  La variation sur 24 heures compare ce dernier prix à la clôture du dernier chandelier entièrement clos 24 heures avant l'instant de lecture (début de période ≤ instant − 24 h − durée) : (dernier prix − prix de comparaison) ÷ prix de comparaison, arrondie au millième.
  Si rien ne s'est échangé depuis plus de 24 heures, ce chandelier est le dernier lui-même et la variation est nulle ;
  sans chandelier aussi ancien parmi ceux que l'écran a lus, elle est annoncée inconnue, jamais nulle.
  L'instant de lecture est l'heure du navigateur : une horloge mal réglée déplace la coupure des 24 heures, donc le chandelier de comparaison ;
  l'indication est approximative et ne règle rien du jeu. Le prix moyen observé du marché est affiché selon son âge, jugé de la même façon : si l'instant de lecture − `observed_at` ≤ `window_seconds` (bord compris), il est annoncé « sur N h », N étant la durée de sa fenêtre ;
  sinon c'est un prix passé, donné avec sa date. Dans les deux cas la fenêtre annoncée se terminait à `observed_at`, pas à l'instant de lecture.
  Sans ligne pour ce marché, rien n'est affiché ; une ligne illisible donne l'alerte de lecture.
  L'instant de lecture étant l'heure du navigateur, une horloge en avance présente comme passé le prix d'un marché actif ;
  une horloge en retard, ou un `observed_at` postérieur à l'instant de lecture, fait annoncer « sur N h » un prix périmé.
  Prix de référence observé : pour chaque bien d'une cité, le prix moyen des échanges récents, pondéré par les volumes (somme des montants ÷ somme des unités des chandeliers retenus), arrondi à l'obole la plus proche, la demi-obole vers le haut.
  La fenêtre a pour durée `priceHistory.referenceWindowHours` (paramètre du back-office, d'une heure à trente jours ;
  24 heures pour une version de configuration publiée avant lui) et se termine à l'instant de jeu T du tick qui calcule.
  Un chandelier de la série en cours (durée `candleMinutes` de la même version) est retenu en entier si sa période commence à T − durée ou après, période en cours comprise ;
  un chandelier commencé avant est écarté en entier, si bien que la fenêtre réelle peut être plus courte d'au plus une période.
  La fenêtre dure donc au moins un chandelier : une configuration où `referenceWindowHours` × 60 est inférieur à `candleMinutes` est refusée.
  Un tick joué en retard date de T un prix qui peut inclure des échanges postérieurs à T, puisqu'il lit les chandeliers tels qu'ils sont au moment où il est joué.
  Une étape du tick, après celle des chandeliers, recalcule ainsi le prix observé de chaque marché et remplace sa ligne.
  Rien du jeu ne se règle sur ce prix : ni la demande, ni le budget, ni le prix de réserve des PNJ ne le lisent.
  Il sert à l'affichage et au tableau de bord économique ; les PNJ, eux, achètent selon le prix de référence de la configuration, qui reste caché.
  Décision (#1093) : la fortune (4.1), donc la jauge d'Hybris et le Gini, ne le lit pas non plus, ni la désignation et le dû des liturgies, réglés sur la fortune liquide (6.4).
  La fortune vaut stocks et cargaisons au prix de référence de la configuration en vigueur : un seul échange d'une unité entre deux maisons complices fixait ce prix et déplaçait la fortune d'une maison tierce.
  Une ligne par marché (table `observed_prices` : prix, unités sur lesquelles il s'appuie, durée de la fenêtre, instant du calcul), dont le moteur remplace les valeurs ;
  un marché sans échange récent garde son dernier prix observé, daté.
  Donnée publique comme l'historique : tout joueur connecté la lit (vue `observed_prices`), un visiteur anonyme ne lit rien.
- **Contrats** : livraison à terme entre joueurs, avec quantité, qualité minimale, prix, échéance et pénalité. Le défaut coûte de la Timè.
- **Enchères** : concessions minières, parcelles, biens saisis, charges publiques affermées.
- **Appels d'offres** : la cité achète pour ses grands travaux et ses fêtes.
- **Marché du travail et marché du fret** : mêmes mécaniques de carnet d'ordres.

## 5.4 La finance

- **Banque de joueur** (trapeza) : collecte de dépôts rémunérés, prêts à taux libre avec garantie (parcelle, navire, stock), ratio de réserve minimal imposé. Une ruée sur les dépôts est possible.
  Fondation (#726) : une maison de joueur fonde au plus une banque, dans la cité de sa citoyenneté, sous un nom unique dans son monde (règle du nom d'une maison).
  Sa monnaie est un compte du grand livre à part, son coffre, que la base ouvre à la fondation ; la masse monétaire le compte comme une trésorerie (5.5).
  Paramètres du back-office (`banks`) : le droit de fondation (`charterFeeOboles`), le capital minimal (`minCapitalOboles`), le ratio de réserve en points de base des dépôts (`reserveRatioBps`) et les bornes des taux de dépôt et de prêt (`depositRateBps`, `loanRateBps`).
  Décision (paramètres neutres) : la configuration initiale ne portait pas de section `banks`, et aucune banque ne se fondait (`BANKS_CLOSED`) tant que les administrateurs ne l'ouvraient pas.
  Depuis #764, la configuration initiale l'ouvre : droit, capital minimal, ratio de réserve et bornes des taux sont ceux de « Calibrage de la phase 3 » (5.5).
  La commande `bank.found` porte le nom, le capital et le droit que le joueur a vu (`bank_rules`) : un autre droit est refusé (`FEE_CHANGED`), comme un capital sous le minimum, une trésorerie qui ne couvre pas droit et capital, une seconde banque ou un nom pris.
  Le nom d'une banque est un texte public, filtré comme un nom de maison (#1102) : un terme interdit est refusé (`MESSAGE_REJECTED`), comme un compte réduit au silence (`SILENCED`, 6.6), avant tout paiement.
  Le nom refusé n'est pas gardé au journal des commandes, comme celui d'une ligue (6.5, #1419) ; le reste de l'entrée (capital, droit) y reste (15.4).
  Le droit est détruit par le puits `sink_bank_charter` (écriture `bank.charter`), le capital passe de la trésorerie au coffre (écriture `bank.capital_in`), en une transaction.
  Les taux affichés d'une banque fondée sont les bornes basses du monde ; `bank.setRates` les change.
  Réserve exigée (`bankRequiredReserve`, `packages/sim`) : le plus grand du capital minimal et de la part `reserveRatioBps` des dépôts que la banque doit, intérêts compris, arrondie à l'obole supérieure.
  Décision (ambiguïté de 5.4) : le capital minimal est aussi le plancher de la réserve, sans quoi le banquier retirerait son capital dès la fondation.
  La commande `bank.moveCapital` verse au coffre (`in`) ou en retire (`out`) du capital, par une écriture `bank.capital_in` ou `bank.capital_out` ; un retrait ne prend que ce qui excède la réserve exigée de la configuration en vigueur (`RESERVE_SHORT`), si bien qu'un capital minimal relevé bloque les retraits sans vider aucun coffre.
  Depuis #1402, un retrait ne dépasse pas non plus les fonds propres de la banque (`EQUITY_SHORT`, `bankFreeCapital`) : son coffre et le principal encore dû de ses prêts en cours, moins les dépôts qu'elle doit, intérêts crédités compris.
  Le retrait de capital ne prend donc jamais la monnaie des déposants, même au-dessus de la réserve : il ne sort que le capital versé et ce que la banque a gagné.
  Décision (#1402, option la plus prudente pour les déposants) : un prêt compte pour son principal restant, sans ses intérêts, que la banque n'a pas encore gagnés ; un prêt en défaut (maritime, #731) ou soldé ne compte pas.
  La base refuse elle aussi, au nom du service, toute ligne `bank.capital_out` qui passerait ces fonds propres sous zéro, à son insertion et à la validation (`bank_capital_within_equity`, 12) ; la réserve, qui dépend de la configuration, reste bornée par la commande et par le moteur.
  Couverture (#1402) : un déposant lit, pour chaque banque où il garde un dépôt non vide, le coffre rapporté aux dépôts qu'elle doit, en points de base, arrondi à l'inférieur et borné à 100 % (`my_deposits.coverage_bps`) ; sous 100 %, une ruée ne serait pas couverte.
  Décision (#1402) : la couverture est bornée à 100 % pour ne rien apprendre au déposant du capital du banquier, et ni le coffre, ni les dépôts dus, ni les prêts ne se lisent hors de `my_bank` ; un dépôt d'une obole suffit à la lire, ce qui la rend publique en pratique.
  Aucun paramètre nouveau : fonds propres et couverture n'ont rien à régler, et `reserveRatioBps` reste le levier de la part gardée au coffre.
  Limite connue (#1402) : sous 100 %, un déposant peut estimer le coffre et le total des dépôts, en déposant ou en retirant un montant connu entre deux lectures de la couverture et en résolvant les deux rapports ; au-dessus, il n'apprend rien de plus que « couvert ».
  Sans section `banks`, `bank.moveCapital` est refusée elle aussi (`BANKS_CLOSED`) : le capital reste au coffre, qui compte toujours dans la fortune.
  Événements de domaine : `BankFounded` à la fondation, `BankCapitalMoved` à chaque mouvement de capital.
  Dépôts (#727) : une maison de joueur dépose dans une banque de son monde, de toute cité, sauf la sienne (`OWN_BANK`), où elle verse du capital.
  Un dépôt passe de la trésorerie du déposant au coffre (écriture `bank.deposit`) ; sa créance, son dépôt, est tenue en table, en oboles, et n'est pas de la monnaie de plus.
  La commande `bank.deposit` porte la banque, le montant et le taux de dépôt que le joueur a vu (`banks`) : un autre taux est refusé (`RATE_CHANGED`), comme une banque inconnue ou un montant au-delà de la trésorerie ; sans section `banks`, elle est refusée (`BANKS_CLOSED`).
  La commande `bank.withdraw` (banque, montant) reprend du coffre (écriture `bank.withdraw`) ce que le solde du dépôt (`ABOVE_BALANCE`) et le coffre (`VAULT_SHORT`) couvrent.
  Décision (#727) : la réserve exigée borne les prêts et les retraits de capital du banquier, jamais les retraits des déposants ; un retrait que le coffre ne couvre pas est refusé, ce qui rend la ruée possible.
  Décision (#727) : un déposant retire même sans section `banks` : fermer les banques ne gèle aucune créance.
  Un dépôt soldé reste, à zéro, et se remplit de nouveau ; une maison n'a qu'un dépôt par banque.
  Intérêt (#727) : à chaque clôture, avant l'entretien, chaque dépôt non vide gagne l'intérêt du jour de son solde au taux de dépôt affiché à l'instant de la clôture, solde × taux annuel (points de base) ÷ (10 000 × 365), arrondi à l'obole inférieure (`bankDepositInterest`, que la base vérifie) ; un intérêt nul ne s'écrit pas.
  Décision (#727) : l'intérêt s'ajoute à la créance, sans écriture au grand livre : la dette de la banque grossit, pas la masse monétaire ; ajouté chaque jour, il se compose.
  La base n'admet qu'un intérêt par dépôt et par jour de jeu, dans la transaction qui enregistre la clôture de ce jour : une clôture rejouée ne crédite rien deux fois.
  Décision (ambiguïté de 5.4) : l'intérêt porte sur le solde au moment où la clôture s'exécute, si bien qu'un dépôt versé juste avant la clôture gagne un jour entier.
  Décision (#1100) : de même, l'intérêt porte sur le taux affiché à l'instant de la clôture, même baissé juste avant elle ; le taux de dépôt est celui d'un dépôt à vue, que le déposant lit à tout moment, et il retire son dépôt quand il veut, dans la limite du coffre.
  Décision (#1100, révisée par #1402) : la réserve exigée est la part des dépôts que la base garde au coffre ; au-delà, le banquier en dispose par un prêt, même à une maison complice sur une garantie sans valeur, dont la saisie fait alors une perte des déposants.
  Il n'en dispose plus par un retrait de capital (#1402) : le prêt complice lui coûte au moins un défaut public, de la Timè et une seconde maison, le retrait ne lui coûtait rien.
  Refuser le prêt complice demanderait de juger la valeur d'une garantie, que l'offre ne juge pas (#728) : ce risque reste accepté, un dépôt est un risque pris sur la parole du banquier, comme dans une économie tenue par les joueurs (1, pilier 1), et la ruée reste possible.
  Le levier est la configuration : `reserveRatioBps` règle la part gardée, et une version sans section `banks` arrête retraits de capital et prêts sans geler aucun dépôt.
  La garantie des dépôts attend (plus bas, « Défaut »).
  La commande `bank.setRates` (taux de dépôt, taux de prêt) change les taux que la banque de la maison affiche, dans les bornes de la configuration en vigueur (`RATE_OUT_OF_BOUNDS`) ; sans section `banks`, elle est refusée.
  Des bornes resserrées par une version nouvelle refusent un taux hors d'elles, sans changer celui qui est déjà affiché, que les dépôts et l'intérêt gardent.
  Dépôts, retraits, changements de taux et intérêt de la clôture se suivent sous le verrou de l'agora du monde : un dépôt qui croise un changement de taux relit le taux et répond `RATE_CHANGED`.
  Événements de domaine : `BankDeposited`, `BankWithdrawn`, `BankRatesSet` et, à la clôture, `BankInterestCredited`.
  Prêts gagés (#728) : le banquier offre à une maison de joueur de son monde, qui n'est pas la sienne, un prêt (principal, taux, durée, garantie), qu'elle accepte ; le principal passe du coffre à sa trésorerie.
  Décision (ambiguïté de 5.4) : la garantie de cette phase est un stock de l'emprunteur (cité, bien, quantité) ou l'un de ses logements ; les parcelles n'existent pas, et les navires, que la base ne laisse pas changer de propriétaire (12), attendent.
  Décision (#728) : le taux est libre dans les bornes `loanRateBps` du monde (`RATE_OUT_OF_BOUNDS`) ; le taux de prêt affiché par la banque n'est qu'une annonce.
  La commande `bank.offerLoan` (emprunteur, principal, taux, durée de 1 à 366 jours, garantie) ne bouge ni monnaie ni garantie ; elle est refusée sans section `banks`, sans banque, pour la maison du banquier (`OWN_HOUSE`), une maison inconnue ou PNJ (`BORROWER_NOT_FOUND`), et pour une garantie qui n'existe pas dans le monde (`COLLATERAL_NOT_FOUND`).
  Décision (#728) : l'offre ne juge pas la garantie, que seule l'acceptation vérifie, si bien qu'une offre n'apprend rien au banquier du stock ni des biens de l'emprunteur.
  Décision (#733) : l'écran du banquier offre la garantie en stock, que le banquier saisit (cité, bien, quantité) sans la lire.
  Décision (#1173) : le banquier désigne un logement en garantie dans le parc public de sa cité (`city_properties` : cité, taille, numéro, et s'il est encore à vendre par la cité), qui ne nomme aucun propriétaire ; l'acceptation vérifie qu'il est à l'emprunteur et libre.
  Il n'y faut ni lecture ni commande nouvelle : l'offre accepte un logement de ce monde à qui qu'il soit (#728), et répond de même pour un logement de l'emprunteur, d'une autre maison ou de la cité.
  L'emprunteur désigne son logement au banquier hors de l'offre, par exemple dans un message (6), comme il lui dirait le stock qu'il gage.
  Décision (#1173, option la plus simple) : une demande de prêt publiée par l'emprunteur, qui nommerait sa garantie, demanderait une table, des commandes et leurs lectures ; elle attend un besoin de jeu.
  Limite connue : une offre qui nomme le logement d'un autre reste ouverte sans que le banquier sache pourquoi, jusqu'à ce qu'il la retire ; il n'apprend qu'à l'acceptation que le logement était à l'emprunteur.
  Depuis #1147, il offre aussi la garantie en voyage, sur un navire de l'emprunteur prêt à partir du port de sa banque (10, écran 10).
  La commande `bank.withdrawOffer` (offre) retire une offre encore ouverte de la banque de la maison (`OFFER_CLOSED` sinon), même sans section `banks`.
  La commande `loan.acceptOffer` porte l'offre et les conditions que l'emprunteur a vues (`my_loan_offers`) : d'autres conditions sont refusées (`TERMS_CHANGED`), comme une offre fermée ou d'une autre maison, une maison sous une marque de déshonneur (`DISHONORED`) ou l'absence de section `banks`.
  Elle est refusée aussi si le coffre moins le principal passerait sous la réserve exigée de la configuration en vigueur (`RESERVE_SHORT`, `bankLendable`), ou si la garantie n'est plus libre (`COLLATERAL_NOT_FREE`) : stock libre de la maison dans sa cité qui ne la couvre pas, logement d'une autre maison, offert à la vente ou à la location, ou déjà gagé.
  Décision (#729) : un logement loué à la maison de la banque ne garantit pas ses prêts, puisque saisi, elle se louerait son propre bien (`COLLATERAL_NOT_FREE`).
  L'intérêt est celui du temple, simple et fixé à l'acceptation (`loanInterest`), et l'échéance la clôture `termDays` jours après ; le prêt est une ligne de `loans` au prêteur `bank` (12), décaissée par une écriture `bank.loan_disburse`.
  Une garantie bloquée ne sort par aucun chemin : un stock gagé est retenu sur le stock de l'emprunteur dans sa cité comme ce que réserve une vente en attente, si bien qu'il ne se vend, ne s'embarque, ne s'offre ni ne se consomme ; un logement gagé ne s'offre ni à la vente ni à la location (`PROPERTY_PLEDGED`, 4.5).
  Au solde du prêt, par un remboursement ou par la clôture, la garantie se libère.
  Décision (#728) : un bien dont du stock est gagé ne se retire pas de la configuration tant que son gage n'est pas libéré ; son rachat par Olympe est refusé (`GOOD_PLEDGED`, 5.1).
  Échéance : l'étape de #725 prélève aussi les prêts de banque échus, intérêts d'abord, pour le coffre (écriture `bank.loan_collect`), dans l'ordre des prêts de la maison.
  Défaut et saisie (#729) : un prêt de banque que le prélèvement de son échéance ne solde pas passe en défaut par la saisie de sa garantie, dans la même clôture.
  Décision (#729) : sans enchères dans cette phase, la garantie saisie passe à la maison de la banque et solde le prêt, quelle que soit sa valeur ; son reste dû est remis (`written_off`), puisque la banque a pris le risque de sa garantie.
  Un stock gagé passe, par le journal des stocks, au stock de la maison de la banque dans la même cité ; les réservations des ventes en attente et des autres gages de l'emprunteur restent.
  Un logement gagé passe à la maison de la banque avec son bail en cours, dont elle devient le bailleur et touche les loyers dès la clôture suivante (4.5).
  La maison perd la Timè `defaultHonorLoss` (motif `loan_defaulted`) et porte la marque de déshonneur, qui court `dishonorDays` jours après la saisie, jour du solde du prêt.
  Décision (#729) : une saisie ne prend jamais la trésorerie au-delà du prélèvement de l'échéance, qui l'a vidée ; un prêt de banque ne passe en défaut qu'avec sa saisie, sauf un prêt maritime (#731), qui n'a rien à saisir.
  Une clôture rejouée ne saisit rien deux fois : une saisie par prêt, validée avec la clôture de son jour.
  Décision (#1100) : avant de prélever, la clôture verrouille les sites de l'emprunteur et de la maison de la banque de chaque prêt gagé échu, dans l'ordre de l'entretien, comme l'incendie d'entrepôt (7.2) : une récolte, qui verrouille son site puis ses stocks, ne s'interbloque pas avec le solde ou la saisie qui touche le stock gagé.
  La fortune compte le reste dû d'un prêt pour la maison de la banque et le déduit pour l'emprunteur : le prêt compte une fois de chaque côté.
  Acceptation, retrait, remboursement et prélèvement se suivent sous le verrou de l'agora : une offre acceptée et retirée à la fois ne l'est qu'une fois, et deux prêts qui dépassent ensemble la réserve ou le même stock ne passent pas tous deux.
  Événements de domaine : `LoanOffered`, `LoanOfferWithdrawn` et `LoanOfferAccepted` (avec le voyage d'un prêt maritime, #731) ; `LoanRepaid` et `LoanCollected` comme pour le temple ; au défaut, `LoanDefaulted` (prêteur `bank`) puis `CollateralSeized` (#729 : le prêt, la banque, les deux maisons, la garantie et le reste dû remis).
- **Prêt maritime** : prêt à taux élevé remboursé seulement si le navire arrive. C'est l'assurance du jeu, et elle est historique.
  Première version (#731) : un prêt de banque (#728) dont la garantie est un voyage, un navire de l'emprunteur et une route (cité de départ, cité d'arrivée).
  La commande `bank.offerLoan` l'offre comme un prêt gagé ; elle est refusée (`COLLATERAL_NOT_FOUND`) pour un navire qui n'est pas à l'emprunteur ou deux cités qu'aucune route de la configuration en vigueur ne relie.
  Décision (#1147, relecture) : le banquier finance un départ depuis son port.
  Pour nommer ce navire, il lit (`bank_borrower_ships`) les navires des autres maisons de joueurs qui pourraient en partir : à quai dans la cité de sa banque, armés, d'une classe qui porte une cargaison dans la configuration en vigueur (pas de galère) et engagés dans aucun conflit en cours.
  Il en lit l'identifiant, la maison, la classe et cette cité, rien d'autre : ni les navires en mer ou dans un autre port, ni les voyages.
  Limite connue : des lectures répétées lui montrent quand un navire paraît dans cette liste ou en sort, donc à peu près quand il arrive à son port ou en part, sans dire où il va ni d'où il vient ; une sortie de liste ne distingue pas un départ d'un désarmement ou d'un engagement.
  La commande ne l'exige pas : elle accepte toujours un navire de l'emprunteur et une route quelconques (#731), l'écran seul part du port de la banque.
  Un navire ne change jamais de maison (4.6) et son identifiant n'est lu que par sa maison et le banquier de son port : le refus `COLLATERAL_NOT_FOUND` d'un navire qui n'est pas à l'emprunteur n'apprend au banquier que la maison d'un navire qu'il a déjà lu.
  Décision (#731, ambiguïté du ticket) : l'offre s'accepte par le départ qu'elle garantit, et non par `loan.acceptOffer`, qui la refuse (`ACCEPTED_AT_DEPARTURE`) ; il n'y a pas d'état « acceptée sans principal versé », qui laisserait une offre engagée sans navire parti.
  `voyage.depart` porte l'offre et les conditions vues (`bottomryLoan` : offre, principal, taux, durée) ; dans sa transaction, le voyage part, le principal passe du coffre à la trésorerie (écriture `bank.loan_disburse`), et le prêt naît, qui nomme son voyage (`loans.voyage_id`, un prêt au plus par voyage), puis le départ est payé.
  Décision (#731) : le principal compte pour payer le départ, provisions et droit de port compris ; c'est l'usage historique du prêt maritime.
  Le départ est refusé, sans rien payer ni faire partir, pour une offre inconnue ou d'une autre maison (`LOAN_OFFER_NOT_FOUND`), fermée (`LOAN_OFFER_CLOSED`), d'autres conditions (`LOAN_TERMS_CHANGED`), une garantie qui n'est pas ce voyage, autre navire ou autre route (`LOAN_NOT_FOR_VOYAGE`), sans section `banks`, sous une marque de déshonneur, ou si le coffre passerait sous la réserve exigée (`RESERVE_SHORT`).
  La base vérifie que le prêt nomme le voyage de son offre, parti dans la même transaction et encore en mer ; aucun stock ni bien de l'emprunteur n'est bloqué.
  La prime est l'intérêt simple de l'offre (`loanInterest`), fixé au départ ; l'échéance est la clôture `termDays` jours après, comme pour tout prêt de banque.
  Arrivée : le tick qui décharge le voyage prend sur la trésorerie de l'emprunteur, hors séquestre, ce qu'elle couvre du reste dû, intérêts d'abord, pour le coffre (écriture `bank.loan_repay`, événement `LoanRepaid`), une fois par voyage.
  L'écriture nomme le prêt et le voyage, et la base n'en admet qu'une par prêt et par voyage (`ledger_entries_bottomry_arrival_once`).
  L'étape règle tout prêt en cours d'un voyage arrivé que l'arrivée n'a pas encore réglé, pas seulement ceux du tick : un voyage déchargé par un moteur sans elle (déploiement en cours) l'est au premier tick qui l'a.
  D'ici là, la clôture ne prélève ni ne met en défaut un prêt dont la cargaison est perdue, et la base refuse ce défaut.
  La clôture verrouille la Timè de l'emprunteur d'un prêt maritime échu même en mer, avant l'agora : un voyage arrivé entre-temps ne l'oblige pas à la prendre après.
  Ce qui manque suit l'échéance et le défaut du temple (#725) : la clôture le prélève à partir de l'échéance et le fait passer en défaut (Timè perdue, marque de déshonneur), sans garantie à saisir ; la base refuse la saisie d'un prêt maritime.
  Tant que le voyage est en mer, la clôture ne le prélève pas et il ne passe pas en défaut, même échu ; la base le refuse aussi.
  Cargaison perdue en mer (#730) : à l'arrivée, le prêt s'éteint sans paiement (`loan_cancellations`), son reste dû remis (`written_off`) sans jour de défaut ni marque ; la banque perd ce qui restait du principal, et l'événement `BottomryLoanCancelled` le dit, après `CargoLostAtSea`.
  Aucune monnaie ne se crée ni ne se détruit : le principal reste à l'emprunteur.
  Le banquier lit, pour chaque prêt de sa banque (`my_bank_loans`, #1147), le voyage d'un prêt maritime, son navire, sa cité d'arrivée, l'arrivée du voyage et l'instant de son annulation : une annulation s'y distingue d'un remboursement.
  Décision (#731) : un navire sur lest, qui n'a rien à perdre, et un voyage perdu à Némésis (7.2), dont la cargaison ne périt pas en mer, n'éteignent pas le prêt.
  Un remboursement par `loan.repay` pendant le voyage reste acquis ; une perte éteint alors ce qui reste.
  Limite connue : l'offre ne lie pas la cargaison, si bien qu'un emprunteur peut emprunter beaucoup sur un voyage peu chargé ; le banquier le règle par le taux, la durée et le principal qu'il offre.
  Limite connue : l'offre ne lie pas non plus le risque de perte, que le banquier ne voit pas ; il est fixé au départ et peut avoir monté depuis l'offre (tempête en cours, route plus risquée dans une version nouvelle de la configuration, escorte absente).
- **Trésor du temple** : prêteur PNJ au taux directeur, plafonné par la Timè. Levier de politique monétaire des administrateurs.
  Dans la première version (#724), un prêt du temple porte un intérêt simple, fixé à l'emprunt pour toute sa durée : principal × taux directeur annuel (points de base) × jours ÷ (10 000 × 365), arrondi à l'obole supérieure (`templeLoanInterest`, `packages/sim`, que la base vérifie).
  Paramètres du back-office (`templeTreasury`) : le taux directeur (`policyRateBps`), les durées admises en jours de jeu (`termDays`) et le plafond du principal par palier de Timè (`principalCaps`, paliers croissants qui ne prêtent pas moins) ; une version publiée avant eux ne prête pas.
  Décision (paramètres neutres) : plafonds nuls à l'entrée de la phase 3, si bien que le temple ne prêtait rien tant que les administrateurs ne les ouvraient pas.
  Depuis #764, la configuration initiale les ouvre : taux directeur, durées et paliers de Timè sont ceux de « Calibrage de la phase 3 » (5.5).
  Une maison emprunte au plus le plafond du plus haut palier que sa Timè atteint (`templeLoanCap`), rien sous le premier, et n'a qu'un prêt du temple à la fois, en cours ou en défaut (index unique).
  La commande `loan.borrowFromTemple` porte le principal, la durée et le taux que le joueur a vu (`temple_treasury_rules`) : un autre taux est refusé (`RATE_CHANGED`), comme une autre durée, un principal au-delà du plafond, un second prêt du temple (un prêt de banque, #728, ne compte pas) ou une maison sous une marque de déshonneur (`DISHONORED`).
  L'échéance est la clôture `termDays` jours de jeu après le jour de l'emprunt ; la base vérifie le jour de l'emprunt et l'instant de l'échéance à l'horloge de la configuration en vigueur (#725).
  Échéance (#725) : à chaque clôture à partir de l'échéance, avant l'entretien, un prêt encore dû prend sur la trésorerie de la maison, hors séquestre, ce qu'elle couvre, intérêts d'abord, par une écriture `loan.collect` (événement `LoanCollected`).
  Décision (#725) : ce que la trésorerie ne couvre pas reste dû, sans intérêt de plus, et se prélève à chaque clôture suivante ; une dette ne s'efface jamais, puisqu'elle effacerait la monnaie créée.
  La base n'admet qu'un prélèvement par prêt et par jour de jeu, dans la transaction qui enregistre la clôture de ce jour : une clôture rejouée ne prend rien deux fois.
  Un prêt non soldé par le prélèvement de son échéance passe en défaut (`defaulted`, événement `LoanDefaulted`), une fois : la maison perd la Timè `defaultHonorLoss` (motif `loan_defaulted`, rognée aux bornes de la Timè) et porte une marque de déshonneur.
  La marque dure tant qu'un prêt de la maison est en défaut, de tout prêteur, puis jusqu'à la clôture `dishonorDays` jours de jeu après le jour du solde du dernier prêt qui l'a été (`dishonorMark`).
  Elle refuse tout nouvel emprunt (`DISHONORED`) et se lit avec la Timè, publique (`house_honor` : `dishonored`, et le premier jour sans marque quand elle a une fin).
  Une version publiée avant ces paramètres ne fait rien perdre et lève la marque au solde ; la configuration initiale ne fait rien perdre et marque 28 jours.
  Décision (#725) : la durée de la marque se lit dans la version en vigueur, si bien qu'un changement de `dishonorDays` s'applique aussi aux marques en cours.
  La commande `loan.repay` (prêt, montant) paie les intérêts d'abord, puis le principal, en une écriture `loan.repay` ; elle est refusée au-delà du reste dû ou de la trésorerie, et pour le prêt d'une autre maison, qui lui est inconnu.
  Elle rembourse aussi un prêt de banque (#728), tout entier au coffre de sa banque (écriture `bank.loan_repay`), même sans section `banks`.
  Elle lit le prêt sous le verrou de l'agora, que la clôture tient pendant son prélèvement, et le verrouille : un remboursement qui croise un prélèvement en attente relit ce qui reste dû et répond par un code (`LOAN_REPAID`, `ABOVE_OUTSTANDING`, `INSUFFICIENT_FUNDS`) (#725).
  Un remboursement complet éteint le prêt, et la maison peut emprunter de nouveau.
  Événements de domaine : `LoanDisbursed` à l'emprunt, `LoanRepaid` à chaque remboursement (parts des intérêts et du principal, reste dû, état), `LoanCollected` à chaque prélèvement de la clôture et `LoanDefaulted` au défaut (reste dû, Timè perdue).
  Écran (#732) : l'emprunt et le remboursement se font dans l'écran Finances du client, qui lit le plafond, le taux et les durées dans `temple_treasury_rules`, jamais dans le code (spécification 10, écran 9).
  Un prêt soldé sans paiement, saisi ou éteint par la perte de sa cargaison, n'y disparaît pas : il se lit à part, avec son reste dû remis (`my_loans.written_off`), et la maison de la banque lit de même ce reste dans `my_bank_loans` (#1100).
- **Sociétés** (après le lancement) : une activité peut être apportée à une société dont les parts s'échangent, avec dividendes et prises de contrôle.
- **Défaut** : saisie de la garantie, vente aux enchères, marque de déshonneur temporaire. Pas de faillite définitive : une maison ruinée repart avec un bien insaisissable.
  Première version (#729) : la saisie d'un prêt de banque est décrite plus haut ; les enchères, les navires en garantie et la garantie des dépôts attendent.
  Décision (#729) : le bien insaisissable est le site de départ de la maison, qui n'est jamais une garantie (un stock ou un logement seulement) ; la saisie ne touche ni ses sites ni sa trésorerie.

## 5.5 Robinets et puits

La masse monétaire est pilotée. Le tableau de bord économique (section 15) suit chaque ligne en continu.

| Création de drachmes | Destruction de drachmes |
| --- | --- |
| Revenu public des PNJ (#632) | Entretien des bâtiments et navires |
| Prêts du Trésor du temple | Taxes de marché et droits de port (part détruite) |
| Récompenses de quêtes et de Jeux | Offrandes, liturgies et fêtes de la cité |
| Dotation de départ | Intérêts payés au Trésor du temple |
| Rachat du stock d'un bien à retirer (Olympe, 5.1) | Grands travaux et merveilles |
|  | Droit de fondation des banques (5.4, #726) |
| Dotation des maisons PNJ de secours (8.3, #715) | Acquisition de sites et achat de navires |
|  | Surplus des maisons PNJ de secours (8.3, #716) |
|  | Sanctions de Némésis : amende d'un procès (7.2, #735) |
| Achats des marchands PNJ en escale (8.1, #744) | Ventes des marchands PNJ en escale (8.1, #744) |
|  | Contributions aux conflits : mercenaires (6.5, #742) |

Salaires et hébergement versés aux PNJ (#632) : ni création ni destruction, mais un transfert des maisons à la bourse des PNJ de la cité, que la masse monétaire compte.
Les achats des PNJ aux joueurs, payés par cette bourse, sont le transfert inverse : depuis #632, ils ne créent plus de monnaie, et le robinet `faucet_npc_purchases` reste au catalogue pour l'historique, sans mouvement nouveau.
Décision (#1096) : la base admettait encore ce robinet comme payeur du règlement d'un achat des PNJ (migration 1110), et seul le moteur, qui ne l'écrit plus, tenait « sans mouvement nouveau ».
Depuis #1384, la base ne laisse débiter chaque robinet que par la liste fermée des natures d'écriture de sa mécanique, et celui-ci par aucune (12) : le service ne peut plus le débiter, pas même pour un achat des PNJ.
La liste : `faucet_starting_grant` par `house.starting_grant`, `faucet_npc_house_grant` par `npc_house.grant`, `faucet_npc_public_income` par `npc.public_income`, `faucet_temple_loans` par `loan.temple_disburse`, `faucet_good_buyback` par `admin.good_buyback`, `faucet_merchant_purchases` par `merchant.trade`, `faucet_games_rewards` par `games.reward`.
`faucet_rewards`, qu'aucune mécanique n'écrit, n'est débité par aucune nature, comme un robinet ajouté au catalogue tant qu'une migration ne lui donne pas la sienne.
Décision (#1384) : le contrôle du règlement nomme encore `faucet_npc_purchases` parmi les payeurs d'un achat des PNJ, mais seul le propriétaire de la base, que la garde ne tient pas, peut encore le débiter.
Raison : ses jeux d'essai règlent des achats des PNJ par ce robinet, sans remplir une bourse d'abord ; les en retirer ne fermerait rien de plus, le propriétaire pouvant retirer toute garde.
La base n'admet au crédit d'une bourse que ces natures d'écriture (#651) : les salaires des sites et des intendants (`upkeep.daily`, `upkeep.restart`), l'hébergement (`lodging.daily`, `lodging.restart`) et le revenu public de sa propre cité (`npc.public_income`) ; toute autre écriture qui la crédite, droit de port, revente ou taxe d'un échange, est refusée, quel que soit le rôle.
Elle vérifie aussi qui paie (#655) : salaires et hébergement ne viennent que de la trésorerie d'une maison qui a un site dans la cité de la bourse, le revenu public que de son robinet.
Une écriture de revenu public n'a que deux lignes, de son robinet à la bourse de sa cité (#1096) : il ne crédite rien d'autre.
La boucle se ferme ainsi : sans robinet ni puits, la masse d'un monde ne change pas, quels que soient les ticks et les clôtures (propriété testée dans `packages/sim/src/ledger.test.ts`).

Robinet des maisons PNJ de secours (`faucet_npc_house_grant`, #715) : il ne paie que la dotation d'une maison PNJ (8.3), une fois, à sa fondation par la clôture, au montant que la configuration fixe pour sa filière (`npcHouses`).
Il reste à part de la dotation de départ des joueurs (`faucet_starting_grant`) : le tableau de bord suit les deux séparément.
Depuis #1384, la base ne laisse débiter ce compte que par l'écriture `npc_house.grant` (12), sans en contrôler la forme ni le montant.
Une maison PNJ paie ensuite l'entretien, les salaires et l'hébergement comme toute maison ; elle n'entre dans aucun classement, fortune et Gini compris (8.3).

Puits du surplus des maisons PNJ de secours (`sink_npc_house_surplus`, #716) : chaque clôture, juste avant l'entretien, y verse la trésorerie d'une maison PNJ au-delà du plafond de sa cité (`npcHouses.<cité>.treasuryCapOboles`), par une écriture `npc_house.surplus`.
Une maison PNJ ne thésaurise donc pas et ne gonfle pas la masse ; elle paie ensuite l'entretien avec ce qui reste.
Seule sa trésorerie compte : le séquestre de ses achats en attente reste à l'agora jusqu'à leur service ou leur annulation.
Une cité que la configuration ne nomme plus n'a pas de plafond, et ses maisons PNJ ne versent rien.
Aucun robinet ne paie une maison PNJ après sa dotation : faute d'entretien, ses sites s'arrêtent comme ceux d'une autre maison.
Dissolution (#717) : une maison PNJ qui s'est retirée de tous ses sites (8.3) vend son stock au prix de référence ; une fois rien en stock ni en attente, sa trésorerie va au même puits, par une écriture `npc_house.dissolution`, et elle se dissout.
La masse ne garde rien d'une maison PNJ dissoute, ni sa dotation, ni ce que ses ventes lui ont rapporté.

Robinet du rachat (`faucet_good_buyback`, #229) : il ne paie que le rachat du stock d'un bien à retirer (5.1), au prix de référence en vigueur, et chaque obole qu'il crée a pour contrepartie une unité retirée de la circulation (extrémité `good_buyback` du journal des stocks).
Depuis #1384, la base ne laisse débiter ce robinet que par l'écriture `admin.good_buyback` (12), sans en contrôler la forme : seule la commande d'Olympe l'écrit, et le tableau de bord le suit comme les autres.

Marchands PNJ en escale (#744, 8.1, 7.4) : quand un marchand étranger achète à une maison, son robinet `faucet_merchant_purchases` la paie au prix affiché, et le bien quitte l'Archipel vers l'extrémité `merchant_export` du journal des stocks, d'où rien ne revient.
Quand il lui vend, la maison paie son puits `sink_merchant_sales`, et le bien entre à son stock depuis l'extrémité `merchant_import`, vers laquelle rien ne part.
Chaque marché est une écriture `merchant.trade` de deux lignes, la trésorerie de la maison et ce robinet ou ce puits, du prix affiché × la quantité, et un mouvement de stock rattaché à son offre ; la base le vérifie (12).
Un marché conclu par contre-offre (#745, 8.1) est la même écriture, au prix convenu × la quantité ; la contre-offre acceptée qui la porte en garde le prix, et la base vérifie l'un par l'autre.
Le prix convenu reste entre le prix affiché et celui de l'écart le plus haut (achat) ou le plus bas (vente) de la configuration en vigueur : la contre-offre n'élargit pas ces deux lignes au-delà de ce que les écarts permettent.
Décision : un marché avec un marchand ne paie pas de taxe de marché, et le prix payé est le prix affiché, ou celui convenu par contre-offre (8.1) ; l'écart au prix de référence, que règle la configuration (`merchants`), est le levier de ces deux lignes.
Depuis #765, la configuration initiale ouvre les escales (7.4) ; avant, elle les tenait fermées.
La configuration refuse qu'un marchand revende un bien à un écart au plus égal à celui où il l'achète : les prix affichés étant arrondis contre la monnaie, une maison ne gagne rien à lui acheter un bien pour le lui revendre.
Depuis #1151, elle compare aussi les marchands entre eux : pour chaque bien, l'écart de vente le plus bas de chaque marchand passe strictement l'écart d'achat le plus haut de tous les marchands.
Sans cela, deux escales simultanées feraient sortir l'écart du robinet sans production : face à un marchand qui achète l'huile à 11 500 pb et à un autre qui la vend à 10 000 pb, une maison achète l'huile 30 oboles au second et la revend 34 au premier, soit 640 oboles pour 160 unités.
La contre-offre (#745) n'atteint que ces deux écarts : elle n'ouvre pas de pompe que la configuration ne permette.
Décision (#1151) : une version qui ferait croiser les prix des marchands avec ceux d'une escale encore ouverte est refusée à la programmation (`CONFIG_MERCHANT_PRICES_CROSSED`, chaque bien nommé).
Une escale garde les prix de sa planification et peut chevaucher une escale planifiée après l'activation : une version qui change un prix de référence ou un écart ferait sinon acheter à l'une plus cher que l'autre ne vend.
La programmation compare, pour chaque bien, l'achat le plus cher et la vente la moins chère que la version admet (aux écarts extrêmes et à ses prix de référence, les limites d'une contre-offre) aux prix affichés des offres des escales pas finies à l'activation, commencées ou non, épuisées comprises, tous mondes confondus.
Elle refuse si une maison pouvait acheter à l'un moins cher qu'elle ne revendrait à l'autre ; à prix égal, rien ne sort.
Tant qu'un monde n'a pas enregistré la clôture échue au moment de la programmation, celle-ci planifiera encore sous la version en vigueur : la programmation compare alors aussi aux prix extrêmes de cette version.
De ses marchands, seuls comptent ceux dont la probabilité d'escale est positive : les autres ne planifient rien (#1518).
Les offres en cours ne sont pas closes à l'activation : une escale est immuable (7.4), et ce choix ne change ni la base ni l'écran des joueurs.
Attendre ne suffit pas tant que la version en vigueur planifie encore ces marchands : chaque clôture ouvre de nouvelles escales à ses prix.
Pour changer ces prix, on programme d'abord une version qui met à zéro la probabilité d'escale des marchands concernés, ou qui retire leur offre de ces biens.
On attend ensuite le délai de planification et la durée la plus longue d'une escale, que les escales déjà planifiées finissent.
On programme enfin la version qui change les prix.
Elle passe même si une clôture est en attente : la version en vigueur n'y planifie plus ces marchands (#1518).
Depuis #1384, seule une écriture `merchant.trade` débite le robinet ; comme pour les autres robinets et puits, la base ne lie pas un crédit de ces comptes à leur mécanique (12).

Robinet des Jeux de l'Olympiade (`faucet_games_rewards`, #748, 6.6) : il ne paie que les récompenses des rangs des Jeux, une écriture `games.reward` par rang récompensé, à la trésorerie de la maison ou au trésor de la cité classée.
La base vérifie que chaque récompense est payée par sa propre écriture, de deux lignes exactement, du robinet au compte classé, du montant du rang (12).
Depuis #765, la configuration initiale règle 3 000, 1 500 et 750 oboles aux trois rangs de chaque épreuve (« Calibrage de la phase 3 (2/2) » plus bas) ; avant, elle les tenait à zéro.
Le banc franchit la bascule d'Olympiade du jour de jeu 20500 (#1188), entre ses deux fenêtres de dix jours, en commençant le lundi 19 janvier 2026 : le calendrier de ses événements, tiré sur le jour de jeu absolu, n'en compte plus que deux (la sécheresse d'Ampélos et la tempête Ampélos–Elaia) au lieu de sept.
Tant que la configuration tient toutes les récompenses à zéro, le banc règle 200 oboles au premier rang de chaque épreuve pour faire payer le robinet.
Il rapproche le net de ce robinet, sur les jours mesurés, du palmarès, et la masse et les trésors de cité de ce que les Jeux ont payé.
Une récompense est hors exploitation dans les comptes de la maison (4.1).

Puits des contributions aux conflits (`sink_conflict_contributions`, #742, 6.5) : il détruit les oboles qu'une maison verse à un conflit, par une écriture `conflict.contribution` de deux lignes exactement, sa trésorerie et ce puits.
Il détruit de même les oboles que le trésor d'une ligue verse à un conflit par décret de son hégémon (#1230, 6.5) : une écriture `conflict.contribution` de deux lignes exactement, le trésor de la ligue et ce puits, réglée à la clôture ; aucune monnaie n'est créée, et le trésor de la ligue n'est jamais débiteur.
Les vivres qu'elle verse sortent de son stock vers l'extrémité `conflict_supplies` du journal des stocks, d'où rien ne revient.
Le tribut d'un conflit (écriture `conflict.tribute`) passe des trésors des cités vaincues à ceux des cités victorieuses : ni création ni destruction, et la base borne chaque versement à la part du trésor fixée à la résolution.
La configuration initiale tient les contributions fermées : cette ligne ne bouge qu'une fois la section `conflicts` réglée.

Achat de navires (`sink_ship_purchase`, #251) : le prix d'un navire neuf, fixé par la configuration pour sa classe, est détruit par une écriture `ship.acquire` (4.6).
Il n'y a pas de revente, donc aucun robinet en face.
Voyages (#252, 4.6) : les provisions d'un voyage sont détruites par le puits `sink_voyage_provisions`, la part détruite du droit de port par `sink_port_dues`, l'entretien quotidien des navires par `sink_ship_upkeep`.
La configuration initiale les règle depuis #668 (4.6) : l'entretien est la solde de l'équipage, les provisions ses vivres pendant le trajet, le droit de port 1 % d'une soute pleine de blé.

Immobilier (#256, 4.5) : le prix d'achat d'un bien à la cité est détruit par le puits `sink_property_purchase` (écriture `property.buy`), son entretien quotidien par `sink_property_upkeep` (dans l'écriture `upkeep.daily` de la clôture) et le prix d'une rénovation par `sink_property_works` (écriture `property.renovate`).
Les biens se louent et se revendent entre maisons (#257, 4.5) : le loyer (`lease.rent`) et le prix d'une revente (`property.sale`) passent d'une maison à une autre sans création de monnaie, donc sans robinet en face.
La revente paie la taxe de marché de la cité du bien, comme un échange de l'agora : sa part détruite va au puits `sink_market_tax`, le reste au trésor de la cité.
Depuis #668, la configuration initiale règle aussi l'entretien et la vétusté (4.5), si bien que les quatre puits de l'immobilier sont en jeu.

Hébergement (#258, 4.4) : chaque travailleur d'un site que sa maison ne loge pas coûte chaque jour une nuit chez les PNJ, au prix du jour de la cité.
Depuis #632, elle est versée à la bourse des PNJ de la cité du site, comme les salaires : c'est un transfert, pas un puits ; le puits `sink_npc_lodging` reste au catalogue pour l'historique, sans mouvement nouveau.
Le prix de base est d'une obole dans la configuration initiale, jusqu'à trois au plus fort de la pénurie (#668, 4.4).

Revenu public des PNJ (#632) : chaque jour de jeu, la bourse des PNJ de chaque cité de la configuration reçoit son revenu public par le robinet `faucet_npc_public_income`, une écriture `npc.public_income` par cité (`meta` : la cité et le jour de jeu).
Le premier tick de demande du jour la verse, avant les achats ; la clôture, après la population et avant l'entretien, ne la verse que si aucun tick du jour ne l'a fait.
En production, le moteur joue les ticks avant les clôtures à chaque passage (`apps/engine/src/main.ts`) : c'est donc presque toujours le premier tick du jour qui verse, sur la population de la veille, et la clôture n'est qu'un secours.
Une bourse n'attend ainsi jamais la clôture (déploiement après la clôture du jour, monde neuf, cité ajoutée après la clôture).
Le premier des deux qui passe verse, sur la population qu'il lit ; l'autre ne fait rien : la base tient une seule écriture `npc.public_income` par cité et par jour de jeu (index unique `ledger_entries_npc_public_income_once`), même en concurrence.
Elle exige pour cela la cité et le jour de jeu sous une seule forme, comme pour l'entretien (#651) : un identifiant en minuscules, un jour entier sans zéro de tête ni décimale.
Son montant est, pour chaque classe, le revenu d'un jour de la classe (revenu par tick × ticks d'un jour de 24 heures × population ÷ 1 000) fois sa part publique (`npcClasses[].publicIncomeBps`, de 0 à 10 000 points), sommé sur les classes, fois le multiplicateur de la cité (`cities[].npcPublicIncomeBps`, de 0 à 20 000 points, 10 000 = ×1, #657), puis arrondi une fois à l'obole inférieure (`dailyPublicIncome`, `packages/sim`).
La population est la population courante lue par celui qui verse (celle de la veille pour le premier tick, celle que la clôture vient de fixer pour la clôture), ou celle de la configuration pour une classe que le moteur n'a pas encore fait naître ; une cité absente de la configuration ne reçoit rien, et un revenu nul n'a pas d'écriture.
Une classe dont la version de configuration ne donne pas ce paramètre prend sa valeur par défaut (`DEFAULT_NPC_PUBLIC_INCOME_BPS`), 10 000 points : le revenu d'un jour entier, de quoi payer exactement les achats que payait le robinet d'avant #632.
L'équivalence ne vaut que pour les achats : la bourse reçoit le revenu d'un jour entier, dépensé ou non, alors que le robinet ne créait que ce qui était acheté ; la masse croît donc plus vite qu'avant.
Décision (#632, règle de #621) : « neutre » veut dire ici « comportement inchangé » ; un monde en service sur une version publiée avant le paramètre continue d'acheter comme avant, et la configuration initiale écrivait cette même valeur pour chaque classe jusqu'à #713, qui baisse celle des classes aisées (5.2, « Paniers des classes aisées »).
Ce qu'ils ne dépensent pas reste dans la bourse et compte dans la masse ; le calibrage de #283 baissera cette part à mesure que les salaires et l'hébergement remplissent les bourses.
C'est le plancher qui fait encore acheter une cité sans emploi, et le levier « revenu des classes PNJ » de cette section ; son calibrage est celui de #283.
Ce levier se règle aussi par cité (#657) : les salaires vont à la bourse de la cité du site, si bien que l'argent qu'une cité importatrice dépense en biens des autres cités ne lui revient pas ; le multiplicateur de cette cité comble son déficit sans gonfler la masse ni les prix des cités exportatrices, comme le ferait une part de classe plus haute partout.
Une cité dont la version de configuration ne donne pas ce multiplicateur prend ×1 (`DEFAULT_CITY_PUBLIC_INCOME_BPS`) : une version publiée avant lui garde son revenu public (règle de #621), et la configuration initiale écrit cette même valeur pour chaque cité.
Il ne transfère rien d'une bourse à l'autre : c'est le même robinet, plus ou moins ouvert selon la cité ; ses valeurs sont celles du calibrage de #283.

Décrets de dépense (#263, 6.3) : les grands travaux et les fêtes votés par une cité sont payés par son trésor, à la clôture qui les applique, au puits `sink_public_works` (écriture `city.public_works`) ou `sink_festivals` (écriture `city.festival`).
Le trésor ne paie rien d'autre, et ces puits ne détruisent que de la monnaie déjà prélevée par la taxe de marché et le droit de port : ils ramènent dans les puits la part de ces taxes que la cité gardait.
Le puits des offrandes (`sink_offerings`) ne compte plus les fêtes : il reste celui des seules offrandes, les liturgies ayant le leur depuis #720.

Trésor du temple (#724, 5.4) : le principal d'un prêt est créé par le robinet `faucet_temple_loans` (écriture `loan.temple_disburse`), et le principal remboursé recrédite ce robinet, qui ne compte donc en net que le principal encore dû.
Les intérêts sont détruits par le puits `sink_temple_interest` (dans l'écriture `loan.repay`, ou `loan.collect` pour un prélèvement de la clôture, #725) : c'est le coût du crédit pour la masse, et le taux directeur est le levier de cette ligne.
Un prêt en défaut garde son reste dû : le robinet compte encore le principal qui n'est pas revenu, et les clôtures suivantes le font revenir à mesure que la trésorerie de la maison le couvre.
Le prélèvement d'un prêt échu vient après les loyers et avant l'entretien : un prélèvement qui vide la trésorerie peut laisser l'entretien impayé (sites à l'arrêt).
Depuis #1029, il passe avant le prélèvement d'office des liturgies, qui ne le fait plus tomber en défaut.
La base vérifie que chaque prêt est décaissé par sa propre écriture `loan.temple_disburse` et chaque remboursement payé par sa propre écriture `loan.repay` ou `loan.collect`, qu'une écriture de ces natures règle un prêt, et qu'un prélèvement partiel vide la trésorerie (12).
Depuis #1384, seule une écriture `loan.temple_disburse` débite `faucet_temple_loans` ; une écriture d'une autre nature peut encore le créditer, ou créditer `sink_temple_interest`, comme les autres robinets et puits.

Offrandes (#265, 7.1) : les oboles qu'une maison offre à un dieu sont détruites par le puits `sink_offerings` (écriture `temple.offering`).
Les biens offerts sortent de la circulation vers l'extrémité système `offering` du journal des stocks, d'où rien ne revient : c'est aussi un puits de biens.
Rien n'est créé en face : une offrande ne rapporte que de la Charis, qui n'est pas de la monnaie et ne s'échange pas.
Offrir n'est jamais obligatoire : ce puits ne pèse sur la masse monétaire qu'autant que les joueurs le choisissent.

Liturgies (#719, 6.4) : la première clôture de chaque saison désigne les maisons les plus riches de chaque cité et fixe leur dû, une part bornée de leur fortune liquide (4.1).
Cette désignation ne fait bouger aucune monnaie : c'est l'accomplissement ou le prélèvement d'office (#720) qui verse le dû à un puits, proportionnel à la richesse comme l'attend la borne de masse (#721).
Puits des liturgies (`sink_liturgies`, #720) : il détruit le dû et le faste d'une liturgie accomplie (écriture `liturgy.perform`) et ce que le prélèvement d'office prend à l'échéance (écriture `liturgy.levy`).
Décision (#720) : un puits à part de celui des offrandes, pour que le tableau de bord distingue ce que les joueurs donnent de ce que la cité leur impose.
La base vérifie que chaque règlement est payé par sa propre écriture, de la trésorerie de sa maison à ce puits, et qu'un prélèvement partiel vide la trésorerie ; elle ne lie pas, en sens inverse, une écriture vers ce puits à une liturgie, comme pour les autres puits (12).
Décision (#1029) : le prélèvement d'office prend sur la même assiette que le dû ; une trésorerie qui ne le couvre pas voit d'abord revenir le séquestre de ses ordres d'achat, ses dépôts et le capital libre de sa banque (6.4).
Ces réserves ne servent donc la liturgie qu'après l'échéance des prêts et l'entretien, qui se paient sur la seule trésorerie.
« Aucun site arrêté » ne vaut que pour le dû : une maison dont la trésorerie ne couvre pas son entretien voit ses sites s'arrêter comme avant, même avec un séquestre que la clôture reprend ensuite pour sa liturgie.
Ces mouvements ne créent ni ne détruisent rien : seule l'écriture `liturgy.levy` verse au puits.
Décision (#1029) : le prélèvement d'office est la dernière étape de la clôture, après l'entretien et l'échéance des prêts.
Tout ce que la clôture joue avant l'entretien passe donc aussi avant lui : l'intérêt des dépôts, le retrait des maisons PNJ, les présages et sanctions de Némésis, le revenu public et le surplus des maisons PNJ.
Un dû non couvert ne prend que ce qu'ils laissent : il n'arrête aucun site, ne désarme aucun navire et ne fait tomber aucun prêt en défaut.
Raison : c'est la règle la plus simple qui ne crée ni dette ni solde négatif ; un fonds d'entretien protégé demanderait de prévoir l'entretien du jour avant de le jouer, et un dû restant à recouvrer serait une dette.
Une maison qui a dépensé le dû n'a plus, le lendemain, que les recettes du jour pour son entretien : c'est sa gestion, pas la liturgie, qui arrête alors ses sites.
Dans l'ordre de la clôture, elle vient après la planification des événements du monde et avant le déclin de la Charis, donc avant tout ce qui touche la monnaie et avant l'entretien.

Masse monétaire, dans la première version : la somme des soldes de tous les comptes du grand livre qui ne sont pas des comptes système, soit les trésoreries des maisons, leurs séquestres à l'agora et les trésors des cités.
Depuis #632, elle compte aussi les bourses des PNJ des cités (12), une nature à part du tableau de bord (`npcPurses`) : ce que les maisons versent aux PNJ circule encore.
Depuis #726, elle compte aussi les coffres des banques (`bankVaults`), que l'écran d'Olympe ne montre que s'ils portent de la monnaie : le capital versé au coffre ne quitte pas la circulation.
Les dépôts (#727) n'y entrent pas : la monnaie déposée est au coffre, et la créance du déposant, intérêts compris, n'est pas de la monnaie.
Le droit de fondation d'une banque, lui, est détruit par le puits `sink_bank_charter`, qui ne rend rien ; comme pour les autres puits, la base ne lie pas ce compte à sa mécanique (12).
Puits de Némésis (`sink_nemesis`, #735, 7.2) : il détruit l'amende d'un procès, part bornée de la trésorerie d'une maison dont la jauge d'Hybris dépasse le seuil à l'échéance de son présage, payée par sa propre écriture `nemesis.fine`.
Comme les liturgies, c'est un puits proportionnel à la richesse, mais il ne frappe que les maisons en démesure ; la configuration initiale le tient fermé (seuil inaccessible).
Une amende entre dans la nature `other` des flux de trésorerie de la maison (4.1).
Les biens qu'un incendie détruit, et la cargaison d'un navire perdu, vont à l'extrémité système `nemesis` du journal des stocks, d'où rien ne revient : c'est aussi un puits de biens.
Le trésor d'une cité est compris : sa monnaie n'est pas détruite, la cité la dépensera ;
seule la monnaie passée à un puits ne circule plus. La masse égale à tout instant ce que les robinets ont créé moins ce que les puits ont détruit (l'opposé du cumul des comptes système).

Suivi des robinets et des puits : chacun est un compte système, mesuré en net.
Un robinet a créé l'opposé de la somme de ses lignes, un puits a détruit la somme des siennes : un remboursement à un robinet réduit sa création du jour, et un jour dont le net est nul n'a pas de mouvement.
Une écriture compte dans le jour de jeu de sa date, le jour commençant à l'instant de sa clôture, bord compris, avec l'horloge de la configuration en vigueur à la lecture, comme les comptes de la maison (4.1) : changer l'heure de clôture ou le fuseau redécoupe les jours passés.
Le tableau de bord se lit par `GET /api/admin/economy` (section 15) : pour chaque monde, la masse par nature de compte, et pour chaque robinet et chaque puits son cumul depuis l'origine et son net par jour de jeu sur les 30 derniers jours, jour en cours compris (paramètre `days`, tout entier positif ;
au-delà de 90, la fenêtre est bornée à 90 et la réponse le dit).
Le jour en cours est celui de l'horloge de la base, qui date les écritures, lue dans le même instantané ;
une écriture datée après la fin de ce jour ne compte que dans les cumuls.
La lecture se fait dans un seul instantané du grand livre, sans agrégat intermédiaire : masse, cumuls et jours se recoupent toujours.

Indice des prix et inflation, dans la première version : l'indice suit le coût d'un panier de référence, quantités fixes de biens (paramètre du back-office `priceIndex.basket` ;
au départ, la consommation de référence d'un jour de la population initiale de Kallistè pour ses six biens principaux, soit 88 % de sa dépense de référence depuis les paniers de #713, 97 % avant).
Le prix d'un bien sur une fenêtre est le prix moyen de ses échanges dans toutes les cités du monde, pondéré par les volumes (somme des montants ÷ somme des unités des chandeliers de la série en cours dont la période commence dans la fenêtre : à son début ou après, strictement avant sa fin ;
un chandelier daté au-delà de l'horloge de la base n'est jamais compté), sans arrondi intermédiaire.
L'indice est le coût du panier rapporté à son coût aux prix de référence de la configuration en vigueur, en points de base (10 000 : prix de référence).
L'inflation compare deux fenêtres consécutives de `priceIndex.windowDays` jours (30 au départ ;
chacune de ce nombre de fois 24 heures, la plus récente finissant à l'horloge de la base, lue dans le même instantané que le grand livre) : coût du panier sur la fenêtre courante ÷ coût sur la précédente − 1, en points de base, arrondie au point le plus proche, le demi-point vers le haut, sans passer par les deux indices déjà arrondis.
Un bien du panier sans échange sur une fenêtre rend l'indice de cette fenêtre inconnu, et l'inflation avec lui : jamais de prix inventé ;
la lecture nomme les biens en cause, fenêtre par fenêtre. L'inflation est donc connue dès qu'un échange par bien du panier tombe dans chacune des deux fenêtres, soit vers le 31e jour d'échanges et non après 60 : la fenêtre précédente n'est alors mesurée que sur sa fin.
Une fenêtre est partielle quand l'historique des prix du monde (le premier chandelier de la série, tous biens et toutes cités) commence strictement à l'intérieur ;
au plus une l'est, car si c'est la courante, la précédente est vide.
La lecture le signale (`partialWindow`) sans rien estimer ni retenir l'alerte : l'indice et l'inflation restent calculés sur les échanges qui existent.
Un panier vide (version de configuration publiée avant l'indice) donne un indice inconnu.
La cible (`priceIndex.inflationTargetBps`, de 0 à 300 points au départ, bornes comprises) situe l'inflation : dans la cible, en dessous, au-dessus, ou inconnue ;
hors de la cible, le tableau de bord alerte. Rien du jeu ne se règle sur l'indice.
`GET /api/admin/economy` rend pour chaque monde l'indice des deux fenêtres, l'inflation et sa situation, les biens sans échange par fenêtre (`unpricedByWindow`, et leur réunion `unpricedGoods`) et la fenêtre partielle ;
elle dit aussi, une fois pour tous les mondes, si le panier est vide (`basketEmpty`) : « pas de panier » se lit dans ce champ, jamais dans une liste de biens vide.

Inégalité des fortunes (#718) : le tableau de bord suit, pour chaque monde et chacune de ses cités, le coefficient de Gini des fortunes des maisons (4.1), en points de base (0 : fortunes égales ; vers 10 000 : une maison a tout).
Il est calculé en entiers par `giniBps` (`packages/sim`), sur les fortunes triées, arrondi au point le plus proche, le demi-point vers le haut ; une fortune négative (une dette plus grande que l'actif, #724) y compte pour zéro.
Une maison compte dans sa cité de citoyenneté, et toujours dans son monde ; les maisons PNJ de secours (8.3) n'entrent dans aucun Gini, comme dans aucun classement de fortune.
Sans maison, le Gini est inconnu, jamais nul ; toutes les fortunes nulles donnent un Gini nul.
`GET /api/admin/economy` le rend dans `inequality`, avec le nombre de maisons comptées et celui des stocks sans prix de référence (bien hors du catalogue en vigueur, #1093), que leurs fortunes ignorent (15.1).
Aucune borne ne s'y applique encore : c'est une mesure, que les liturgies (#719) et l'Hybris liront.

Entretien des sites, dans la première version : à chaque clôture quotidienne (section 3), chaque site d'une maison doit un entretien, détruit (puits « entretien »).
Deux paramètres du back-office : un montant de base par jour de jeu et par type de site (`sites.upkeep.dailyOboles`) et un coefficient global en points de base (`sites.upkeep.coefficientBps`, 10 000 = ×1, de ×0 à ×10), qui est le levier « coefficient d'entretien » ci-dessous.
Dû par site = ⌈base × coefficient ÷ 10 000⌉, arrondi à l'obole supérieure : l'arrondi ne joue jamais en faveur de la monnaie en circulation.
Un montant nul ne prélève rien ; une version de configuration publiée avant l'entretien se lit sans entretien.
Ces paramètres sont des règles publiques, lues par les joueurs avec le reste de la section `sites` (vue `site_rules`).
Chaque site doit aussi, chaque jour, les salaires de ses travailleurs (4.4) : son dû d'un jour est son entretien plus ses salaires, chacun calculé à part puis additionné (`siteDailyDue`).
Depuis #258, il doit aussi l'hébergement de ses travailleurs sans logement (non logés × prix du jour de sa cité), compté dans le même dû et payé avec lui, en entier ou pas du tout : un site dont l'hébergement ne peut être payé est à l'arrêt comme les autres.
Le salaire et l'hébergement du jour sont ceux que la clôture vient de fixer pour la cité du site (4.4).

Ce qui est dû : chaque clôture demande à chaque site, à l'arrêt ou non, l'entretien et les salaires d'un jour, au tarif de la configuration en vigueur après l'activation éventuelle d'une version programmée à cette clôture (activation d'abord, entretien ensuite).
Payé à la clôture, le site tourne, ou repart s'il était à l'arrêt ;
impayé, il est à l'arrêt jusqu'à la clôture suivante ou jusqu'à une relance.
Il n'y a pas d'arriéré : un jour passé à l'arrêt ne crée aucune dette.
Deux exceptions : un site acquis à l'instant de jeu de la clôture ou après ne doit rien pour ce jour, même si la clôture est jouée en retard ;
un site dont la recette n'est plus dans la configuration n'a plus de type, donc pas de tarif — il ne doit rien, n'est pas arrêté, et repart sans payer s'il était à l'arrêt.
Le prélèvement d'une maison est une seule écriture du grand livre (`upkeep.daily`) qui porte la maison, le jour de jeu et les sites payés, avec le dû de chacun par nature, puis les navires payés (4.6), puis les biens immobiliers payés (`meta.properties`, 4.5) ;
elle a une ligne de débit de la trésorerie par nature, marquée (4.1), et une part nulle n'a pas de ligne : l'entretien va au puits « entretien » (`sink_upkeep`), les salaires à la bourse des PNJ de la cité de chaque site (#632 ; avant, au puits `sink_npc_wages`), une ligne de crédit par bourse ;
les intendants payés (4.4, #278) y ont chacun leur dû avec son site (`meta.stewards`), et leur somme une ligne `wages`, versée à la bourse de la cité du site de chacun, examinés après les biens immobiliers ;
l'hébergement des sites payés va à la bourse des PNJ de la cité de chaque site par une écriture à part, `lodging.daily`, de la même transaction, une par maison et par jour (`meta.sites` : chaque site, ses non logés et leur hébergement), de nature 4.1 `lodging` ;
une maison qui ne paie rien n'a pas d'écriture. Chaque maison à qui la clôture a demandé quelque chose reçoit un événement de domaine `UpkeepSettled` : ce qui a été payé, au total et par nature, ce qui ne l'a pas été, les sites arrêtés et les sites relancés.

Maison qui ne peut pas tout payer : ses sites sont examinés par date de création, puis par identifiant.
Chacun est payé en entier, entretien et salaires, si ce qui reste de la trésorerie le couvre ;
sinon il n'est pas payé du tout, et l'examen continue (un site moins cher peut encore être payé).
Il n'y a ni paiement partiel, ni solde négatif. La monnaie sous séquestre à l'agora n'est pas comptée dans la trésorerie disponible : c'est un choix, elle est déjà engagée.

Effet de l'arrêt : un site à l'arrêt ne produit ni n'accumule, et le temps passé à l'arrêt n'est jamais récolté ensuite.
Ce qu'il avait accumulé avant l'arrêt reste récoltable. Cela vaut pour une production sans intrant ;
un atelier, lui, ne se récolte pas à l'arrêt, puisqu'il ne consomme rien : ses cycles écoulés avant l'arrêt restent dus et tournent après la relance (4.3).
Un site à l'arrêt, quel qu'il soit, compte toujours dans la limite de sites de la maison.

Relance : la maison peut relancer un site à l'arrêt sans attendre la clôture, par une commande qui paie l'entretien et les salaires d'un jour (aux puits, au tarif de la configuration en vigueur), en entier ou pas du tout ;
le site repart à cet instant, et la clôture suivante lui demande son dû (entretien et salaires) normalement.
Ce tarif est celui de la version en vigueur à l'instant de la base, lue dans la transaction de la commande, comme pour les prêts (#234) : une version activée par une clôture depuis le chargement de la configuration par l'API fait foi (#1113).
La commande (`site.restart`) est refusée si le site tourne déjà ou si la trésorerie ne couvre pas le dû du site (entretien, salaires et, depuis #258, hébergement) ;
elle l'est aussi pour un atelier que Némésis a fait déserter (7.2, #735), jusqu'à l'instant de la clôture suivante (`SITE_DESERTED`), sans rien payer ;
elle porte le prix que le joueur a vu (`expectedUpkeepOboles` : entretien, salaires et hébergement d'un jour ; un client qui n'annonce que l'entretien voit son prix refusé dès qu'il y a des salaires), et l'API refuse (« le prix a changé », rien n'est payé) plutôt que de prélever un autre tarif, plus haut comme plus bas, par exemple après l'activation d'une version entre l'affichage et le clic.
Ce prix attendu est obligatoire depuis #1097 : salaire et hébergement changent chaque jour depuis #258, et une relance sans prix vu prélèverait un tarif que le joueur n'a pas vu ; une demande qui l'omet est mal formée (400), sans rien payer.
Le client de jeu l'envoie à chaque relance ; une clé en attente gardée sans prix (avant que le client ne retienne le prix avec la clé) repart au prix affiché.
Le prix envoyé est retenu avec la clé d'une relance restée sans réponse, et un nouvel essai renvoie ce prix sous cette clé, même si le tarif affiché a changé entre-temps : une clé neuve au nouveau prix pourrait payer une seconde fois une commande déjà aboutie, et la même clé avec un autre prix serait refusée.
Tant que cette clé attend, le bouton et la feuille de relance affichent ce prix retenu, sans son détail, avec un avis qui le dit, et non le tarif relu : le joueur confirme le prix qui part (#1113).
Si le premier envoi avait abouti, l'API rejoue sa réponse ; sinon elle refuse ce prix, et le joueur confirme le nouveau d'un nouvel essai, sous une clé neuve ;
son paiement est une écriture du grand livre d'une nature à part (`upkeep.restart`), avec une ligne marquée par nature comme à la clôture, annoncée par un événement de domaine `SiteRestarted` qui distingue entretien et salaires.
Depuis #258, la relance paie le salaire du jour de la cité et, au prix du même jour, une nuit d'hébergement pour chaque travailleur du site que les logements de sa maison, lus à l'instant de la commande, ne logent pas ; l'hébergement part par une écriture `lodging.restart`, et le prix vu (`expectedUpkeepOboles`) le comprend.
Depuis #632, les salaires et l'hébergement d'une relance vont à la bourse des PNJ de la cité du site, et l'entretien seul au puits.
Les relances et l'entretien de la clôture verrouillent les puits dans le même ordre (entretien, puis salaires, puis hébergement), puis la trésorerie, puis le site ; la clôture prend ceux des navires et des biens entre les salaires et l'hébergement.
Les puits des salaires et de l'hébergement restent verrouillés à leur place depuis #632, sans rien recevoir ; juste après eux, la relance verrouille la bourse des PNJ de la cité du site, et la clôture toutes les bourses du monde, par cité, avant toute trésorerie.
Le tick de demande des PNJ, qui ne prend pas ces puits, verrouille toutes les bourses du monde juste après le verrou de l'agora, avant toute trésorerie de vendeur.
La clôture verrouille en plus, après ces deux puits, ceux de l'entretien des navires et des biens immobiliers, qu'elle seule prélève, et, après les sites d'une maison, ses navires (4.6) puis ses biens (4.5).
Elle prend avant tout le verrou de l'agora du monde, et la vétusté des biens le prend juste avant l'entretien : l'achat et la rénovation d'un bien le prennent aussi d'abord, si bien qu'aucun d'eux ne verrouille un bien que la clôture attendrait.
Les loyers des baux (#257), avant la vétusté, prennent le verrou de l'agora, puis les puits de l'entretien dans le même ordre (cinq depuis l'hébergement, #258), sans les mouvementer, puis les trésoreries des parties par identifiant : la relance d'un site, qui verrouille ses puits avant sa trésorerie sans prendre l'agora, ne peut donc pas attendre une trésorerie que la clôture tient pendant que la clôture attend ses puits.
Un site dont la recette n'est plus dans la configuration, qui n'a pas de tarif, est relancé sans rien payer.
La monnaie sous séquestre ne paie pas non plus une relance. Les relances d'un monde se font l'une après l'autre et, quand une clôture a commencé à prélever l'entretien, attendent qu'elle soit validée tout entière (l'entretien vient donc en fin de clôture, suivi du seul prélèvement d'office des liturgies depuis #1029, pour que cette attente soit la plus courte) ;
si la clôture vient d'arrêter le site pendant cette attente, la relance est refusée (« le site vient de changer ») et se rejoue.
Une relance validée alors qu'une clôture est déjà commencée n'en dispense pas : si la trésorerie ne couvre plus le dû du site (entretien et salaires), le site est arrêté de nouveau par cette clôture, à l'instant où elle a commencé — le cycle repris y perd au plus la durée de la clôture.

À l'écran : la fiche de chaque site annonce son entretien quotidien (lu dans les règles publiques des sites), et, s'il est à l'arrêt, depuis quand et pourquoi, avec un bouton de relance qui en dit le prix. Ce qu'elle annonce « à récolter » s'arrête à l'instant de l'arrêt, et un atelier à l'arrêt n'annonce rien ; l'API reste seule à décider. Un essai de relance refusé repart d'une demande neuve.
Un atelier que Némésis a fait déserter (7.2) est dit tel, avec la clôture de sa reprise, et sans bouton de relance jusqu'à cet instant, lus dans ses présages (`my_omens`) ; les sites à surveiller le disent aussi (#1113).
Tant que ses présages ne sont pas lus, ou si leur lecture échoue, la relance reste proposée, et l'API la refuse (`SITE_DESERTED`).

Impayé volontaire : il est admis et ne coûte que l'arrêt du site (une mise en sommeil). Éviter le prélèvement de la clôture puis relancer coûte le même entretien : il n'y a aucun gain à l'esquiver.

Règle de conception : l'inflation mensuelle cible est comprise entre 0 % et 3 %. Trois leviers l'ajustent sans patch : taux directeur, coefficient d'entretien, revenu des classes PNJ.

Calibrage de la cité prototype (ticket #78), décidé pour la phase 1 et éprouvé par le banc d'équilibrage (`apps/api/src/balance.integration.test.ts`) :

- **Taille.** Kallistè garde ses 10 000 habitants, mais leur consommation de référence (Q0) et le revenu de leurs classes sont divisés par 15 par rapport aux premières valeurs.
  La cité est ainsi approvisionnée par une trentaine de maisons de quatre sites, la communauté attendue pour le prototype et l'alpha, et non par plus de 300.
  Une cité plus peuplée de joueurs se recalibre par une version de configuration, sans patch.
- **Blé.** Chaque maison commence par le site de départ de sa cité (6.1) : à Kallistè, un champ de blé (40 blés par cycle de quatre heures).
  Pour que ces champs trouvent preneur sans faire chuter le prix, les thètes et les zeugites mangent plus de blé que de pain (Q0 de 4,2 et 2,1 pour mille par tick).
  Leur revenu suit, à 1,25 fois leur dépense de référence comme pour les autres classes.
- **Population.** Le seuil de couverture est de 100 % : une classe ne croît que si ses besoins vitaux sont entièrement couverts, et émigre dès qu'ils ne le sont plus.
  À ce seuil, la population se règle sur l'offre au prix de référence, au lieu de s'installer sur une pénurie qui ferait monter les prix.
  Croissance de 0,2 % par jour au plus, émigration de 1 % par jour au plus, bornes de 50 % à 200 % de la population initiale : la cité suit l'offre lentement, sans à-coup de prix.
- **Mesure.** Avec 28 maisons scriptées, dont l'offre couvre d'environ 100 à 110 % de la demande de référence de chaque bien vital (un peu moins pour le pain, que la farine limite), le banc tient sur 30 jours une hausse du coût du panier de 0 à 2 % entre les dix premiers et les dix derniers jours, et des besoins vitaux couverts à 98 % au moins pour chaque classe.
  Depuis #1244, le plancher de 0 est de −5 points de base à douze cités (voir « Suites de la relecture »).
- **Limite connue.** La masse monétaire croît d'environ 60 000 oboles par jour et par cité (mesure du banc, à une cité ; un monde de quatre cités en crée donc à peu près quatre fois plus) : les achats des PNJ créent plus de monnaie que l'entretien, la taxe et l'acquisition de sites n'en détruisent.
  Depuis #632, ils n'en créent plus : la monnaie vient du revenu public, versé en entier chaque jour, dépensé ou non.
  Mesure historique de #283, avant les puits de #668 et les liturgies de #721 (21 novembre 2026), non remesurable depuis :
  à quatre cités, la masse du monde croît de 179 % sur les 30 jours mesurés, soit environ 46 800 oboles par jour : le revenu public en crée environ 52 600, les puits n'en détruisent qu'environ 5 800.
  Les prix n'en dépendent pas tant que les PNJ sont les seuls acheteurs finaux.
  Les puits de la phase 2 (immobilier, décrets) ne prennent pas sur les bénéfices des maisons : seul un puits proportionnel à la richesse, les liturgies de la phase 3, peut contenir la masse sans faire tomber les marges des ateliers ni arrêter de sites.
  Limite levée par #721, qui active les liturgies (« Calibrage des liturgies » plus bas).

Marges des ateliers (#285, 4.3) : la configuration initiale règle les intrants de quatre recettes d'atelier (pressoir, tissage, poterie, chai) et le prix de référence de l'amphore, pour que chaque atelier rapporte, dans le banc à quatre cités, de la moitié au double de la médiane des sites de matières premières.
Aucun robinet ni puits n'est réglé : l'entretien des sites, la taxe et le revenu public restent ceux d'avant, et le rapport du simulateur ne voit bouger la masse du monde que de 0,2 % sur 30 jours.
Le banc à une cité garde ses bornes : hausse du coût du panier de 0,87 % (0,55 % avant), besoins vitaux couverts à 98 % au moins, population qui ne baisse pas.
Depuis #668, il compte les salaires et l'hébergement que ses maisons versent aux bourses des PNJ ; ses maisons jouent leur matinée chacune à son tour en premier, et sa mise en route dure douze jours au lieu de dix (hausse du coût du panier de 0,08 %, besoins vitaux couverts à 99,1 % au moins, population de 9 775 à 10 236).
À ordre fixe, le dernier des trois meuniers ne vendait jamais sa farine, que les deux premiers vendaient chaque matin aux boulangers, et ne payait plus ses salaires dès le sixième jour ; gardant de quoi payer salaires et hébergement, les maisons acquièrent aussi leurs sites plus tard, et au dixième jour les hippeis n'étaient couverts qu'à 94 %.
Décision : ce démarrage à froid, où les besoins vitaux d'une classe restent sous 98 % pendant environ deux jours, est connu et accepté ; la mise en route est une fenêtre de mesure choisie, et les bornes ne valent que pour les 30 jours mesurés.
Des ateliers moins gourmands laissent des olives, du raisin, de l'argile et de la laine sans preneur : ces matières premières s'y vendent un peu moins cher, sans toucher au panier.
Depuis #668, la configuration initiale paie une drachme par travailleur et par jour : un atelier de deux travailleurs paie 12 oboles de salaires par jour, et les marges, salaires et hébergement déduits, restent dans leur borne.
Mesure historique de #668 (avant #714 et #721, 21 novembre 2026) : de 495 oboles pour le charbon à 1 120 pour le moulin, le chai à 448, borne basse 425.
Mesure actuelle à quatre cités (run `ci` 46606162520, a5272e1, 1er décembre 2026) : de 445 oboles (le chai) à 1 120 (le moulin), le charbon à 494, dans la borne de 432 à 1 728 (médiane des dix-huit matières premières : 864 oboles).
Depuis #669, la configuration initiale retire la laine au terroir de Kallistè (6.1).
Le banc à une cité, qui joue Kallistè seule et sans armateur, lui rend toutes ses matières premières dans son scénario, pour que ses tisserands tondent leurs moutons sur place.
Ses mesures n'en changent pas, ni ses bornes : hausse du coût du panier de 0,08 %, besoins vitaux couverts à 99,1 % au moins, population de 9 775 à 10 236.

Terroirs resserrés (#714, 6.1) : la configuration initiale retire aussi le sel au terroir de Kallistè, qu'Elaia et Halos raffinent.
Chacune des douze cités importe désormais au moins un bien vital, ou l'intrant d'un bien vital ; un test sur la configuration initiale le vérifie cité par cité.
Le banc à une cité rend toujours toutes ses matières premières à Kallistè, le sel compris : ses mesures et ses bornes sont celles d'avant (hausse du coût du panier de 0,08 %, besoins vitaux couverts à 99,1 % au moins, population de 9 775 à 10 236).
Dans le banc à quatre cités, la maison de Kallistè qui raffinait le sel pêche un second site de poisson, un armateur d'Elaia porte le sel à Kallistè, et un d'Halos à Ampélos, qui le tenait de Kallistè.
Un armateur de plus à chaque bout suffit : la demande de sel est la plus faible des quatre biens vitaux.
Mesures historiques de la livraison de #714 (21 novembre 2026), avant #721 et #1093, remplacées plus haut et plus bas par celles de `main` :
à quatre cités : coût du panier inchangé, besoins vitaux couverts à 100 %, masse de 2 177 949 oboles au dernier jour mesuré, population de 1 252 à 1 259 habitants par cité ;
à douze cités : coût du panier inchangé dans chaque cité, besoins vitaux couverts à 98,4 % au moins (les hippeis d'Agrotera), marges des ateliers dans leur borne, aucun site arrêté, masse de 6 544 860 oboles au dernier jour mesuré, population de 1 247 (Delphis) à 1 268 (Agrotera) habitants par cité.
Le rapport du simulateur, configuration d'avant #714 contre configuration d'après, n'a aucun écart aux bancs à quatre et à douze cités, hors la marge du sel de Kallistè, qu'elle ne mesure plus.
Un test du banc vérifie que chaque scénario a un armateur pour chaque bien vital que le terroir d'une cité ne produit pas (sauf le bois, qu'une cité tire de ses voisines).

Calibrage à quatre cités (#283), éprouvé par le banc à quatre cités (`apps/api/src/balance-world.bench.ts`, graine fixe, 10 jours de mise en route puis 30 jours mesurés) :

- **Configuration.** Le banc joue la configuration initiale, salaires, marché du travail, transport, entretien et vétusté des biens et événements du monde compris (#668) ; il n'en remplace que la population des cités (divisée par huit), la dotation des maisons de son scénario (15 000 oboles, de quoi acquérir leurs sites et un navire dès les premiers jours), le prix d'achat et de rénovation des logements (divisés par cinq, rénovation au blé), et le simulateur le dit.
  Kallistè y joue le terroir de la configuration initiale, sans laine depuis #669 : aucune de ses maisons scriptées n'en tondait, et les mesures ci-dessous n'ont pas bougé.
- **Événements (#668).** Le banc planifie après chaque clôture les événements qu'elle aurait planifiés, sur sa graine fixe.
  Depuis #1188, qui décale le premier jour de deux semaines (voir les Jeux en 5.5), il en joue deux sur les jours mesurés : une sécheresse à Ampélos et une tempête Ampélos–Elaia.
  Avant, il en jouait sept en 40 jours : une bonne année à Elaia, deux tempêtes (Elaia–Halos, Elaia–Kallistè), deux sécheresses (Kallistè, pendant la mise en route ; Ampélos, qui n'a pas de champ) et deux caravanes (tissu à Elaia, vin à Halos).
  Le test du banc qui lit leur calendrier ne le fige plus : il vérifie qu'au moins un événement de la configuration commence sur les jours mesurés (#1310).
  La bonne année et les caravanes sont jouées par un second banc, celui des événements (#1310, `apps/api/src/balance-events.bench.ts`), dans le job `balance` de `ci`.
  Il rejoue le monde du banc à quatre cités, graine et 40 jours compris, avec une bonne année et une caravane qui surviennent chacune un jour sur quatre (`EVENTS_TRIAL`, durées et ampleurs de la configuration), sans sécheresse ni tempête.
  Les bornes du banc à quatre cités ne bougent pas : le second ne les remplace pas.
  Il garde du premier la cohérence du monde (grand livre rapproché, trésors des cités, couverture des besoins vitaux à 98 % au moins chaque jour, coût du panier de 0 à 2 %, population qui ne baisse pas, aucun site ni navire arrêté).
  Il borne en plus ce que les deux événements changent.
  Bonne année : le rendement des vergers d'une cité qui l'a connue dépasse ce que ses récoltes auraient rendu sans elle, sans dépasser l'ampleur la plus forte tirée, et celui d'une cité qui ne l'a pas connue, comme celui des champs, n'en change pas (mesuré : +2,85 % à Kallistè, +2,56 % à Ampélos, +1,03 % à Élaia).
  Caravane : sur les jours mesurés après la fenêtre de mise en place des stocks, les PNJ d'une cité achètent du bien demandé, en moyenne pendant la caravane, au moins la moitié de son ampleur de plus que hors caravane, et au plus une fois et demie la demande relevée de la plus forte ampleur (mesuré : de +32 % à +44 %, pour des ampleurs de 27 % à 44 %).
  Durée du banc des événements : de 10,8 à 12,4 minutes en local, pour une limite de 15.
- **Approvisionnement.** Kallistè et Elaia produisent pour elles et pour Ampélos et Halos, qui pêchent leur poisson ; trois armateurs par cité importatrice la ravitaillent par caboteur, un autre porte le vin de Kallistè à Elaia, un à Halos.
  Un armateur affiche ses prix : il vend les biens du panier à leur référence, le vin 52 oboles (ce qu'un tick du revenu des PNJ d'Ampélos ou d'Halos en paie), et n'achète jamais au-dessus de la référence.
  Chaque maison confie à un intendant ses récoltes, vendues à 90 % de la référence, et les biens du panier que font ses ateliers, vendus à leur référence.
  Le blé de Kallistè et d'Elaia couvre de 104 à 121 % de sa demande ; le pain, l'huile et le vin manquent un peu (deux moulins et un pressoir par cité, cinq chais à Kallistè), mais leurs intendants les vendent à la référence, et les armateurs n'en paient pas plus.
- **Mesure.** Le coût du panier ne bouge dans aucune cité, les besoins vitaux sont couverts à 98 % au moins chaque jour (98,3 % au plus bas, au dixième jour, chez les hippeis de Kallistè ; 100 % dans les trois autres cités), la population croît de 2,4 % dans chaque cité (de 2,35 à 2,36 %), aucun site ne s'arrête, et les marges des ateliers restent dans leur borne (#285 ; de 445 à 1 120 oboles, voir plus haut).
  Mesure du run `ci` 46606162520 (`main` au commit a5272e1, 1er décembre 2026).
  Les prix du panier sont donc ceux qu'affichent armateurs et intendants : la borne de 0 à 2 % vérifie que l'approvisionnement les tient et que chaque bien s'échange dans chaque cité à chaque fenêtre ; elle ne mesure pas l'inflation que produirait un marché sans prix affichés.
  Depuis #1244, le plancher de cette borne est de −5 points de base à douze cités.
- **Masse.** Une borne contre l'emballement : moins de +200 % sur les 30 jours mesurés, ce que ferait le seul revenu public sans aucun puits (+201 % mesuré à l'origine), et une création nette quotidienne des dix derniers jours d'au plus 110 % de celle des dix premiers.
  Mesure historique de #283 et #668, avant les liturgies de #721 (21 novembre 2026) : 99 % de création nette, masse en hausse de 178 % (le revenu public créait environ 52 700 oboles par jour, les puits en détruisaient environ 6 600).
  Mesure actuelle : voir « Calibrage des liturgies » plus bas (+16,9 %, 18 %).
- **Puits (#668).** Part de chaque puits dans la monnaie détruite des jours mesurés, à quatre cités (run `ci` 46606162520, a5272e1) : liturgies 80,6 %, entretien des sites 8,3 %, taxe de marché 6,3 %, grands travaux 1,5 %, fêtes 1,3 %, droit de port 0,5 %, entretien des navires 0,5 %, rénovations 0,4 %, provisions 0,3 %, entretien des biens 0,2 %.
  Mesure historique de #668, avant les liturgies : entretien des sites 41,6 %, taxe de marché 31,9 %, grands travaux 7,8 %, fêtes 7,7 %, droit de port 3,8 %, provisions 2,2 %, entretien des navires 2,2 %, rénovations 1,8 %, entretien des biens 0,9 %.
  Les achats de sites, de navires et de biens tombent dans la mise en route.
  La borne de −5 % à +25 % attendait les liturgies, que la feuille de route place en phase 3 (17).
  Le banc à douze cités la tient depuis #721 (« Calibrage des liturgies » plus bas).

Calibrage à douze cités (#712), éprouvé par le même banc avec `BALANCE_SCENARIO=twelve` (graine fixe, 10 jours de mise en route puis 30 mesurés), dans le workflow `balance-nightly` :

- **Où et pourquoi.** Le banc à douze cités joue chaque nuit et à chaque envoi sur `main`, sans bloquer les demandes de fusion ; un échec y laisse un job rouge sur `main`.
  Décision (#712) : il dure trop pour chaque demande de fusion (à la date de #712, 20 novembre 2026 : 36,2 minutes en local, où le banc à quatre cités en dure 10,9, soit environ 17 minutes en `ci` ; à `main` a5272e1, 24,7 minutes à douze cités et 7,8 à quatre), et le banc à quatre cités reste dans le job `balance` (celui à une cité, dans les tests d'intégration).
  Le workflow joue aussi le test du simulateur (#284) sur ce scénario (10 minutes en local, sous sa limite de 30) ; la commande `simulate` le joue avec `BALANCE_SCENARIO=twelve`.
  Un simulateur en mémoire, sans base, a été écarté (#904, ADR 0012) : les règles du jeu n'ont qu'une source, la base et le moteur, et le temps du banc est dans les allers-retours à la base, pas dans le calcul.
  Le simulateur joue à la place sa référence et sa candidate en parallèle.
- **Scénario.** La configuration initiale entière, ses vingt-trois routes (#707), la population de chaque cité divisée par huit, comme à quatre cités, dont les maisons et les armateurs restent.
  Dikaia fait le blé, le pain et le vin de Delphis, Gamelia ceux d'Emporion, Phrourion ceux de Myrrhinè et de Chalkeia ; Agrotera fait les siens ; 131 % de la demande de blé, de 99 à 124 % de celle de pain.
  Delphis, Emporion, Myrrhinè et Chalkeia pressent l'huile, pêchent le poisson ou raffinent le sel de leurs voisines ; une maison de plus pêche à Ampélos, une autre coupe le bois et tire l'argile de Gamelia à Halos.
  Le boulanger cuit son charbon et le garde : vendu, le surplus d'une charbonnière ferait tomber le prix du charbon du monde, et la marge de la filière sous sa borne (309 oboles au premier essai).
- **Armateurs.** Dix-sept caboteurs de plus : trois pour chaque cité ravitaillée en blé et en pain, quatre pour Chalkeia, qu'aucune cité à blé ne borde, par une escale à Myrrhinè (4.6), où l'armateur ne vend ni n'achète rien.
  Un relais porte pour une autre cité ce qu'un second armateur y apporte (le sel d'Elaia pour Dikaia, par Delphis) : la demande de la cité de relais compte celle de la cité servie.
- **Mesure.** Le coût du panier reste dans sa borne dans chaque cité, les besoins vitaux sont couverts à 98 % au moins chaque jour mesuré (98,6 % au dernier jour, les hippeis d'Agrotera), et aucun site ne s'arrête.
  Les quatre premières cités n'ont plus les mesures de #283, mais s'en approchent : couverture minimale de 98,3 % à Kallistè et de 100 % dans les trois autres, population en hausse de 2,35 à 2,36 %.
  La population des douze croît de 1,4 % (Delphis) à 2,4 %, 2,0 % à Chalkeia.
  Couverture minimale par cité sur les 30 jours mesurés : 100 % à Elaia, Ampélos, Halos, Gamelia, Myrrhinè et Emporion, 99,9 % à Chalkeia, 99,7 % à Delphis et à Phrourion, 99,6 % à Dikaia, 98,3 % à Kallistè, 98,1 % à Agrotera.
  Les marges des ateliers vont de 436 oboles (le chai) à 1 169 (le moulin), dans la borne de 421 à 1 685 : la médiane des dix-huit matières premières, toutes au terroir d'une cité, est de 842,5 oboles.
  Par cité, toutes recettes confondues, elles vont de 160 oboles (le pain, à Dikaia et à Gamelia) à 1 618 (la farine, à Agrotera) ; à quatre cités, de 231 (le charbon, à Elaia) à 1 617 (la farine, à Elaia).
  Mesure du run `balance-nightly` 46606162572 (`main` au commit a5272e1, 1er décembre 2026).
- **Masse.** Elle croît de 16,6 % sur les 30 jours mesurés (1 982 501 à 2 311 729 oboles), sous la borne de 25 % de #721.
  La création nette quotidienne des dix derniers jours vaut 52 % de celle des dix premiers (14 428 contre 27 588 oboles par jour), sous la borne de 110 %.

Paniers des classes aisées (#713, 5.2) : aucune maison des bancs ne fait encore les biens finis nouveaux, et la part publique des classes aisées garde leur revenu public d'un jour.
À la livraison de #713, les trois bancs gardaient leurs mesures et leurs bornes.
Les mesures à quatre et à douze cités ci-dessous sont celles de `main` au commit a5272e1 (#1103, runs `ci` 46606162520 et `balance-nightly` 46606162572).
À une cité : hausse du coût du panier de 0,08 %, besoins vitaux couverts à 99,1 % au moins, population de 9 775 à 10 236.
À quatre cités : coût du panier dans sa borne, besoins vitaux couverts à 98 % au moins chaque jour mesuré (100 % au dernier jour), masse +16,9 %, création nette des dix derniers jours à 18 % de celle des dix premiers.
À douze cités : coût du panier dans sa borne, besoins vitaux couverts à 98,6 % au moins au dernier jour mesuré, masse +16,6 %, création nette des dix derniers jours à 52 % de celle des dix premiers.
Seul l'arrondi de la part publique au point inférieur bouge la masse : 208 oboles de moins dans les douze cités au dernier jour (rapport du simulateur).

Maisons PNJ de secours dans la configuration initiale (#717, 8.3) : une filière par bien vital brut que le terroir d'une cité admet, quinze dans onze cités, réglées pour la cité entière.
Un champ récolte 240 blés par jour, une pêcherie 108 poissons, une saline 115 sels, pour une demande d'environ 4 385 blés, 687 poissons et 219 sels par jour dans une cité de 10 000 habitants : dix-huit champs, six pêcheries et deux salines, de quoi couvrir les besoins vitaux bruts de la cité sans joueur.
Leur dotation paie une semaine d'entretien et de salaires (7 500 oboles pour le blé, 3 000 pour le poisson, 1 000 pour le sel), sous un plafond de 15 000 oboles par maison ; elles vendent à leur prix de référence, comme le veut 8.3.
Retrait : au-dessus de 75 % des ventes du bien pour les joueurs, sur trois clôtures, deux clôtures de suite ; retour sous 25 %.
Les ventes des joueurs n'y comptent que si les PNJ les achètent, celles de la maison PNJ quel que soit l'acheteur (8.3, #1093).
Décision : le pain, fait d'intrants, n'a pas de filière de secours ; une maison qui achète farine et charbon au plus à leur référence ne tiendrait pas une cité sans meunier ni charbonnier, et le blé, vital lui aussi, la nourrit en attendant.
Les bancs jouent ces maisons à deux paramètres de scénario près : leurs sites divisés par huit comme la population (arrondis au-dessus), et sans règle de récolte, le banc récoltant leurs sites à l'heure de jeu.
Dans le scénario à douze cités, la maison d'Emporion qui raffinait le sel ne fait plus que pêcher : la saline PNJ tient le sel d'Emporion et celui que son armateur porte à Gamelia.
Le banc à une cité garde son scénario sans maison PNJ, et ses mesures : hausse du coût du panier de 0,08 %, masse de 4 149 089 oboles, comme avant.
À quatre cités, les sept maisons PNJ se retirent pendant la mise en route (pêcheries et salines au troisième jour, greniers au huitième depuis #1093, au septième avant).
Coût du panier dans sa borne, besoins vitaux couverts à 100 % au dernier jour mesuré (98,3 % au plus bas, au dixième jour, chez les hippeis de Kallistè), masse de +16,9 % (640 880 à 749 400 oboles), création nette des dix derniers jours à 18 % de celle des dix premiers (2 192 contre 12 040 oboles par jour), population de 1 260 à 1 263 habitants par cité au dernier jour.
À douze cités, les quatorze maisons des filières que les maisons scriptées tiennent se retirent du troisième au huitième jour ; la saline d'Emporion tient sa filière jusqu'au bout, et Emporion et Gamelia restent couvertes à 100 %.
Coût du panier dans sa borne partout, besoins vitaux couverts à 98,6 % au moins au dernier jour mesuré (les hippeis d'Agrotera).
Masse de +16,6 % (1 982 501 à 2 311 729 oboles), création nette des dix derniers jours à 52 % de celle des dix premiers (14 428 contre 27 588 oboles par jour), population de 1 249 à 1 272 habitants par cité au dernier jour.
Aucune ne s'est encore dissoute à la fin des bancs : leur stock, au prix de référence, se vend après celui des joueurs, à 90 % de la référence.

Inégalité des fortunes (#718) : le banc mesure chaque jour le Gini des fortunes de ses maisons, par cité et pour le monde, par `game.house_wealth`, et le rapporte au premier et au dernier jour mesurés, sans borne (journal du test et champ `gini` du fichier `BALANCE_REPORT`).
Le simulateur le compare de même (groupe `gini`, `gini/<cité>/first` et `gini/<cité>/last`).
Les mesures et les bornes des bancs ne changent pas : la mesure ne fait que lire.
Mesures des runs `ci` 46606162520 (quatre cités) et `balance-nightly` 46606162572 (douze cités), `main` au commit a5272e1, 1er décembre 2026, aux premier et dernier jours mesurés.
À quatre cités, le Gini du monde passe de 1 275 à 2 386 points de base, de 1 178 à 2 593 à Kallistè et de 1 092 à 1 880 à Ampélos.
À douze cités, il passe de 1 453 à 2 387 points dans le monde ; Emporion reste la plus égale (de 834 à 938), Phrourion finit la plus inégale (de 1 473 à 3 000), et aucune cité ne dépasse 3 000 points.
Mesure historique de #718 (21 novembre 2026), avant #714, #721 et #1093, périmée : de 2 305 à 3 966 points à quatre cités, de 2 476 à 3 886 à douze, Delphis et Chalkeia au-delà de 6 000 points.

Calibrage des liturgies (#721, 6.4) : le banc à douze cités tient de −5 % à +25 % de masse monétaire sur les 30 jours mesurés, borne écrite à la main dans `balance-world.bench.ts`.
Le banc à quatre cités garde sa borne de moins de 200 % ; il joue la même configuration, et sa masse croît de 16,9 % (640 880 à 749 400 oboles) contre 167,1 % avant #721.
Le banc à une cité joue les liturgies sans stratégie d'accomplissement : toutes ses maisons sont prélevées d'office, sa masse finale tombe à 1 837 291 oboles au lieu de 2 819 234 et `sink_liturgies` pèse 72,8 % de la monnaie détruite ; ses bornes tiennent, mais il ne couvre pas l'accomplissement.
Ces trois chiffres du banc à une cité sont ceux de #721 (21 novembre 2026) : ce banc ne tourne que dans les tests d'intégration, avec une base, et n'a pas été remesuré.

- **Configuration.** La configuration initiale désigne, à la première clôture de chaque saison, les dix maisons les plus riches de chaque cité dont la fortune liquide atteint 20 000 oboles (`housesPerCity`, `wealthFloor`).
  Le dû est 45 % de la fortune liquide (`dueShareBps`), entre 6 000 et 600 000 oboles, à régler en trois jours de jeu (`dueDays`).
  Une liturgie accomplie rapporte 100 Timè et 300 Charis, de l'ordre du seuil d'une grâce (300 à 600 Charis) ; une dérobade coûte 300 Timè (`honorGain`, `charisGain`, `evasionHonorLoss`).
  Le faste reste borné à autant que le dû (`maxSplendorBps` à 10 000).
- **Revenu public.** Le revenu public baisse en même temps : les parts publiques des classes passent à 70 % de celles d'avant (7 000, 6 083, 5 364 et 4 467 points), et Delphis, Emporion et Myrrhinè gardent 80 % de leur revenu d'avant (`npcPublicIncomeBps` de ces trois cités à 11 430 points).
  Raison : à 70 % partout, les bourses des PNJ de ces trois cités, que les salaires et l'hébergement des maisons ne remplissent pas assez, se vident, et la couverture des besoins vitaux y tombe de 92 à 96 % à partir du vingt-huitième jour.
  À quatre cités, 40 % du revenu d'avant fait tomber la couverture à 53 %, et 65 % la fait passer sous 98 % : le calibrage ne descend pas sous 70 %.
- **Poids des liturgies.** Le banc ne dépense pas sa fortune : ses maisons gardent en trésorerie ce que les PNJ leur paient, et la masse croît de ce que le revenu public crée moins ce que les puits détruisent.
  Les liturgies doivent donc détruire, chaque semaine, près de la moitié de la fortune liquide des maisons désignées.
  Banc à quatre cités, revenu public à 70 %, plancher de 20 000 oboles : un dû de 15 % de la fortune liquide laisse la masse croître de 77 %, 35 % de 28 %, 45 % de 18 %.
  Décision : 45 % de la fortune liquide par saison, et un plancher à 20 000 oboles.
  Un plancher de 5 000 oboles désigne des armateurs, dont la trésorerie est le fonds de roulement : le premier essai (20 % de la fortune) a désarmé le navire de l'un d'eux.
  Ces chiffres sont ceux d'un banc dont les maisons ne réinvestissent pas ; une partie réelle, où les joueurs acquièrent sites, navires et logements, appelle un dû moins lourd, que le tableau de bord de la phase 3 mesurera (remesure de #1029 plus bas).
- **Stratégie du banc.** Une maison scriptée désignée accomplit sa liturgie le matin de la désignation si sa trésorerie, hors séquestre, couvre le dû et trois jours de dépenses ; sinon elle s'y dérobe.
  Une maison sur quatre, au rang qu'elle a parmi toutes les maisons du banc, toutes cités confondues, s'y dérobe toujours (jamais un armateur, dont la trésorerie est le fonds de roulement).
  Jusqu'à #1029, une maison qui s'y dérobait gardait en trésorerie le dû que le prélèvement d'office lui prendrait, sans le dépenser.
  Depuis #1029, elle dépense comme les autres jusqu'à l'échéance, puis joue l'esquive par le séquestre : la veille, après ses achats du matin, elle met toute sa trésorerie au-delà de trois jours de dépenses dans un achat à une obole du bien le plus cher, que personne ne lui vend (`hideFromLevy`).
  Le prélèvement d'office, joué après l'entretien, annule l'ordre et reprend le séquestre (6.4) ; le banc vérifie qu'il en a caché, que la clôture a tout repris et qu'aucun achat caché ne reste ouvert après la clôture de son échéance.
  Aucun site ni aucun navire ne s'arrête dans le banc faute de trésorerie à cause d'une liturgie ; le banc le vérifie.
  Depuis #1150, une maison qui se dérobe joue l'une des trois esquives de la 6.4, selon son rôle et son rang (`evasionOf`) : une maison qui ne fait que récolter esquive par les stocks, les autres tour à tour par le séquestre et par le coffre.
  Par les stocks : la veille de l'échéance, le soir, elle achète ce que les autres maisons de sa cité ont encore en vente sous le prix de référence, au-delà de sa réserve et d'une journée d'intrants, hors de ce qu'elle vend elle-même (`stockFromLevy`) ; ses matinées le remettent en vente, jamais sous la référence.
  Par le coffre : à partir du jour de la finance, elle fonde une banque au capital minimal ; la veille de l'échéance, elle verse au capital toute sa trésorerie au-delà de sa réserve, et le matin où rien n'est dû elle retire ce que le prélèvement y a laissé, dans la limite de ses fonds propres (#1402) (`hideInVault`, `recoverVault`).
  Une autre maison sur quatre, au rang 2 modulo 4, réinvestit : une fois ses sites acquis, elle dépense chaque matin ce qui dépasse dix jours de dépenses courantes en biens que la cité détient et en navires marchands neufs, l'un puis l'autre (`reinvestMorning`).
  Elle détient au plus quatre biens, ceux de son logement compris (`ESTATES_MAX`), et achète au plus un navire (`FLEET_MAX`) ; au-delà, son surplus reste en trésorerie.
  Ses biens sont loués comme les autres ; ses navires restent à quai, et leur entretien compte dans sa réserve.
  Elle n'ajoute pas de site : un site de plus prendrait des travailleurs qu'un autre portefeuille attend.
  Le banc vérifie qu'au moins un prélèvement est partiel ou repris sur le coffre, et que le séquestre caché est repris (`drawnOboles` hors du capital repris au coffre, au moins `hiddenOboles`).
  Un achat caché que la clôture n'a pas eu à reprendre, la trésorerie couvrant tout le dû, ne compte ni comme caché ni comme une faute (`coveredOboles`) ; tout autre achat caché encore ouvert après la clôture fait échouer le banc.
- **Choix de l'esquive par les stocks (#1150).** Six façons de faire ont cassé une borne du banc, chacune par un mécanisme du marché.
  Bradée après un prélèvement partiel, la marchandise achetée a fait baisser le coût du panier d'Elaia de 31 points de base (banc des événements).
  Rachetée à un concurrent, elle a fait passer l'arriéré de la maison devant le sien : à prix égal, le carnet sert l'ordre le plus ancien, et un saunier d'Elaia n'a plus vendu un poisson du 15e jour au 38e, quand son site s'est arrêté faute d'entretien (banc à quatre cités).
  Gardée hors vente, elle a manqué aux PNJ le lendemain : les hippeis d'Elaia n'ont été couverts qu'à 91 % au jour 11 (banc à quatre cités).
  Revendue à son prix d'achat, elle est passée devant celle des charbonniers, qui ont baissé leurs prix sans vendre : la marge de `burn_charcoal` est tombée de 575 à 276 oboles, sous la moitié de la médiane (banc à douze cités).
  Achetée à la référence, elle a fait monter le prix moyen du sel de Halos le jour de l'achat, et la dérive du panier y est passée à −6 points de base (banc à quatre cités, plancher de 0).
  Achetée sous la référence mais sur un marché encombré, elle a fourni les seuls échanges du jour d'un bien à vil prix : la marge de `burn_charcoal` est restée sous la moitié de la médiane (328 oboles, banc à douze cités).
  Décision : la maison n'achète que sous la référence et au prix des échanges du jour de sa cité, entre le plus bas et le plus haut ; jamais un bien qui ne s'est pas échangé ce jour-là, ni un bien dont une offre reste sous le plus bas échange, ni ce qu'elle vend ; elle ne revend jamais sous la référence (`stockPurchases`).
- **Choix du réinvestissement (#1150).** Sans borne, une maison qui réinvestit a acheté jusqu'à trente navires, qui restent à quai : leur entretien a vidé sa trésorerie après une liturgie, et, à court, elle a vendu son charbon au plancher (au banc à douze cités, 256 navires achetés, et la marge de `burn_charcoal` à 328 oboles).
  Bornée à un navire, elle a reporté son surplus sur les biens : les douze biens d'une maison de Halos se sont rénovés en deux jours, et le blé de leur rénovation, payé au-dessus du prix des PNJ, a manqué aux thètes (94,61 % de leurs besoins le jour 23, banc à douze cités).
  Acheter un bien par matin n'y change rien : un bien s'use depuis l'ouverture de la partie, et ceux de la cité passent ensemble sous leur seuil.
  Décision : au plus un navire et quatre biens détenus ; ce choix du banc ne touche pas la configuration du jeu.
- **Stock gagé (#1150).** Le banc retranchait deux fois de ses ventes le stock gagé d'une maison : la base le retient déjà, comme une vente en attente (5.4).
  Le jour du gage, autant de stock libre restait hors du marché : au banc à quatre cités, le gage de 80 charbons de Kallistè, le jour 37, a retiré de la vente tout le charbon de la cité, et la couverture des hippeis est tombée à 73,28 % le jour 39.
  Depuis #1150, le stock gagé ne se retranche qu'une fois.
- **Remesure (#1029).** Banc à quatre cités, sur 30 jours mesurés : masse du monde à +16,9 %, avec ou sans l'esquive ; 45 liturgies accomplies (556 939 oboles), 18 éludées et prélevées d'office (270 997 oboles), aucune en partie.
  Les maisons qui éludent ont caché 673 104 oboles en séquestre, que la clôture a toutes reprises ; `sink_liturgies` pèse 80,6 % de la monnaie détruite.
  Banc à douze cités : masse du monde à +16,6 %, dans la borne de −5 % à +25 % ; 149 liturgies accomplies (1 806 532 oboles), 61 éludées (806 567 oboles prélevées, aucune en partie), 2 009 857 oboles cachées en séquestre et reprises.
  Création nette quotidienne des dix derniers jours à 52 % de celle des dix premiers (14 428 contre 27 588 oboles par jour) ; `sink_liturgies` pèse 80,1 % de la monnaie détruite ; aucun site ni navire arrêté ; 42,3 minutes en local, sous la charge d'autres bancs.
  Le banc à une cité, qui joue les liturgies sans stratégie d'accomplissement, finit toujours à 1 837 291 oboles, toutes ses maisons prélevées d'office.
  Décision (#1029) : le dû reste à 45 % de la fortune liquide ; le prélèvement reprenant le séquestre, l'esquive ne déplace pas la borne.
  Limite connue : les maisons du banc ne réinvestissent leur surplus que dans les logements qui rapportent (`balance/housing.ts`) ; libérées du dû mis de côté, celles qui éludent n'ont rien dépensé de plus, et la mesure est la même à l'obole près.
  Un banc où les maisons dépensent leur surplus restait à écrire : une dépense auprès de la cité détruit la monnaie que le dû aurait prise, et pourrait faire passer la masse sous −5 %.
  L'esquive par les stocks n'y était pas jouée, ni celle par le coffre ; #1150 joue les trois et les mesure (plus bas).
- **Réinvestissement et esquives (#1150).** Banc à quatre cités, run local du 3 décembre 2026 (`run20`, sur le commit de main 2e32bc6), 40 jours dont 30 mesurés, avec la perte d'essai.
  Masse du monde à +20,4 %, dans la borne de −5 % à +25 %, contre +16,5 % sans réinvestissement ni esquive nouvelle (run `ci` 47003994329, commit 0ce7aae).
  Liturgies : 37 accomplies (486 338 oboles), 24 éludées et prélevées d'office (347 117 oboles), aucune en partie ; cinq prélèvements ont repris 39 691 oboles au coffre de leur maison.
  Esquives : 395 246 oboles cachées en séquestre, toutes reprises (434 937 oboles ramenées à la trésorerie, dont 39 691 du coffre) ; 90 298 oboles versées au coffre ; 11 783 oboles dépensées en marchandise.
  Réinvestissement : 9 biens (7 800 oboles) et 4 navires (20 400 oboles) achetés du surplus.
  `sink_liturgies` pèse 78,8 % de la monnaie détruite, contre 77,9 %.
  Coût du panier de 0 à +1 point de base, une perte en mer (rang 815), 10,0 % de jours-cités excusés, aucun site ni navire arrêté.
  Le banc a duré 15,7 minutes en local, joué en même temps que trois autres bancs, pour une limite de 15 en `ci` ; seul sur la machine, il en durait 10,9 avec la borne de navires (`run17`).
  Banc à douze cités, run local `run20` sur le même commit : masse du monde à +20,0 %, dans la borne, contre +18,7 % sur main (banc de nuit 47004929941, commit 67837ba).
  Liturgies : 140 accomplies (1 778 832 oboles), 65 éludées et prélevées d'office (886 126 oboles), aucune en partie ; 21 prélèvements ont repris 245 902 oboles au coffre de leur maison.
  Esquives : 484 975 oboles cachées en séquestre, toutes reprises, et 31 179 qu'une trésorerie suffisante a laissées à leur maison (`coveredOboles`) ; 486 685 oboles versées au coffre ; 65 621 oboles dépensées en marchandise.
  Réinvestissement : 29 biens (27 000 oboles) et 15 navires (75 600 oboles).
  `sink_liturgies` pèse 77,7 % de la monnaie détruite ; marge de `burn_charcoal` à 587 oboles ; coût du panier de −4 à 0 point de base.
  Deux pertes en mer, 8,3 % de jours-cités excusés, sous la borne de 10 % que le banc de nuit de main dépasse (11,95 %, #1568) ; cette part suit les tirages de perte, et d'autres runs de #1150 l'ont mesurée à 15,0 % (quatre pertes) et 21,7 % (cinq).
  Le banc a duré 48,1 minutes en local, joué en même temps que trois autres bancs.
  Décision (#1150) : la borne de masse tient à quatre et à douze cités ; le dû reste à 45 % de la fortune liquide.
  Limites connues : le réinvestissement n'ajoute aucun site, et ses navires restent à quai, si bien qu'il ne joue que la dépense, pas le revenu qu'elle rapporterait ; les esquives entre complices de la 6.4 ne sont pas jouées : elles relèvent de #1596.
- **Armateurs (#1026).** Le banc ne dote plus ses armateurs : le fonds de roulement de 2 000 oboles que #721 leur ajoutait (`CARRIER_TOP_UP`) est retiré, un armateur vit de sa dotation de départ (15 000 oboles dans le banc) et de ses ventes.
  Mesure à quatre cités sans fonds de roulement, avant : 1 419 départs pour 72 692 unités, soit 51 unités par départ pour un caboteur de 300 ; variation de la trésorerie des armateurs, sur les dix derniers jours mesurés, de +13 oboles par jour en moyenne (de −191 à +193) ; aucun site ni navire arrêté.
  À douze cités, sur 20 jours (10 de mise en route, 10 mesurés), avant : de −214 à +534 oboles par jour pour 26 armateurs, −2 en moyenne, et −84, +73, −171 et −151 pour les quatre du relais de Chalkeia, qui finissait les 40 jours à 404 oboles avant #721 et à 10 avec un revenu public à 70 %.
  Cause : le prix de fret n'y est pas en cause, les frais le sont.
  Un armateur du banc vend à la référence et paie la taxe de marché de 5 % sur chaque vente, quand il achète à la référence : il ne gagne que l'écart des biens bruts, que les intendants vendent à 90 % de la référence.
  Ses frais sont forfaitaires : provisions et droit de port d'un départ (22 à 26 oboles), et chaque jour l'entretien de son navire, de son champ de départ et de ses travailleurs (environ 80 oboles).
  Or il partait dès ses achats faits, quatre à cinq fois par jour, même pour quelques unités : un armateur de sel, qui n'en porte que 25 unités par jour, payait 100 oboles de départs pour 175 oboles de marchandise.
  Décision : un armateur part quand sa soute est à moitié pleine ou après six heures d'attente, jamais pour avoir seulement fait ses achats.
  Après : 912 départs pour 71 466 unités (78 par départ), variation moyenne de +55 oboles par jour (de −137 à +435), le moins riche des dix armateurs finissant à 6 079 oboles ; coût du panier inchangé dans chaque cité, besoins vitaux couverts à 98,9 % au moins (le premier jour mesuré, 100 % ensuite), masse du monde à +16,4 % au lieu de +18,4 %, aucun site ni navire arrêté.
  Le banc borne désormais la variation moyenne de la trésorerie des armateurs : de zéro au moins sur les dix derniers jours mesurés.
  Décision (#1058) : la borne porte sur la fortune de négoce de l'armateur, non sur sa seule trésorerie.
  La fortune de négoce est sa trésorerie, plus sa marchandise de négoce au prix de référence (son stock dans les deux ports et sa cargaison en mer), hors la récolte de son site d'attache, qui ne se vend pas.
  Elle remet aussi en compte les liturgies que l'armateur a versées : c'est un devoir civique tiré sur les maisons riches, non une perte de négoce.
  Une seule, de 9 506 oboles, tombée sur un armateur de Halos dans les dix derniers jours mesurés du banc à quatre cités, faisait passer la moyenne de +71 à −34 oboles par jour.
  C'est une mesure plus juste du gain, non un relâchement : le seuil reste zéro, et la trésorerie reste publiée dans le rapport, à côté de la fortune.
  La trésorerie seule mélange le gain et le moment des achats.
  Elle variait de +21 à −13 oboles par jour en moyenne selon la durée jouée : le −13,1 vient du run nocturne à douze cités (run 44958652403), le +21 d'une mesure à quatre cités.
  Pour un armateur, elle variait de ±700 oboles par jour selon le stock qu'il tenait le soir.
  Un armateur qui a acheté avant la clôture a moins de monnaie et plus de marchandise, sans avoir rien perdu.
  Le nouveau test ne laisse pas passer une perte réelle : un armateur qui ne gagne pas ses frais (environ 85 oboles par jour pour son navire et son site, et 60 de départs) voit sa fortune baisser.
  Les autres bornes du banc, la couverture des besoins vitaux comprise, sont inchangées.
  Mesure à douze cités avant : trésorerie de −13,1 oboles par jour en moyenne (run 44958652403, f9e02e7).
  Cause mesurée : chaque armateur paie environ 85 oboles par jour de frais fixes et environ 60 de départs, la récolte de son site d'attache ne se vend pas, et sa marge de négoce est d'environ −42 par jour avec des départs à vide.
  Correction du scénario du banc : l'armateur de sel d'Elaia vers Kallistè rejoint celui de vin de Kallistè vers Elaia, qui porte le sel au retour (un navire de moins, chargé dans les deux sens).
  Cause mesurée de la couverture de Halos à douze cités : au vingt-deuxième jour, la couverture des thètes y tombait à 74,8 %, parce que le blé du quai arrivait à zéro pendant une à cinq heures avant chaque grappe de navires.
  Halos est à neuf heures de mer d'Elaia, ses trois navires font l'aller et retour en 24 ou 25 heures, et leurs soutes de 300 unités portent 860 des quelque 900 unités demandées par jour : aucune marge.
  Par ailleurs, l'armateur calculait sa cargaison d'après le stock du quai au départ, sans compter ce que la cité consomme pendant la traversée.
  Correction : un stock visé à l'arrivée qui ajoute la consommation de la traversée (`stockTarget`), et, à douze cités seulement, quatre navires pour Halos.
  Un seul des deux ne suffisait pas : le quatrième navire seul laissait 93,5 % de couverture au vingt-deuxième jour.
  Avec les deux, le banc de nuit à douze cités est vert (run 46503719797, c03cf7d, 31 minutes) : couverture des besoins vitaux à 98 % au moins chaque jour mesuré, dont Halos.
  Sa fortune de négoce moyenne est de +35,2 oboles par jour pour 27 armateurs (de −134 à +461), et sa trésorerie de +28,9.
  Le banc à quatre cités garde trois navires pour Halos.
  Le banc à quatre cités, sur 30 jours mesurés : fortune de négoce de +71 oboles par jour en moyenne (de −134 à +346, avec les liturgies remises en compte), contre −27 à −38 sans attente de sept heures, le départ à vide interdit ou le scénario retouché ; couverture des besoins vitaux inchangée.
  Essai écarté : vendre la récolte du site d'attache, sans effet sur la marge, et qui désarme un navire (`SHIP_LAID_UP`).
  Essais écartés, à quatre cités : un fret de 5 % sur les prix de vente (arrondis à l'obole, le blé et le sel n'y gagnent rien) enrichit les armateurs de pains, d'huile et de poisson, mais la couverture d'Ampélos tombe à 91,9 % au trente-cinquième jour ; 10 % de fret la font passer à 95,1 % en 20 jours ; une attente de 12 heures avec 5 % de fret, à 85,4 %.
  La demande des PNJ baisse avec le prix (5.2) : sans marge de couverture au-dessus de 98 %, l'armateur ne peut pas se payer par un fret plus cher.
  Limite connue : l'armateur de sel d'Halos vers Ampélos reste déficitaire en trésorerie, de 137 oboles par jour ; 175 oboles de marchandise par jour ne paient pas 80 oboles de frais fixes.
  Il finissait les 40 jours à 6 900 oboles, de quoi tenir au moins 50 jours de plus.
  Celui d'Elaia vers Kallistè (123 oboles par jour avant #1058) a rejoint l'armateur de vin, qui porte son sel au retour.
  Un armateur du jeu réel qui ne porte qu'un bien rare doit lui adjoindre d'autres cargaisons, ce que le banc ne joue pas.
  Le banc de nuit à douze cités tient la même borne (run 46503719797, ci-dessus).
- **Mesure à douze cités, historique de #721 (21 novembre 2026), remplacée par la mesure de `main` ci-dessous.** Masse du monde de 2 050 041 oboles au premier jour mesuré à 2 335 288 au dernier jour mesuré, soit +15,4 % ; avant, 6 695 725 oboles au dernier jour mesuré (+163,9 % dans la mesure de #717, qui n'avait pas le fonds de roulement des armateurs).
  Cette mesure comptait les 52 000 oboles de fonds de roulement des 26 armateurs, que le banc ne verse plus depuis #1026.
  Création nette quotidienne des dix derniers jours à 50 % de celle des dix premiers (14 061 contre 27 984 oboles par jour).
  Part de `sink_liturgies` dans la monnaie détruite des jours mesurés : 79,4 %, aucune avant.
  Liturgies jouées sur les 40 jours : 150 accomplies (1 811 554 oboles) et 61 éludées, prélevées d'office (803 441 oboles), aucune en partie.
  Gini des fortunes du monde : de 2 197 à 3 843 points avant, de 1 950 à 2 628 après (sans borne).
  Coût du panier inchangé dans chaque cité, besoins vitaux couverts à 98,1 % au moins (comme avant : les hippeis d'Agrotera) et à 98,9 % à Chalkeia, pour une borne de 98 %, population de 14 833 à 15 167 habitants (15 167 au dernier jour avant), aucun site arrêté, marges des ateliers inchangées.
  Durée du banc : 37,9 minutes en local, pour une limite de 45.
  Le rapport du simulateur, configuration d'avant contre configuration d'après, est joint à la demande de fusion de #721.
- **Mesure à douze cités sur `main`.** Run `balance-nightly` 46606162572, commit a5272e1, 1er décembre 2026, 40 jours dont 30 mesurés.
  Liturgies : 149 accomplies (1 806 532 oboles) et 61 éludées, prélevées d'office (806 567 oboles), aucune en partie ; `sink_liturgies` pèse 80,1 % de la monnaie détruite.
  Gini des fortunes du monde : de 1 453 à 2 387 points.
  Couverture des besoins vitaux à 98,1 % au moins (Agrotera) ; coût du panier dans sa borne partout, aucun site arrêté, durée du banc de 24,7 minutes.
- **Limite levée (#1093).** La fortune comptait les marchandises en mer au prix observé de leur cité d'arrivée : un départ juste avant la désignation vers une cité sans prix observé les faisait disparaître de la fortune.
  Depuis #1093, la désignation et le dû se règlent sur la fortune liquide (6.4), où ni stocks ni cargaisons ne comptent.
- **Limite levée (prélèvement non couvert, #1029).** En vraie partie, rien ne retient une maison de dépenser le dû d'une liturgie qu'elle élude.
  Le prélèvement d'office, joué avant l'entretien, pouvait alors vider sa trésorerie : ses sites s'arrêtaient, et un prêt du temple pris juste après tombait en défaut.
  Depuis #1029, il est la dernière étape de la clôture et ne prend que ce que l'entretien et l'échéance des prêts laissent (plus haut, « Liturgies »).

Calibrage de la phase 3 (#764, 5.4 et 4.6) : les prêts du temple, les banques, les risques en mer et la galère d'escorte entrent par la configuration initiale, et le banc à douze cités les joue.

- **Configuration.**
  Temple (`templeTreasury`) : taux directeur de 8 % l'an (800 points de base), durées de 7, 14 et 28 jours, plafonds du principal de 3 000, 8 000, 20 000 et 50 000 oboles aux paliers de Timè de 0, 100, 300 et 1 000.
  Une maison sans Timè emprunte déjà au premier palier ; une liturgie accomplie (100 Timè) ouvre le suivant ; une dérobade (300 Timè perdus) la fait tomber sous le premier palier, et le temple lui est fermé.
  La perte de Timè d'un défaut restait nulle et la marque de déshonneur de 28 jours : ces deux paramètres n'étaient pas ceux de ce ticket ; #765 porte la perte à 300 Timè, autant qu'une dérobade à une liturgie.
  Banques (`banks`) : droit de fondation de 1 500 oboles, capital minimal de 10 000, réserve de 20 % des dépôts, taux de dépôt de 1 % à 10 % l'an, taux de prêt de 5 % à 120 % l'an.
  Un prêt gagé du banc est au taux bas de 5 %, sous les 8 % du temple, qui prête sans gage mais plafonné par la Timè.
  Le taux de prêt le plus haut est celui d'un prêt maritime d'un jour : 0,33 % de prime, de l'ordre du risque d'une traversée (le prêt maritime est l'assurance du jeu, 5.4).
  Routes (`ships.routes`) : 0,03 % de risque de perte par heure de route (de 0,09 % à 0,27 % la traversée), et un point de plus pendant une tempête de la route.
  Galère d'escorte (`ships.classes`) : aucune cargaison, vitesse de 12 000, 3 600 oboles à l'achat, 36 par jour d'entretien (six marins au salaire de 6), des provisions de sa classe sur chaque route, aucun droit de port, six dixièmes du risque retirés à son convoi.
- **Le banc.**
  Les maisons scriptées empruntent au temple (une sur quatre, au plafond de son palier, pour sept jours, et elle recommence dès qu'elle ne doit plus rien), fondent des banques (dans Kallistè, Dikaia et Emporion, la maison la plus riche qui peut payer droit et capital au-delà de sa réserve), déposent (une sur quatre, une fois, le tiers de sa trésorerie disponible) et empruntent sur gage (une sur cinq, la moitié de son stock libre d'un bien qu'elle produit, pour 14 jours).
  Une ligne d'au moins trois armateurs arme une galère d'escorte pour son premier armateur, et son deuxième prend un prêt maritime d'un jour à chaque départ chargé, sur la moitié de la valeur de référence de la cargaison.
  Aucune maison ne dépense ce qu'elle doit : la trésorerie de décision du banc déduit le reste dû de ses prêts, si bien que chaque échéance est prélevée et qu'aucun prêt ne passe en défaut.
  Les coffres des banques comptent dans la masse monétaire du rapprochement, le droit de fondation est un puits (`sink_bank_charter`), et le banc lit les intérêts et le principal du temple sur la table des prêts avant de les rapprocher du grand livre.
  Il rapporte le net de `faucet_temple_loans` (sur les jours mesurés : le principal dû à la fin de la fenêtre, moins celui dû à son début) et de `sink_temple_interest` (les intérêts détruits) sur les jours mesurés, et vérifie que des prêts du temple ont été pris et remboursés, qu'aucun n'est en défaut, qu'une banque est fondée, que des maisons y déposent et y empruntent, que des galères escortent, que des prêts maritimes sont pris et, à douze cités, que les risques des voyages chargés font attendre au moins une cargaison perdue en mer.
  Il rapporte les pertes réelles sans en exiger : deux pertes pour 2,5 attendues sont une partie ordinaire.
  Depuis #1268, les tirages suivent le rang des voyages dans le monde (4.6), que la graine fixe : une graine donnée joue toujours les mêmes pertes, une autre graine en joue d'autres.
- **Effet du taux directeur.**
  Banc à quatre cités, mêmes 27 prêts du temple (226 000 oboles prêtés en tout, 24 000 encore dus à la fin), taux directeur de 400, 800 puis 1 600 points de base : 161, 299 et 588 oboles d'intérêts détruits sur les 30 jours mesurés (2, 3 et 6 points de base de la monnaie détruite), masse monétaire à +16,35 %, +16,34 % et +16,31 %.
  Chaque tranche de 100 points ajoute environ 37 oboles d'intérêts détruits et ôte environ 23 oboles à la masse : le levier est linéaire, et trop faible pour peser sur la masse à cette échelle, où une maison emprunte 3 000 à 20 000 oboles pour une fortune de dizaines de milliers.
  Décision : 8 % l'an, le taux d'un prêt sans gage (le temple ne saisit rien, il plafonne par la Timè), au-dessus des 5 % d'une banque qui prête sur gage et des 1 à 10 % qu'une banque sert à ses déposants ; plus bas, le temple serait un crédit presque gratuit.
  Le banc n'emprunte pas moins quand le taux monte : l'effet du taux directeur sur la demande de crédit, donc sur l'inflation, reste à lire sur de vrais joueurs.
- **Mesure à douze cités.**
  Run local du 1er décembre 2026, 40 jours dont 30 mesurés, qui a duré 53,7 minutes sous la charge de la machine (24,7 minutes sur `main`, au nightly).
  Besoins vitaux couverts à 98,1 % au moins chaque jour mesuré (Agrotera), coût du panier dans sa borne partout, aucun site ni navire arrêté.
  Masse du monde de 1 964 151 à 2 272 225 oboles, soit +17,2 % (+16,6 % sur `main`), dans la borne de −5 % à +25 % ; création nette quotidienne de 33 308 oboles par jour pour les dix premiers jours mesurés et de 3 808 pour les dix derniers.
  Temple : 87 prêts (832 000 oboles prêtés en tout), net du robinet `faucet_temple_loans` de +107 000 oboles sur les jours mesurés (principal dû à la fin de la fenêtre moins celui dû à son début) et du puits `sink_temple_interest` de 1 081 oboles (3 points de base de la monnaie détruite).
  Banques : deux fondées (Kallistè et Dikaia ; aucune maison d'Emporion ne paie droit et capital au-delà de sa réserve), 15 dépôts (76 265 oboles), 36 prêts gagés (37 128 oboles), 499 prêts maritimes (360 042 oboles).
  Aucun prêt n'est en défaut : 592 sont remboursés, 30 en cours.
  Mer : 6 galères d'escorte armées pour 669 départs escortés, 2 voyages perdus en mer pour 2,5 attendus, aucun prêt maritime éteint.
  Fortune de négoce des armateurs : +19 oboles par jour en moyenne (+35,2 sur `main`), trésorerie +22.
- **Pertes en mer et couverture.**
  Jusqu'à #1268, les tirages des pertes venaient des identifiants des voyages, que le banc ne fixait pas : la partie changeait d'une exécution à l'autre, et les mesures qui suivent sont celles de parties différentes.
  À 0,2 % de risque par heure, trois parties à quatre cités ont perdu de 3 à 6 voyages, et l'une a fait tomber la couverture de Halos à 97,4 % au quinzième jour ; la partie à douze cités, celle de Chalkeia à 95,5 %.
  À 0,1 % par heure, une partie à douze cités a perdu 12 voyages et fait tomber celle de Chalkeia à 95,9 % au vingt-troisième jour, quatre jours après une livraison perdue vers Myrrhine.
  À 0,03 % par heure, elle en a perdu deux, dont une livraison vers Myrrhine, et la couverture de Chalkeia est tombée à 97,0 % deux jours après : les armateurs de Myrrhine et de Chalkeia achètent à Phrourion les mêmes biens, et ceux de Myrrhine rachètent ce que la perte leur a ôté.
  Décision : une cité privée d'une livraison par une perte en mer, celle d'arrivée ou une que la cité de départ de la cargaison approvisionne par ses armateurs (`linkedCities`), n'est exigée qu'à 90 % de couverture le jour prévu de l'arrivée et les cinq suivants (`excusedByLoss`) ; les autres jours, la borne de 98 % reste entière.
  #1244 resserre ce plancher à 95 % (voir « Suites de la relecture »).
  Jusqu'à #1244, les approvisionnements du banc n'avaient aucune marge (5.5, « Armateurs ») : une cargaison de 300 unités perdue vers Halos ou Chalkeia manquait pendant le trajet suivant.
  Un joueur s'en couvre par un stock plus grand, une galère d'escorte, qui réduit le risque, ou un prêt maritime, qui reporte la perte sur la banque.
  En CI, le banc à quatre cités est ensuite tombé deux fois sous ce plancher de 90 % après une perte (Halos, 85,1 % au jour 22 puis 86,6 % au jour 15), une exécution sur deux environ.
  Décision provisoire (#1272) : jusqu'au tirage reproductible des pertes (#1268), le banc à quatre cités de la CI a joué une mer sans pertes.
  #1268 lui rend les risques de la configuration, et le simulateur aussi : à graine égale, une partie rejoue les mêmes pertes.
  À la graine du banc (`banc-equilibrage-281`), 938 voyages, dont 187 d'escorte, font attendre 0,78 perte et n'en perdent aucune, à chaque exécution, si bien qu'aucun des 101 prêts maritimes ne s'éteint : la couverture la plus basse est celle des hippeis de Kallistè, 98,3 % au dixième jour, comme avant les pertes (#283).
  La partie de la CI ne jouait donc pas le cas où une perte fait tomber Halos sous 90 % ; une autre graine, ou un calibrage qui change l'ordre des départs, pouvait le jouer, et le faisait alors à chaque exécution.
  #1244 le joue (voir « Suites de la relecture »).
- **Suites de la relecture (#1244).**
  L'état du banc n'est plus celui du module : le reste dû des prêts de chaque maison est tenu par le monde joué (`City.owed`), si bien que deux mondes d'un même processus ne se voient pas.
  Le banc borne la part des jours-cités qu'une perte en mer excuse de la borne de 98 % à 10 % (`EXCUSED_SHARE_MAX_BPS`), pour que la grâce ne vide pas la borne sans que rien ne le signale.
  Il borne aussi à 10 % de la masse de fin de partie le principal du temple encore dû (`TEMPLE_EXPOSURE_MAX_BPS`, voir « Défaut sans perte de Timè » plus bas).
  Les 938 voyages de #1268 sont ceux d'avant #765 ; depuis, la partie à quatre cités en compte 945 sur les jours mesurés, et le commentaire de `LOSS_TRIAL` donne ce nombre.
  Perte jouée à quatre cités : le banc relève de 24 à 48 points de base le risque de la route d'Elaia à Halos (`LOSS_TRIAL`) ; la configuration du jeu ne change pas.
  Depuis #1150, la perte d'essai est celle du voyage de rang 815, d'Elaia à Kallistè, tiré à 178, le 34e jour : le banc relève le risque de cette route de 12 à 204 points de base (`LOSS_TRIAL`), sous le tirage suivant de la route (233).
  Les esquives et le réinvestissement ont changé le rang des voyages, et aucun voyage de la route ne tirait plus sous le risque de 55 points de base qui perdait le rang 902.
  À la graine du banc, le voyage de rang 523, d'Elaia à Halos, est tiré à 46 sur 10 000 : il perd sa cargaison au 23e jour, seule perte de la partie (1,23 attendue).
  Le banc exige désormais une perte jouée à quatre cités : un calibrage qui change le rang des voyages le dit, et le risque d'essai se choisit alors de nouveau sur les tirages de la graine.
  Sans marge de stock, cette perte arrête au 32e jour le site d'un fermier d'Elaia, dont l'entretien n'est pas payé, et le banc échoue.
  Marge de stock : les armateurs visent un jour de demande de plus à l'arrivée à Halos, et à Chalkeia à douze cités (`STOCK_MARGIN_DAYS`, `stockTarget`) ; c'est un choix du banc, comme `TARGET_DAYS`, que le joueur fait par un stock plus grand (plus haut).
  Avec elle, la même perte n'arrête rien : la couverture de Halos reste à 100 % chaque jour, un prêt maritime est éteint et 1 328 oboles sont passés en pertes à la banque.
  Mesures à quatre cités avec la perte et la marge : masse du monde à +16,2 % sur les 30 jours mesurés (+17,5 % sans perte ni marge), fortune de négoce des armateurs de +43 oboles par jour, besoins vitaux couverts à 98,3 % au moins (hippeis de Kallistè, au 10e jour), exposition du temple de 535 points de base.
  À douze cités, avec la marge, la graine joue deux pertes, de Myrrhinè vers Chalkeia au 14e jour et de Gamelia vers Emporion au 31e, et aucune cité ne passe sous 98,1 % de couverture : la marge les absorbe, et la grâce n'y sert pas.
  Plancher de la grâce : de 90 % à 95 % (`LOSS_GRACE_COVERAGE_BPS`).
  Le pire creux mesuré, 95,5 % à Chalkeia, l'était à 0,2 % de risque par heure, vingt fois le risque retenu (0,03 %), et sans marge de stock ; la partie mesurée à douze cités avec la marge et le risque retenu reste au-dessus de 98 % (98,1 % au plus bas).
  Part des jours excusés : 10,0 % à quatre cités (une perte excuse Halos et Kallistè six jours chacun, sur 120 jours-cités) et 6,7 % à douze cités (deux pertes) ; une seconde perte à quatre cités dépasse la borne, et le banc échoue plutôt que de la laisser vider.
  Fortune de négoce des armateurs : la cargaison perdue dans les dix derniers jours est rendue à la variation de leur fortune (`lostCargoPerCarrier`).
  À douze cités, la perte de Gamelia vers Emporion (2 346 oboles au prix de référence, au 31e jour) coûte 8,1 oboles par jour en moyenne aux 29 armateurs : la variation est de −3,7 oboles par jour avec la perte et de +4,4 sans elle ; la borne de 0 la refuserait, pour un risque du métier que les routes chiffrent et que le prêt maritime reporte sur la banque.
  La correction compte un peu deux fois quand un prêt maritime est éteint : la cargaison est rendue en entier alors que l'emprunteur est quitte de sa dette ; l'écart est au plus le principal de ce prêt, et la borne n'en devient que plus indulgente de ce montant.
  Coût du panier : à douze cités, le plancher de sa hausse passe de 0 à −5 points de base (`BASKET_DRIFT_MIN_BPS`), le plafond de 200 points ne bouge pas.
  À douze cités, avec la marge de stock, Elaia mesure −1 point de base (une baisse de 0,01 %, le rapport étant arrondi au point le plus proche) et les onze autres cités 0 ; sans la marge, aucune ne baissait.
  Le banc à quatre cités mesure 0 partout et garde le plancher de 0.
  Mesure à douze cités (#1244), run local du 2 décembre 2026, 40 jours dont 30 mesurés, avec la marge de stock et la perte en mer jouée par la graine : masse du monde à +18,7 % (2 290 215 oboles au dernier jour), création nette de 33 899 oboles par jour les dix premiers jours mesurés et de 6 410 les dix derniers.
  Besoins vitaux couverts à 98,1 % au moins (hippeis d'Agrotera, au 38e jour), coût du panier inchangé sauf Elaia (−1 point de base), aucun site ni navire arrêté, marges des ateliers de 437 à 1 218 oboles.
  Temple : 87 prêts ; le principal dû varie de +124 000 oboles sur les jours mesurés (net du robinet `faucet_temple_loans`) et reste de 169 000 oboles à la fin de la partie (le solde de fin, qui compte les prêts d'avant la fenêtre) ; deux banques, 500 prêts maritimes dont un éteint (239 oboles passés en pertes à la banque).
  Dix-sept présages, seize évités, aucune sanction ; Jeux : 5 250 oboles.
  Fortune de négoce des armateurs : −3,7 oboles par jour (+4,4 une fois rendue la cargaison perdue à Gamelia), contre +3 sans la marge ni la correction.
  Défaut sans perte de Timè : le ticket partait d'un défaut qui ne coûtait rien en Timè ; #765 l'a porté à 300, autant qu'une dérobade, et la configuration initiale le fixe ainsi.
  Une maison neuve emprunte au temple sans gage, 3 000 oboles au premier palier ; un défaut lui ôte 300 Timè, la fait tomber à −300, sous le premier palier, et le temple lui est fermé tant qu'elle n'a pas accompli trois liturgies de 100 Timè (`finance.test.ts`).
  Ce que le temple ne récupère pas reste en circulation : la monnaie créée par `faucet_temple_loans` n'est détruite que par le remboursement, si bien que le principal encore dû est ce que des défauts simultanés laisseraient en circulation, au plus.
  Le banc ne joue aucun défaut (hors périmètre), mais il mesure cette exposition, le principal du temple encore dû à la fin de la partie, et la borne à 10 % de la masse de fin de partie (`TEMPLE_EXPOSURE_MAX_BPS`).
  Mesures : 535 points de base à quatre cités (39 000 oboles sur 729 116) et 738 à douze (169 000 sur 2 290 215).
  Elles portent sur le principal dû en fin de partie, non sur son pic : le banc ne relève pas le maximum atteint pendant la partie.
  Décision : le risque est mesuré et borné ici, et n'est renvoyé à aucun autre ticket.
  Durée du banc à douze cités : la limite reste à 45 minutes et le délai du job à 60.
  Le nightly de `main` a mis 19,5 minutes (b83b9cd), 21,3 minutes avec #765 (e4a4561) et 31,9 minutes au pire passage du 2 décembre (8fa3f17, sur un runner plus lent) : la limite garde 13 minutes de marge sur le pire.
  Les 53,7 minutes de #764, les 42,1 et 45,9 minutes de #765 sont des runs locaux, sur une machine que d'autres bancs chargent ; ils ne mesurent pas le nightly.
  Run local de #1244 : 44,9 minutes (37,8 minutes à un passage précédent), avec la marge de stock et deux pertes, sous la charge d'un banc à quatre cités et d'autres sessions ; il passe donc de justesse sous 45 minutes dans ces conditions, que le nightly n'a pas.
  Règle : si deux passages de suite du nightly dépassent 40 minutes, la limite passe à 60 minutes et le délai du job à 75, avant que le banc ne devienne rouge sur `main`.
- **Limites connues.**
  Le banc ne joue aucune demande de crédit : ses maisons empruntent quel que soit le taux, si bien qu'il mesure ce que le taux directeur coûte et détruit, et non ce qu'il retient d'emprunteurs (l'effet du taux sur l'inflation passe par cette demande, que seuls de vrais joueurs montrent).
  Aucune maison du banc ne se met en défaut : la saisie d'un gage, le défaut d'un prêt maritime et la ruée sur une banque restent couverts par les tests d'intégration, non par le banc.
  Les maisons du banc n'investissent pas ce qu'elles empruntent : le principal reste en trésorerie, et la masse monétaire croît de ce qui reste dû.
  Le banc ne garantit pas une perte en mer réelle : il exige que les risques des voyages chargés en fassent attendre au moins une, si bien qu'environ une graine sur douze n'en joue aucune.
  L'extinction d'un prêt maritime sur une cargaison perdue n'est couverte que par les tests d'intégration (`bottomry-arrivals.integration.test.ts`), non par le banc.

Calibrage de la phase 3 (2/2, #765, 7.2, 8.1, 6.3 à 6.6) : Timè, Hybris et Némésis, marchands, récompenses des Jeux, ostracisme, ligues et conflits entrent par la configuration initiale, et le banc à douze cités joue l'Hybris, Némésis, les marchands et les Jeux.

- **Configuration.**
  Timè : un mandat d'archonte mené à son terme rapporte 200 Timè, deux liturgies ; un prêt du temple en défaut en coûte 300, autant qu'une dérobade.
  Hybris (7.2) : 200 points par jour et par part entière d'un marché au-delà de 35 %, 200 par médiane de fortune au-delà de trois, 500 par liturgie prélevée d'office ; 500 de moins par liturgie accomplie, un point de moins par obole offerte, 130 de déclin par clôture ; présage au-delà de 3 000.
  Marchands (8.1, 7.4) : le phénicien (huile achetée, étain vendu) et le pontique (blé vendu de 90 à 110 % de la référence, vin acheté), chacun une chance sur quatre par jour.
  Jeux (6.6) : 3 000, 1 500 et 750 oboles aux trois rangs de chaque épreuve.
  Décrets (6.3 à 6.5) : ostracisme, quatre décrets de ligue et contribution, déclaration de conflit et paix ouverts ; remise de moitié du droit de port dans une ligue, hégémon élu comme un archonte, tribut du dixième du trésor, 100 Timè par contributeur.
- **Le banc.**
  Il ramène chaque échange à son jour de jeu, que la jauge d'Hybris lit entre deux instants de clôture, et date de l'heure de jeu les offrandes qu'il fait.
  Une maison avertie offre au dieu de sa cité, le jour du présage ou le lendemain, de quoi ramener sa jauge sous le seuil, moins une dérobade : le banc joue la redistribution, et vérifie qu'aucune sanction ne frappe.
  Il planifie les escales des marchands sur les tirages du jeu, leurs quantités divisées comme la population ; une maison vend à un marchand la moitié de son stock libre d'un bien qu'elle n'emploie pas, au plus son prix demandé du jour, achète ses intrants, et un armateur achète ce qu'il livre, au plus au prix de sa source.
  Les Jeux sont ceux de la configuration : seule l'épreuve des heures de mer classe des maisons du banc, dont les autres flux sont datés de l'heure réelle.
  Le banc ne propose ni ostracisme, ni décret de ligue, ni conflit : ces valeurs viennent des spécifications (saison et année de 6.4, mandat de l'archonte, bornes des grands travaux).
- **Hybris.**
  Le banc est bien plus concentré que le jeu : 22 maisons sur 27 à quatre cités, 65 sur 87 à douze, y vendent seules au moins un bien dans leur cité, 6 500 points au-delà du seuil par jour et par marché.
  Décision : le déclin vaut le gain d'un marché tenu seul ; deux marchés tenus seuls montent la jauge de 130 points par jour, au seuil en 23 jours.
  Un premier essai à 1 000 points par dérobade, l'offrande visant le seuil sans marge, a fait recevoir seize présages à six maisons du banc à quatre cités, dont cinq qui se dérobent toujours ; cinq sanctions ont frappé, dont une désertion qui a arrêté un atelier, ce qui fait échouer le banc.
- **Mesure à quatre cités.**
  Masse du monde à +17,5 % sur les 30 jours mesurés (737 127 oboles au dernier jour ; +16,9 % à `main` a5272e1) ; coût du panier inchangé dans chaque cité ; besoins vitaux couverts à 98,3 % au moins (hippeis de Kallistè, au 10e jour du banc) ; fortune de négoce des armateurs de +43 oboles par jour ; 13,5 minutes.
  Six présages, à l'arboriculteur de Kallistè (olives et raisin, quatre) et à l'armateur de vin d'Elaia (deux), cinq évités par 5 212 oboles d'offrandes, le dernier encore en attente ; deux maisons au deuxième palier, quatre au premier.
  Dix-huit escales, quatre ventes aux marchands (1 373 oboles) et quatre achats (3 645 oboles) ; Jeux : une Olympiade conclue, trois rangs payés, 5 250 oboles.
- **Mesure à douze cités.**
  Runs locaux du 2 décembre 2026, 40 jours dont 30 mesurés : 42,1 minutes seul, pour une limite de 45, et 45,9 minutes au premier passage, sous la charge de deux bancs à quatre cités ; mêmes mesures.
  Masse du monde à +18,3 % sur les 30 jours mesurés (2 293 840 oboles au dernier jour ; +17,2 % avec #764), dans la borne de −5 % à +25 % ; création nette quotidienne de 33 196 oboles pour les dix premiers jours mesurés et de 5 275 pour les dix derniers.
  Besoins vitaux couverts à 98,1 % au moins (hippeis d'Agrotera, au 38e jour du banc), coût du panier inchangé partout, aucun site ni navire arrêté, marges des ateliers de 437 à 1 218 oboles.
  Dix-sept présages à six maisons, seize évités par 18 856 oboles d'offrandes (57 points de base de la monnaie détruite), le dernier en attente, aucune sanction ; six maisons au deuxième palier, neuf au premier.
  Les avertis : l'armateur d'Agrotera (vin, poisson et sel, cinq présages), le bûcheron-argilier de Dikaia (quatre, qui se dérobe aussi), les armateurs d'Elaia et de Gamelia, le bûcheron-argilier de Halos et l'arboriculteur de Kallistè (deux chacun).
  Fortune de négoce des armateurs : +3 oboles par jour en moyenne (+19 avec #764) ; l'armateur d'Agrotera, qui porte seul trois biens, en perd 214 par jour.
  Dix-huit escales, trois ventes aux marchands (879 oboles) et cinq achats (3 645 oboles) ; Jeux : 5 250 oboles ; temple et banques comme avec #764 (87 prêts du temple, deux banques).
- **Limites connues.**
  Une liturgie accomplie n'est pas datée de l'heure de jeu dans le banc : sa baisse de la jauge n'y compte pas, et le banc surestime les jauges des maisons qui en accomplissent.
  Le banc ne joue aucune sanction : une maison avertie qui ne peut pas payer son offrande laisserait frapper Némésis, ce que les tests d'intégration du moteur couvrent.
  La redistribution coûte surtout aux armateurs qui portent seuls un bien rare dans une cité, un artefact d'un banc de sept ou huit maisons par cité ; dans le jeu, un marché tenu seul est l'exception.

## 5.6 Fiscalité

Chaque cité vote ses taux dans des bornes fixées par le monde : droit de port, taxe de marché, impôt sur la fortune levé en cas de crise, taxe de résidence des métèques.
Les recettes alimentent le trésor de la cité, dépensé par les magistrats.
La concurrence fiscale entre cités est un ressort de jeu assumé.

Droit de port, décision du ticket #252 : un forfait par arrivée et par classe de navire, payé au départ, que la cité module par son coefficient, et non 2 % de la valeur de la cargaison, qui n'a pas de valeur publique sûre (4.6).
Une part est détruite, le reste va au trésor de la cité d'arrivée, comme la taxe de marché ; le coefficient de chaque cité est un paramètre de configuration, à 10 000 (×1) au départ, que les décrets règlent (#262).

Taux par cité, décisions du ticket #262 : la taxe de marché d'une cité et le coefficient de son droit de port sont ceux de son dernier décret appliqué (6.3), ramenés dans les bornes que la configuration fixe aux décrets (`decrees.models`), sinon ceux de la configuration (`marketTax.rateBps`, `ships.portDues.cityCoefficientBps`).
Tant qu'aucun décret n'est appliqué, rien ne change donc pour la cité.
Les bornes encadrent les votes des cités, pas le monde : le taux de la configuration n'y est pas ramené.
Un décret devenu hors bornes, parce qu'une version de configuration les a resserrées depuis son vote, s'applique quand même et vaut la borne la plus proche, à son application comme ensuite ; il retrouve sa valeur votée si les bornes s'élargissent.
Un modèle que la configuration ne borne plus rend à chaque cité la valeur de la configuration : le monde a repris ce taux aux cités, et leurs décrets retrouvent leur effet s'il le rouvre.
Le dernier décret appliqué est le plus récemment appliqué ; deux décrets d'une même cité appliqués à la même clôture se départagent par la fin de leur vote, la plus tardive l'emportant, puis par leur identifiant.
Un seul calcul, celui de la base (`game.city_rates`), donne ces taux à toutes les commandes et étapes qui taxent : l'agora (`market.placeOrder`), les achats des PNJ, la revente d'un bien (`property.buyListed`) et le départ d'un navire (`voyage.depart`).
Chacune le lit sous le verrou de l'agora du monde, que prend aussi la clôture qui applique un décret : un échange ou un départ validé après elle paie le taux nouveau.

Embargo, décision du ticket #741 (6.5) : dans le port d'une cité qui a déclaré un embargo en cours à la cité d'une maison, ou dont la ligue l'a fait, le coefficient du droit de port de cette maison est multiplié par (10 000 + majoration) ÷ 10 000, arrondi au point supérieur.
La majoration est celle de la configuration à la déclaration (`embargoSurchargeBps`), de 0 à 10 000.
`game.city_rates`, pour une maison, la calcule avec la remise des ligues, sous le verrou de l'agora ; le droit majoré se partage comme tout droit de port, entre le puits et le trésor de la cité.

Dans la première version : le trésor de la cité est un compte du grand livre, un par cité, ouvert par la base à la création de la cité.
Il n'est jamais débiteur (la cité ne dépense que ce qu'elle a reçu), et le service de jeu ne peut ni l'ouvrir ni en modifier le solde hors des journaux.

Dépenses du trésor, décisions du ticket #263 : le trésor d'une cité ne paie que ses décrets de dépense appliqués (6.3), grands travaux et fêtes, chacun à son puits (5.5).
La clôture qui trouve un décret de dépense adopté le règle une fois, sous le verrou du trésor de sa cité : elle paie le montant voté, ramené au plus au maximum du modèle en vigueur, s'il ne dépasse pas la part `spendingCapShareBps` du trésor à cet instant, arrondie à l'obole inférieure, comme à la proposition.
Sinon le décret est caduc (`lapsed`), rien n'est payé, et l'événement `DecreeLapsed` le dit, avec ce que le trésor permettait ; un modèle que la configuration n'ouvre plus rend aussi le décret caduc.
Le trésor n'est donc jamais débiteur.
Les décrets d'une même clôture se règlent dans l'ordre de la fin de leur vote, chacun contre le trésor que les précédents ont laissé.
Un décret adopté depuis longtemps (par exemple avant ce ticket) est réglé à la première clôture qui le trouve, contre le trésor et la configuration de cette clôture ; une fête court à partir du jour que cette clôture ouvre, jamais sur une période passée.

Contributions et tarif préférentiel des ligues, décisions du ticket #738 (6.5).
Le trésor d'une cité paie aussi ses décrets `league_contribution` appliqués, au trésor de la ligue visée, réglés à la clôture comme une dépense : même plafond `spendingCapShareBps`, même ordre de la fin des votes, caducs s'il ne les couvre pas, si le modèle n'est plus ouvert ou si la cité n'est plus membre de cette ligue (`not_in_league`).
Le droit de port d'un navire d'une maison dont la cité (sa citoyenneté, métèque comprise) est membre d'une ligue, arrivant dans le port d'une autre cité de la même ligue, a la remise `leagues.portDuesDiscountBps` (points de base, sans section : nulle, comme dans la configuration initiale).
Décision (relecture) : la remise ne vaut qu'entre cités membres différentes, jamais dans le port de la propre cité de la maison ; une cité sortie de la ligue ne la donne ni ne la reçoit plus.
Décision : la remise porte sur le droit déjà modulé par le coefficient de la cité d'arrivée, arrondie à l'obole inférieure, si bien que le droit dû est ⌈droit × (10 000 − remise) ÷ 10 000⌉ ; la part détruite se calcule ensuite sur ce droit.
`game.city_rates`, à qui le départ passe la maison, la calcule sous le verrou de l'agora, avec les ligues du moment : la clôture, qui règle les décrets de ligue, prend ce verrou avant sa validation, si bien qu'un départ validé après elle paie au tarif nouveau.
Le client lit la ligue de chaque cité et la remise de son port entre membres dans `city_rates`, et annonce le même coût que l'API.
La taxe de marché n'a pas de tarif préférentiel (hors périmètre de #738).
Les flux d'une contribution apparaissent dans les comptes publics de la cité sous la nature `other`, que le client d'avant connaît ; une nature propre viendra avec l'écran des ligues.

Comptes publics du trésor, décision du ticket #263 (6.2 : « comptes publics visibles de tous ») : tout joueur connecté lit, pour chaque cité de son monde (#875), le solde de son trésor (vue `city_treasury`) et ses flux par jour de jeu et par nature (vue `city_treasury_flows`), un visiteur anonyme rien.
Les natures sont la part de la taxe de marché que garde la cité (échanges de l'agora, achats des PNJ, revente d'un bien), celle du droit de port, les grands travaux et les fêtes ; `other` recueille toute nature d'écriture que la vue ne connaît pas encore, pour que la somme des flux reste le solde.
Le jour de jeu se compte comme dans les comptes de la maison (4.1) ; un jour dont le net d'une nature est nul n'a pas de ligne.
Décision (#1101) : les flux sont cumulés à l'écriture, par cité, jour de jeu et nature, avec l'horloge en vigueur à l'écriture, qui ne change pas d'une version à l'autre (3).
Une lecture ne parcourt plus toutes les lignes des trésors : sur un monde de démonstration d'une année de jeu (12 cités, 1,1 million de lignes au trésor), elle passait de 1,3 s à moins de 5 ms.
Une écriture faite sans horloge en vigueur compte sans jour de jeu.
Les joueurs ne lisent ni le compte lui-même ni ses lignes : seulement ces agrégats.
