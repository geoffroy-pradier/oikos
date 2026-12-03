# 6. Cités, politique et communauté

La cité est l'unité sociale du jeu : 12 cités au lancement, 100 à 400 joueurs actifs chacune, gouvernées par des joueurs élus ou tirés au sort qui disposent de vrais leviers. Un joueur a une seule citoyenneté mais peut investir ailleurs comme métèque.

## 6.1 Identité d'une cité

Chaque cité a un terroir (ressources abondantes et absentes), un port ou non, un dieu protecteur, un trésor, des bâtiments publics et des lois. Aucune n'est autosuffisante : la carte des ressources impose le commerce.

Dans la première version (ticket 250), l'Archipel comptait quatre cités ; depuis #706, il en compte douze, décrites par la configuration sous leur identifiant court.
Chacune y porte son terroir, son port, son dieu protecteur et, si elle le veut, sa propre recette de départ (3, progression) ; à défaut, c'est la recette de départ commune.
Le terroir est la liste des productions de matière première qu'un site de la cité peut lancer ; les ateliers sont admis partout (4.2).
Les dieux sont une liste `gods` de la configuration : leur identifiant et leur Charis (7.1, ticket 265).
Le schéma refuse un dieu, une recette ou une classe de PNJ inconnus, un atelier cité dans un terroir, et une cité dont la recette de départ n'est pas dans son terroir.
Retirer une recette qu'un terroir cite demande donc de la retirer aussi de ce terroir.

| Cité | Dieu protecteur | Terroir | Premier site |
| --- | --- | --- | --- |
| Kallistè | Déméter | Blé, olives, raisin, bois, argile, poisson | Champ de blé |
| Elaia | Athéna | Olives, blé, sel, bois | Champ de blé |
| Ampelos | Dionysos | Raisin, poisson, laine, argile | Vigne |
| Halos | Poséidon | Poisson, sel, argile, bois, laine | Pêcherie |
| Dikaia | Zeus | Blé, olives, bois, argile, orge, marbre, argent | Champ de blé |
| Gamelia | Héra | Blé, raisin, olives, laine, lin, figues | Champ de blé |
| Delphis | Apollon | Olives, raisin, laine, argile, figues, miel, marbre | Oliveraie |
| Agrotera | Artémis | Bois, laine, blé, olives, orge, peaux, miel | Coupe de bois |
| Phrourion | Arès | Blé, bois, laine, argile, orge, peaux, cuivre, fer | Champ de blé |
| Myrrhinè | Aphrodite | Raisin, olives, laine, poisson, lin, figues, miel | Vigne |
| Chalkeia | Héphaïstos | Bois, argile, sel, olives, cuivre, étain, fer | Coupe de bois |
| Emporion | Hermès | Poisson, sel, olives, laine, lin, argent | Pêcherie |

Aucune cité n'a toutes les matières premières du panier de ses PNJ, en comptant celles des intrants de ses ateliers.
Les huit cités de #706 vont plus loin : aucune ne produit tous les biens vitaux de ce panier, c'est-à-dire le blé, le poisson, le sel et le bois du charbon qui cuit le pain.
Décision (#706) : leurs noms de départ sont ceux du ticket, à ajuster sans code (l'identifiant court est celui de la configuration, le nom affiché vient des fichiers de traduction `fr` et `en`).
Décision (#706) : chaque terroir tire quatre productions des huit matières premières existantes, selon le domaine du dieu protecteur (2) ; les matières premières nouvelles viendront avec la phase suivante (« P6 »).
Depuis #708, ces huit cités reçoivent aussi les dix matières premières nouvelles, selon le même domaine, chacune dans le terroir d'une à quatre cités (l'étain à Chalkeia seule).
Décision (#708) : les quatre premières cités n'en reçoivent aucune, pour que les bancs à une et à quatre cités gardent leurs mesures.
Décision (#706) : les huit cités ont la population de la cité prototype, son revenu public, le salaire de son personnel et un parc de logements de douze maisons de ville et trois immeubles, comme Elaia.
Kallistè, cité fondatrice, les a d'abord toutes gardées, pour que le banc d'équilibrage de la phase 1 et ses tests restent tels quels.
Depuis #669, la configuration initiale lui retire la laine : son tissu vient d'Ampelos ou d'Halos, qui tondent leurs moutons.
Décision (#669) : c'est le resserrement le plus petit qui rende Kallistè dépendante du commerce ; le banc à quatre cités n'y fait pas tondre de moutons, et ses mesures n'en bougent pas.
Le banc à une cité de #78, qui joue Kallistè seule et sans armateur, lui rend toutes ses matières premières dans son scénario (5.5).
Depuis #714, la configuration initiale lui retire aussi le sel, qu'Elaia et Halos raffinent : chaque cité des douze importe au moins un bien vital, ou l'intrant d'un bien vital.
Décision (#714) : le sel est le resserrement le plus petit après la laine, le moins demandé des quatre biens vitaux (0,13 à 0,2 pour mille par tick) ; le poisson, plus demandé, aurait fait peser le banc à quatre cités sur les seules pêcheries d'Ampelos et d'Halos.
Un test sur la configuration initiale refuse une cité qui produirait tous ses biens vitaux, et son message nomme la cité.
Dans le banc à quatre cités, un armateur d'Elaia ravitaille Kallistè en sel, et un d'Halos Ampelos, qui le tenait de Kallistè ; les trois bancs gardent leurs bornes (5.5).
Décision (ambiguïté de cette section) : les douze cités ont un port, puisque le seul transport de la phase 2 est maritime ; les cités sans port attendent les caravanes terrestres (4.6) et une carte des routes de terre.
Depuis #707, les routes maritimes relient les douze cités entre voisines, chacune à au moins deux autres (4.6) ; chaque cité a son île sur la carte de l'archipel.
Le banc à quatre cités (5.5) retire les huit cités de #706 de son scénario, et leurs routes depuis #707, comme le banc à une cité rend sa laine à Kallistè : ses mesures et ses bornes ne changent pas, jusqu'au banc à douze cités (« P10 »).
Depuis #712, un banc de nuit joue les douze cités et leurs routes, à la population du banc à quatre cités (5.5).
Chaque cité a la population de la cité prototype (5.5), et la demande des PNJ y est jouée comme à Kallistè.
Les joueurs connectés lisent l'identité des cités dans la vue publique `city_identity` ; l'écran de fondation présente les douze cités, et l'onglet Cité celle de la maison.
Une version de configuration publiée avant les quatre cités (#250) se lit sans terroir (toute production admise), avec un port et sans dieu protecteur.
Une cité du monde absente de la configuration n'a pas de terroir, donc admet toute production, mais n'a pas de port : on n'y crée rien de plus qu'avant les quatre cités, et aucun navire ne doit pouvoir y accoster tant qu'elle n'est pas décrite.

## 6.2 Institutions

| Institution | Désignation | Pouvoirs réels |
| --- | --- | --- |
| Assemblée (ecclésia) | Tous les citoyens | Vote des décrets, du budget, des alliances, de l'ostracisme |
| Conseil (boulè) | Tirage au sort parmi les volontaires, chaque saison | Prépare l'ordre du jour, filtre les propositions |
| Archonte | Élu pour une année de jeu (4 semaines) | Propose le budget, nomme, représente la cité |
| Agoranome | Élu | Taxe de marché, contrôle des prix abusifs, poids et mesures |
| Trésorier | Élu | Exécute les dépenses, place le trésor, publie les comptes |
| Astynome | Élu | Zonage, permis, travaux publics |
| Stratège | Élu | Escortes, diplomatie de ligue, conflits |
| Grand prêtre | Désigné par la Charis | Calendrier des fêtes, offrandes publiques |

Garde-fous : mandats limités à deux consécutifs, comptes publics visibles de tous, motion de destitution à la majorité des deux tiers, plafonds de dépense par décision.
Dans la phase 2 (ticket 263), les comptes publics sont le solde et les flux du trésor de chaque cité, lisibles de tous les joueurs connectés de son monde (5.6), et le plafond de dépense d'un décret est une part du trésor, contrôlée à la proposition puis au règlement (6.3).

Dans la phase 2 (ticket 260), l'archonte est le seul magistrat ; les autres charges, le conseil, la destitution et l'ostracisme viennent ensuite.
Seuls les citoyens votent et se présentent, dans leur cité ; une maison y devient citoyenne d'elle-même après `politics.meticDays` jours de jeu comme métèque (3, progression).
Le joueur lit depuis quel jour de jeu sa maison est métèque ou citoyenne (#420).
Décision (le ticket 420 laisse le choix) : cette date n'est lue que pour ses propres maisons ; le statut des autres maisons reste public, sans date.
Le calendrier vient de la configuration (`politics.archon`) : un mandat de `termDays` jours de jeu (28, une année), précédé du dépôt des candidatures (`candidacyDays`, 4 jours) puis du vote (`votingDays`, 3 jours).
La clôture qui ouvre un mandat dépouille l'élection qui le pourvoit, puis ouvre celle du mandat suivant quand son dépôt doit commencer ; ces deux étapes passent avant l'entretien.
Le premier mandat d'une cité commence `candidacyDays + votingDays` jours après la première clôture qui lit une configuration avec la section `politics` ; chaque mandat suivant commence à la fin du précédent, pourvu ou vacant.
Si les clôtures ont manqué l'ouverture d'une élection (moteur arrêté), son dépôt est écourté ; si elles ont manqué le début de son vote, elle s'ouvre à la clôture suivante avec un calendrier complet, et la charge est vacante d'ici là.
Le calendrier d'une élection est fixé à son ouverture : une version de configuration publiée ensuite ne vaut que pour les suivantes.
Commandes : `city.standForElection` et `city.withdrawCandidacy` pendant le dépôt (un retrait est définitif : la candidature ne se redépose pas), `city.castVote` pendant le vote (un bulletin par maison et par élection, pour une candidature maintenue).
Décision (ambiguïté de cette section) : le vote est secret ; un joueur lit que sa maison a voté, jamais pour qui, et les résultats ne sont publics qu'après le dépouillement.
La charge va à la candidature maintenue qui a le plus de bulletins.
Décision (ticket 260) : une égalité, à zéro bulletin comme ailleurs, est départagée par l'ancienneté de la candidature ; un candidat seul est donc élu même sans voix.
Une élection sans candidat laisse la charge vacante jusqu'au mandat suivant.
Décision (#1101) : la base n'admet pas, dans une cité, deux charges dont les périodes d'exercice se recouvrent (contrainte d'exclusion), une période allant du début du mandat à sa fin ou à l'instant où la charge est quittée ; un seul archonte au plus est en charge à chaque instant, même sous le service.
Une maison qui a tenu la charge aux `maxConsecutiveTerms` derniers mandats de sa cité (2) ne se présente pas au suivant ; un mandat vacant ou tenu par une autre maison interrompt la suite.
Une maison ostracisée (6.4) ne se présente à aucune élection jusqu'à la fin de son ostracisme (`OSTRACIZED`), et le dépouillement d'une élection l'écarte même candidate d'avant : la charge va alors à la candidature suivante.
Archonte en charge, elle la quitte à la clôture qui l'ostracise, et la charge est vacante jusqu'au mandat suivant.
Décision (ticket 722) : un mandat ainsi quitté n'est pas mené à son terme et ne rapporte pas la Timè `archon_term`.
Décision (ticket 722) : il compte toutefois parmi les mandats consécutifs de sa maison.
Décision (ticket 722) : seul le moteur écarte ce mandat de la Timè (`archonHonor`) ; la garde de la Timè en base ne refuse pas une charge quittée.
Les joueurs connectés lisent le calendrier de chaque cité de leur monde, les candidatures, les résultats après dépouillement et les magistrats, en charge ou passés (12).
Décision (#1101, relecture D7) : comme les ostracismes et les ligues (#857), les élections, candidatures, charges, résultats, décrets, trésors et taux en vigueur ne se lisent que pour les cités des mondes du joueur.
Rien de privé n'en sortait, mais un joueur n'a rien à lire d'un monde où il ne joue pas ; c'est appliqué depuis #875 (12).
Décision (#1101, la règle la plus simple) : un archonte dont le compte est suspendu ou exclu (15.4) garde sa charge jusqu'à la fin de son mandat.
L'API refuse toute commande de son compte (`SUSPENDED`) : il ne propose plus de décret, comme un archonte absent.
Lui retirer la charge n'y changerait rien pour la cité : une charge vacante ne se pourvoit qu'au mandat suivant (6.4).
Son mandat compte parmi ses mandats consécutifs, et une maison exclue ne se présente plus, l'API refusant sa candidature.
Limite connue (#1101) : une candidature déposée avant l'exclusion de sa maison reste au dépouillement, et peut lui donner la charge ; l'écarter comme une maison ostracisée est à traiter à part.
Le quorum des décrets et des ostracismes ne compte pas les citoyens exclus (6.3).
Décision (#1414) : la base n'admet plus que ce corps électoral ; le décompte du moteur d'avant #1101, qui comptait les exclus, est refusé.
Ce resserrement est compatible avec la version précédente du code (règle 9) : aucun déploiement ne l'a précédé, et le moteur qui écarte les exclus est sur `main` depuis #1101.
Dans la phase 3 (ticket 739), l'archonte en charge vote aussi, au nom de sa cité, à l'élection de l'hégémon de sa ligue (6.5).

## 6.3 Décrets

Un décret est un type de loi pris dans un catalogue de 40 modèles paramétrés (taux, durées, cibles) : taxe, subvention d'une filière, embargo, grands travaux, fête, pacte commercial. Le joueur rédige son intention en langage naturel ; l'IA la convertit en décret paramétré qu'il valide avant dépôt. Le moteur n'applique que des paramètres bornés.

Dans la phase 2 (tickets 261 à 263), l'archonte en charge propose seul, sans conseil, et le catalogue n'a que quatre modèles, saisis par formulaire, sans IA : taux de la taxe de marché de la cité, coefficient de son droit de port, grands travaux et fête.
La conversion d'une intention en langage naturel attend une phase suivante.
Le ticket 722 ajoute l'ostracisme, un modèle sans paramètre, fermé au départ (6.4).
Le ticket 737 ajoute les quatre modèles des ligues, fondation, demande d'entrée, admission et départ, fermés au départ (6.5).
Le ticket 738 ajoute la contribution d'une cité au trésor de sa ligue (`league_contribution`), fermée au départ, une dépense de la cité (6.5).
Le ticket 741 ajoute la déclaration d'un conflit et la paix, fermées au départ (6.5).
Depuis #765, la configuration initiale ouvre ces modèles (6.4 et 6.5, et 5.5 « Calibrage de la phase 3 (2/2) »).
Les bornes de chaque paramètre et les règles du vote viennent de la configuration (`decrees`) ; un modèle qu'elle ne borne pas ne se propose pas (`DECREE_MODEL_CLOSED`).
Taux de la taxe et coefficient du droit de port sont bornés par le monde.
Une dépense (grands travaux, fête, contribution à la ligue) a un montant borné, et ne dépasse pas à la proposition la part `spendingCapShareBps` du trésor de la cité, arrondie à l'obole inférieure ; elle sera contrôlée de nouveau à son application (ticket 263).
Une fête a aussi une durée en jours de jeu et des biens, chacun une fois, pris dans la liste de la configuration, au plus `maxGoods`.
Une cité a au plus `maxOpenPerCity` décrets au vote ; ses propositions se suivent, si bien que des propositions simultanées ne dépassent jamais ce nombre.
Le vote dure au moins `votingDays` jours de jeu pleins : il se clôt à la clôture qui ouvre le jour `g + votingDays + 1`, g étant le jour de jeu de la proposition.
Le quorum est fixé à la proposition, comme le calendrier d'une élection à son ouverture : une version de configuration publiée ensuite ne vaut que pour les décrets suivants.
Un décret proposé reste au vote même si le mandat de son auteur prend fin entre-temps.
Commandes : `city.proposeDecree` (l'archonte en charge) et `city.voteDecree` (un citoyen de la cité, pour ou contre, une fois par maison, pendant le vote).
`city.proposeDecree` refuse une maison ostracisée (`OSTRACIZED`), et un archonte qui a quitté sa charge n'est plus en charge (6.4).
Décision (ambiguïté de cette section, ticket 261) : comme pour l'élection, le vote est secret ; un joueur lit que sa maison a voté, jamais son choix, et le décompte n'est public qu'après le dépouillement.
Comme pour l'élection de l'archonte (ADR 0007), ce secret vaut envers les joueurs, pas envers l'exploitant : le choix reste lié à la maison dans `decree_votes`, et en clair dans le journal des commandes (entrée de `city.voteDecree`).
La clôture qui suit la fin du vote dépouille le décret, avant l'entretien, une seule fois même rejouée.
Il est adopté si les votes exprimés, pour et contre, atteignent le quorum, `quorumBps` des citoyens de la cité devenus citoyens avant la fin du vote, et si les votes pour sont strictement plus nombreux que les votes contre ; il est rejeté sinon, égalité comprise.
Décision (#1101) : un citoyen dont le compte est exclu à la fin du vote (exclusion validée en vigueur, 15.4) n'est pas compté au quorum.
Il ne vote plus, et une exclusion est définitive : comptés, les exclus rendaient le quorum de leur cité plus difficile à atteindre à chaque exclusion.
Un citoyen suspendu reste compté, car une suspension finit, comme pour la désignation des liturgies (6.4).
L'instant est la fin du vote : une exclusion validée ou levée ensuite ne change pas le décompte, que le moteur et la base font à l'identique.
Depuis #1414, la base refuse tout autre corps électoral, y compris celui du moteur d'avant #1101 qui comptait les exclus, même quand l'issue écrite le suit (6.2).
Une cité sans citoyen atteint donc le quorum sans vote, mais n'adopte rien.
Les effets d'un décret adopté viennent avec les tickets 262 (taux) et 263 (dépenses) : le ticket 261 ne fait bouger aucune monnaie.
Application d'un décret de taux (ticket 262) : la clôture qui le trouve adopté, celle de son dépouillement d'ordinaire, l'applique, après la population des PNJ et avant tout ce qui taxe ou paie.
Il passe à l'état `applied`, une seule fois même rejouée, et l'événement `DecreeApplied` donne sa valeur votée et la valeur qu'il met en vigueur.
Ses paramètres sont revalidés à ce moment contre les bornes de la configuration en vigueur : hors des bornes, il s'applique quand même et vaut la borne la plus proche ; si la configuration ne borne plus son modèle, il est sans effet tant qu'elle ne le rouvre pas (5.6).
Le taux de la cité est désormais celui de son dernier décret appliqué de ce modèle (5.6).
Règlement d'un décret de dépense (ticket 263) : la clôture qui le trouve adopté le règle juste après les décrets de taux, une seule fois même rejouée.
Une contribution (ticket 738) se règle de même, au trésor de la ligue visée, et devient aussi caduque si la cité n'en est plus membre (6.5).
Couvert par le trésor de sa cité à cet instant (au plus la part `spendingCapShareBps`, contrôlée de nouveau sous le verrou du trésor), il est payé, passe à `applied` et `DecreeApplied` dit le montant payé ; sinon, ou si son modèle n'est plus ouvert, il devient caduc (`lapsed`) et `DecreeLapsed` dit pourquoi (5.6).
Une fête relève ensuite la demande des PNJ de sa cité pour ses biens, pendant ses jours (5.2, 7.5).
Règlement d'un décret de ligue (ticket 737) : la clôture qui le trouve adopté le règle juste après l'ouverture des ostracismes, une seule fois même rejouée.
Il est appliqué avec son effet, ou devient caduc (`lapsed`) si son modèle n'est plus ouvert ou si les ligues ne le permettent plus, et `DecreeLapsed` dit pourquoi (6.5).
Règlement d'un décret de conflit (ticket 741) : la clôture qui le trouve adopté le règle après les décrets de dépense, sous le verrou de l'agora, une seule fois même rejouée.
Il est appliqué avec son effet, ou devient caduc (`lapsed`) si son modèle n'est plus ouvert ou si les conflits ne le permettent plus, et `DecreeLapsed` dit pourquoi (6.5).
La contribution d'une ligue à un conflit (ticket 1230) se règle de même, payée par le trésor de la ligue ou caduque (6.5).
Les joueurs connectés lisent les règles en vigueur (`decree_rules`), les décrets de chaque cité de leur monde et leur décompte après le dépouillement (12).

## 6.4 Mécaniques civiques

- **Liturgies** : chaque saison, les maisons les plus riches se voient confier une dépense publique (fête, navire d'escorte, chœur). L'assumer avec faste rapporte Timè et Charis ; s'y dérober coûte cher en réputation. C'est le principal frein à l'effet boule de neige.
- **Ostracisme** : une fois par année de jeu, l'assemblée peut écarter un citoyen des charges publiques pour une saison. Ses biens ne sont pas touchés.
- **Tribunal** (après le lancement) : les litiges de contrat sont jugés par un jury de joueurs tirés au sort, sur dossier résumé par l'IA.
- **Grands travaux** : merveilles construites collectivement (port monumental, théâtre, sanctuaire), qui donnent un bonus permanent à la cité.

Liturgies (ticket 719, désignation ; ticket 720, accomplissement et dérobade).
Décision : la clôture de bascule de saison désigne, dans chaque cité, parmi les maisons qui y ont leur foyer (`citizenships`, métèques comprises), les `liturgies.housesPerCity` plus riches dont la fortune liquide (4.1) atteint le plancher `wealthFloor`.
Le classement suit la fortune liquide, à égalité la maison la plus ancienne (fondation), puis le plus petit identifiant (`designateLiturgies`).
Une maison PNJ de secours (8.3) n'est jamais désignée, ni une maison dont le compte est exclu (exclusion validée en vigueur, 15.4) ; une maison suspendue ou ostracisée l'est, car une suspension finit et l'ostracisme ne touche pas les biens.
Décision (la règle la plus simple) : la clôture de bascule est la première clôture jouée d'une saison, celle du lundi ou, si elle a manqué, la suivante ; aucune autre clôture de la saison ne désigne.
Le dû est la part `dueShareBps` de la fortune liquide lue à l'ouverture de la clôture, avant ses loyers et son entretien, arrondie à l'obole supérieure et ramenée entre `minDue` et `maxDue` (`liturgyDue`).
La configuration exige `minDue` au plus `wealthFloor` : le dû ne dépasse jamais la fortune liquide de la maison désignée.
Décision (#1093, 4.1) : désignation et dû se règlent sur la fortune liquide (trésorerie, séquestre, dépôts en banque, fonds propres du coffre de sa banque), et non sur la fortune, qui compte les stocks.
Au prix observé, un seul échange d'une unité entre deux maisons complices fixait la valeur des stocks d'une maison tierce, donc sa désignation et son dû, ou effaçait les leurs ; aucun échange entre d'autres maisons ne déplace la fortune liquide d'une maison.
La fortune liquide est aussi ce que le banc mesurait quand #721 a calibré la configuration : ses désignations et ses dus ne changent pas.
Au prix de référence, des maisons riches de stocks invendables devaient plus que leur trésorerie, et le prélèvement d'office arrêtait leurs sites (banc à quatre cités).
Limite connue : une maison peut convertir sa monnaie en stock, en navires ou en biens pour échapper aux liturgies.
Le banc la joue depuis #1150 : des maisons dépensent leur surplus en biens et en navires, d'autres achètent de la marchandise la veille de l'échéance (5.5).
Acheter à une autre maison de joueur rend celle-ci plus riche en monnaie ; acheter aux PNJ, à une maison PNJ ou à la cité sort la monnaie de l'assiette sans la donner à un autre candidat, et seules les dix maisons les plus riches de chaque cité sont désignées.
Limite connue : un emprunt compte dans la fortune liquide sans sa dette ; une maison qui emprunte la veille de la désignation paie un dû sur l'argent emprunté, à revoir à l'ouverture des prêts.
Mettre son stock en mer ne change rien à la désignation : stocks et cargaisons n'y comptent pas.
L'échéance est la clôture `dueDays` jours de jeu après la désignation ; le genre (fête, triérarchie, chorégie) est tiré dans `genres` par une graine du monde, de la saison et de la maison, et ne change que le libellé.
Une maison n'a qu'une liturgie par saison (index unique) : rejouée, ou jouée par deux moteurs à la fois, la désignation n'en écrit pas de seconde.
Les liturgies d'une clôture s'écrivent dans l'ordre des identifiants de maison, et les joueurs n'en lisent ni l'identifiant ni la date : rien de ce qu'ils lisent ne suit le classement des fortunes (4.1).
Une exclusion validée pendant la clôture, entre la lecture des fortunes et l'écriture d'une liturgie, même pendant l'instruction qui l'écrit, est relue par la garde de la base, seule juge : chaque liturgie s'écrit dans un point de sauvegarde, la maison refusée (`liturgies_house_eligible`) est écartée et la clôture n'échoue pas (#945).
Chaque désignation émet `LiturgyAssigned` (liturgie, maison, cité, saison, genre, dû, échéance).
Depuis #721, la configuration initiale désigne dix maisons par cité (`housesPerCity`), au plancher de 20 000 oboles, pour 45 % de leur fortune, avec 100 Timè et 300 Charis de gain et 300 Timè de perte (5.5) ; une version publiée avant la section n'en désigne aucune.
Les gains de Timè et de Charis (`honorGain`, `charisGain`, envers le dieu protecteur de la cité) et la perte de Timè d'une dérobade (`evasionHonorLoss`) servent à l'accomplissement et à la dérobade (#720).
Accomplissement (#720) : avant l'échéance, la maison désignée accomplit sa liturgie (`liturgy.perform`, liturgie, dû vu, faste).
Elle paie son dû et son faste, les oboles qu'elle ajoute au-delà du dû, en une écriture `liturgy.perform` de sa trésorerie au puits `sink_liturgies` (5.5).
Le faste va de zéro à la borne `maxSplendorBps` en points de base du dû, arrondie à l'obole inférieure (`maxSplendor`) ; une version publiée avant #720 ne donne pas la borne et n'admet aucun faste.
Décision (ambiguïté de « avec faste », la règle la plus simple) : la Timè et la Charis gagnées sont les gains de la configuration fois ce qui est payé rapporté au dû, ⌊gain × (dû + faste) ÷ dû⌋, arrondis vers le bas (`liturgyGain`) : sans faste, le gain ; avec un faste égal au dû, le double.
La Timè est rognée aux bornes de la Timè (4.1) ; la Charis va au dieu protecteur de la cité de la liturgie, s'il est au catalogue de la configuration en vigueur, sinon nulle part.
Décision (#1105, faste à la borne de la Timè, la règle la plus simple) : la commande fait payer le faste choisi même quand la Timè de la maison est à sa borne, sans le refuser ni le réduire.
Ce faste accroît encore la Charis envers le dieu protecteur, s'il y en a un, et va au puits, ce que veut le frein à l'effet boule de neige ; la commande rend la Timè réellement gagnée (`honorGained`).
L'écran annonce, avant la confirmation, la Timè que la maison gagnera, rognée à la borne haute de la Timè, et dit qu'un faste plus grand n'en rapporte pas plus.
La commande est refusée sans rien payer pour une liturgie d'une autre maison (`LITURGY_NOT_FOUND`, comme une liturgie inconnue), déjà réglée (`LITURGY_SETTLED`), échue (`LITURGY_OVERDUE`), un dû autre que celui vu (`PRICE_CHANGED`), un faste hors borne (`SPLENDOR_OUT_OF_BOUNDS`) ou une trésorerie qui ne couvre pas dû et faste (`INSUFFICIENT_FUNDS`).
Une liturgie est échue dès l'instant de sa clôture d'échéance, que cette clôture soit jouée ou non.
Oboles, Timè et Charis passent dans une seule transaction, une fois, et la commande émet `LiturgyPerformed`, puis `HonorChanged` pour sa Timè.
Le jour de jeu d'un accomplissement est celui de l'instant présent, à l'horloge en vigueur, et la base le vérifie (#1105), comme le jour d'un emprunt.
Elle verrouille la maison, sa Timè, la liturgie, sa Charis envers le dieu, l'agora, puis sa trésorerie : l'ordre de la clôture, qui prend les Timè et les liturgies échues avant les Charis et l'agora.
Décision (#720, ambiguïté de « s'y dérober », et pour que le puits tienne la masse) : une liturgie non accomplie à son échéance est prélevée d'office, sans gain et avec la perte de Timè d'une dérobade.
La clôture dont l'instant atteint l'échéance, ou la suivante si elle a manqué, prend sur la trésorerie de la maison le dû entier, ou tout ce qu'elle a s'il ne le couvre pas (`levyLiturgies`) ; le reste est abandonné, sans dette, avec la même perte.
Décision (#1029, esquive) : le prélèvement d'office prend sur la même assiette que le dû, la fortune liquide.
Si la trésorerie ne couvre pas les dus de la maison, la clôture y ramène d'abord, jusqu'à couvrir le manque, ce que la maison pourrait y ramener elle-même (`drawLiquidReserves`) :
le séquestre de ses ordres d'achat ouverts, les plus récents d'abord, chacun annulé en entier comme par `market.cancelOrder` (`OrderCancelled`) ;
puis ses dépôts, banque par banque, chacun dans la limite de ce que le coffre contient, comme par `bank.withdraw` (`BankWithdrawn`) ;
puis, avec une section `banks`, le capital de sa banque au-dessus de la réserve exigée, comme par `bank.moveCapital` (`BankCapitalMoved`), au plus le coffre au-delà des dépôts qu'elle doit, ce que l'assiette du dû compte : le prélèvement ne prend jamais la couverture des déposants.
Chaque mouvement a sa propre écriture (`market.escrow_release`, `bank.withdraw`, `bank.capital_out`), qui nomme sa cause (`liturgy.levy`).
Raison : un dû compté sur le séquestre, les dépôts et le coffre mais prélevé sur la seule trésorerie se laissait éluder sans rien payer, en laissant sa monnaie en ordres ouverts ou en banque le temps de l'échéance ; laisser sa monnaie en ordres ouverts, en dépôt ou au coffre de sa banque coûte désormais de la monnaie, sauf les deux esquives de banque dites plus bas.
La perte de Timè d'une dérobade ne change pas : elle frappe le refus, le prélèvement reprend la monnaie.
Ce qui reste hors d'atteinte : la réserve exigée d'une banque (le capital minimal, et la part des dépôts si elle dépasse leur total), le capital d'une banque quand la configuration n'a pas de section `banks` (son propriétaire ne pourrait pas le retirer), un dépôt dont le coffre est vide, et la monnaie dépensée.
Limite connue (#1029), avec une section `banks` : deux esquives restent sans coût en monnaie.
Déposer chez un complice dont le banquier vide le coffre (le dépôt reste dû, mais le coffre ne le couvre pas à l'échéance), et prêter le capital de sa propre banque à un complice (le capital prêté quitte le coffre, donc l'assiette et le prélèvement, et revient après l'échéance).
Le banc ne les joue pas : elles demandent une maison complice, et #1150 n'a joué que les esquives d'une maison seule, par les stocks et par le coffre de sa propre banque (5.5).
Restent à traiter par #1596.
Décision (#1029) : les stocks, navires et biens n'entrent ni dans le dû ni dans le prélèvement.
Acheter du stock pour échapper au prélèvement, c'est payer un vendeur, qui reste à portée de ses propres liturgies s'il est riche, puis revendre avec l'écart de prix et la taxe de marché à chaque fois.
Plusieurs liturgies échues d'une maison se prélèvent dans l'ordre de leurs échéances.
Deux étapes de la clôture le font : `liturgyEvasion`, avant le déclin de la Charis, écrit la perte de Timè (motif `liturgy_evaded`, rognée aux bornes) et verrouille les liturgies échues ;
`liturgyLevy`, dernière étape de la clôture depuis #1029, prélève par une écriture `liturgy.levy` vers `sink_liturgies`, aucune si la trésorerie est vide, et émet `LiturgyLevied` (dû, prélevé, Timè perdue).
`liturgyEvasion` prend la Timè des maisons des liturgies échues avant leurs lignes, même sans perte de dérobade (#1105) : les étapes suivantes prennent d'autres Timè (prêts échus, conflits), et une commande qui tiendrait la Timè d'une maison en attendant sa liturgie interbloquerait la clôture qui tiendrait déjà cette liturgie.
Décision (#1029) : le prélèvement vient après l'entretien et l'échéance des prêts, et ne prend que ce qu'ils laissent ; un dû non couvert n'arrête aucun site et ne fait tomber aucun prêt en défaut (5.5).
L'intérêt des dépôts, le retrait des maisons PNJ et les sanctions de Némésis passent aussi avant lui : une amende de Némésis se paie avant le dû.
Rejouée, ou jouée par deux moteurs, la clôture ne prélève rien et ne retire aucune Timè deux fois : la base n'admet qu'un règlement par liturgie, dans la transaction qui enregistre la clôture de son jour.
Une maison dont le compte a été exclu depuis la désignation est prélevée comme les autres : la liturgie lui a été confiée.
Les joueurs lisent l'état réglé de chaque liturgie (`city_liturgies`), jamais ce qu'une autre maison a payé, ni son faste, qui diraient une part de sa fortune (4.1).
Tout joueur connecté lit les liturgies des cités de son monde, sans le dû ni la fortune (`city_liturgies`) ; une maison lit les siennes avec leur dû (`my_liturgies`, 12).
Les gains, la perte de Timè et la borne du faste se lisent dans `liturgy_rules` (12) : l'écran n'en porte aucune valeur (#723).
La borne haute de la Timè s'y lit aussi (`honorMax`, #1105), avec la Timè de la maison (`house_honor`) : l'écran en tire la Timè rognée.

Ostracisme (ticket 722).
Décision : l'ostracisme est un modèle de décret (`ostracism`), sans paramètre, que l'archonte en charge propose et que l'assemblée vote comme tout décret (6.3).
Adopté, il ouvre à la clôture de son dépouillement un vote où chaque citoyen de la cité inscrit une fois le nom d'un citoyen de la même cité (`city.castOstracon`).
Décision (ticket 722, la règle la plus simple) : une maison peut inscrire son propre nom.
Décision (ticket 722) : le décret d'ostracisme reste `adopted` ; son effet est le vote qu'il ouvre, lié par `decree_id`, et il ne passe pas à `applied`.
Ses règles viennent de `decrees.models.ostracism` : durée du vote (`votingDays`, en jours de jeu pleins), quorum (`quorumBps`), durée de l'ostracisme (`ostracismDays`) et écart entre deux ostracismes (`intervalDays`).
Le modèle est fermé au départ ; les règles du vote sont fixées à son ouverture, et un décret adopté pendant que la configuration ne règle pas le modèle attend, sans effet, qu'elle le rouvre.
Une cité n'a qu'un ostracisme à la fois, de la proposition au dépouillement de son vote, et n'en propose pas d'autre moins de `intervalDays` jours de jeu après l'ouverture du précédent (`OSTRACISM_TOO_SOON`) ; un décret rejeté ne compte pas.
Décision (ambiguïté de « une fois par année de jeu ») : l'écart se compte de clôture en clôture depuis l'ouverture du vote précédent, sans calendrier d'années commun, comme les mandats de l'archonte (ADR 0007).
Le vote est secret comme les autres : un joueur lit que sa maison a voté, jamais le nom inscrit, et le décompte par nom n'est public qu'après le dépouillement.
Ce secret vaut envers les joueurs, pas envers l'exploitant : le nom reste lié à la maison dans `ostraca`, et en clair dans le journal des commandes (entrée de `city.castOstracon`).
La clôture qui suit la fin du vote le dépouille, avant les élections et l'entretien, une seule fois même rejouée.
Si les bulletins atteignent `quorumBps` des citoyens devenus citoyens avant la fin du vote, sauf les comptes exclus à cet instant (6.3, #1101), la maison la plus nommée, seule en tête, est ostracisée jusqu'à la clôture `ostracismDays` jours de jeu plus tard (une saison) ; à égalité en tête, aucun bulletin compris, personne ne l'est.
La fin se compte depuis le jour de jeu de la clôture qui dépouille, non depuis l'heure où elle est jouée : une clôture rattrapée longtemps après peut écrire un ostracisme déjà fini, qui n'écarte personne et ne fait quitter aucune charge.
Avant d'ouvrir le modèle, vérifier que `ostracismDays` vaut `clock.seasonDays`, la saison du texte, que la configuration n'impose pas.
Depuis #765, la configuration initiale l'ouvre : vote de 2 jours, quorum de 30 % des citoyens, plus haut que celui d'un décret (20 %), 7 jours d'ostracisme, la saison, et 28 jours, une année de quatre saisons, entre deux votes ; un test de la configuration vérifie la saison et l'année.
Événements : `OstracismOpened`, `OstraconCast` (sans le nom inscrit), `OstracismTallied` (issue `ostracized`, `tie` ou `no_quorum`) et `HouseOstracized`.
L'ostracisé garde ses biens, sa Timè et son vote ; jusqu'à la fin de son ostracisme, il ne se présente à aucune élection et ne propose aucun décret, et, archonte en charge, il la quitte à cette clôture (6.2).
Les joueurs connectés lisent les ostracismes des cités de leur monde, leur issue, et le décompte par nom après le dépouillement (12).

## 6.5 Au-delà de la cité

- **Ligues** : alliances de 2 à 5 cités avec trésor commun, tarifs préférentiels et défense mutuelle. Une ligue élit un hégémon.
- **Conflits** : embargo, blocus, guerre de course. Un conflit se résout sur plusieurs jours par les contributions des citoyens (navires, mercenaires, vivres). Les effets sont temporaires : droits de port majorés, routes fermées, tribut. Aucun bien de joueur n'est détruit.
- **Confréries de métier** : associations de joueurs d'une même filière, toutes cités confondues. Elles peuvent fixer des normes, mutualiser des achats et tenter des ententes, que l'agoranome et l'Hybris sanctionnent.
- **Sanctuaires communs** : un sanctuaire panhellénique par dieu, géré par les cités qui le financent.

Ligues (ticket 737).
Décision : tout passe par des décrets de l'assemblée, que l'archonte en charge propose (6.3) ; le stratège, qui mènera la diplomatie de ligue (6.2), attend.
Une cité fonde une ligue par un décret `league_found`, sous un nom de la forme d'un nom de maison ; elle en est le premier membre et l'hégémon.
Décision : deux ligues en activité d'un même monde n'ont pas le même nom, à la casse près ; le nom d'une ligue dissoute se reprend.
Décision : l'hégémon est une cité membre, comme dans l'histoire grecque ; la cité fondatrice l'est jusqu'à la première élection (« P37 »).
Décision (la règle la plus simple) : si l'hégémon quitte la ligue, l'hégémonie passe au plus ancien membre restant, par date d'entrée.
Deux cités admises par la même clôture ont la même date d'entrée : la plus ancienne est alors celle de plus petit identifiant de membre.
Une autre cité demande à y entrer par un décret `league_join` qui désigne la ligue ; appliquée, la demande s'enregistre, sans autre effet.
La ligue l'admet par un décret `league_admit` de sa cité hégémon, qui désigne la demande.
Une demande ne sert qu'une fois, et ne vaut plus si la cité est entrée dans une ligue depuis qu'elle l'a faite.
Une cité est dans une ligue au plus : membre d'une ligue, elle ne fonde ni ne demande rien.
Les identifiants des paramètres d'un décret de ligue sont rendus en minuscules à la proposition, et la base les compare sans casse.
Une ligue a au plus `maxCities` cités (`decrees.models.league_admit`, de deux à cinq, la base n'en admettant jamais plus de cinq) : une admission au-delà est caduque.
Une cité quitte sa ligue par un décret `league_leave` ; une ligue réduite à une seule cité se dissout, et cette dernière en sort avec elle.
Décision : une ligue qui n'a encore que sa fondatrice ne se dissout pas d'elle-même ; elle se dissout quand sa fondatrice la quitte.
Décision (#1101) : à la validation de toute transaction qui fonde une ligue ou en fait sortir une cité, la base vérifie que chaque ligue en activité a son hégémon parmi ses membres, donc qu'une ligue sans membre est dissoute.
Décision (paramètres neutres) : les quatre modèles étaient fermés au départ ; un décret adopté dont le modèle a été fermé depuis devient caduc, comme une dépense (6.3).
Depuis #765, la configuration initiale les ouvre, une ligue allant jusqu'à cinq cités (`maxCities`).
La clôture règle ces décrets avant l'entretien, sans monnaie ni stock, dans l'ordre de la fin de leur vote, contre la configuration et les ligues du moment.
Un décret de ligue devient caduc quand son modèle est fermé (`model_closed`), sa cité déjà dans une ligue (`in_league`) ou hors de toute ligue (`not_in_league`), le nom pris (`name_taken`), la ligue inconnue de son monde ou dissoute (`league_inactive`), la demande introuvable (`no_request`) ou dépassée (`request_stale`), la cité qui admet n'est pas l'hégémon (`not_hegemon`) ou la ligue pleine (`league_full`).
À la proposition, l'API refuse déjà ce que les ligues ne permettent plus : `IN_LEAGUE`, `NOT_IN_LEAGUE`, `LEAGUE_NOT_FOUND`, `LEAGUE_REQUEST_NOT_FOUND`, `NOT_HEGEMON` et `LEAGUE_NAME_TAKEN`.
Le nom d'une ligue est un texte public, filtré comme un nom de maison : un terme interdit est refusé (`MESSAGE_REJECTED`), comme un compte réduit au silence (`SILENCED`).
Le nom refusé n'est pas gardé au journal des commandes (#1419, 15.4) ; le reste de l'entrée y reste.
Événements : `LeagueFounded`, `LeagueJoined` et `LeagueLeft` (sortie par décret ou par dissolution, hégémon après la sortie), que la chronique de la cité concernée annonce.
Une demande d'entrée appliquée n'a pas d'événement propre : elle se lit dans `decrees`, et son dépouillement est annoncé comme celui de tout décret.
Les joueurs connectés lisent les ligues de leur monde et leurs membres, présents et passés (12).
Trésor commun et tarifs préférentiels (ticket 738).
Décision : le trésor d'une ligue est un compte du grand livre, ouvert par la base à la fondation, jamais débiteur, crédité seulement par les contributions de ses cités membres ; il ne paiera que des contributions aux conflits de la ligue (« P40 »).
Une cité membre y verse par un décret `league_contribution`, qui désigne sa ligue et un montant borné par la configuration (`decrees.models.league_contribution`, de 600 à 60 000 oboles depuis #765, comme des grands travaux), dans la part `spendingCapShareBps` du trésor de la cité, comme une dépense (6.3, 5.6).
À la proposition, l'API refuse une contribution à une autre ligue que celle de la cité (`NOT_IN_LEAGUE`) ; la clôture la règle avec les dépenses, payée ou caduque (`uncovered`, `model_closed`, `not_in_league`).
Une cité qui quitte la ligue ne reprend rien.
Une ligue dissoute verse tout son trésor, à la clôture qui la dissout, à parts égales aux trésors de ses dernières cités, à l'obole inférieure, le reste à la cité hégémon (`LeagueTreasuryShared`).
Décision (relecture) : le reste ne va jamais à une cité partie ; si l'hégémon n'est pas parmi les dernières cités, il va à la première d'entre elles par identifiant.
Décision (ambiguïté de « dernières cités ») : ce sont les cités que la dissolution fait sortir (`dissolved`), et non la cité dont le départ la dissout, qui la quitte et ne reprend rien ; aujourd'hui une seule cité au plus.
Une fondatrice seule qui s'en va n'en laisse aucune : le trésor revient alors tout entier à l'hégémon, elle-même.
Décision : le tarif préférentiel est une remise sur le droit de port d'un navire d'une maison d'une cité membre arrivant dans le port d'une autre cité membre (`leagues.portDuesDiscountBps`, 5.6).
Depuis #765, la remise est de moitié (5 000 points de base) : le droit de port est la seule entrée commune des ligues que la configuration règle, et la moitié se lit sans calcul ; elle était nulle avant.
Une cité qui vote une contribution et le départ de la ligue réglés par la même clôture ne bloque pas la clôture : les décrets de ligue passent avant les dépenses, si bien que la contribution devient caduque (`not_in_league`).
Tout joueur connecté lit le solde et les flux du trésor de chaque ligue de son monde (`league_treasury`, `league_treasury_flows`, 12).
La défense mutuelle vient avec les conflits (ticket 741, ci-dessous), l'élection de l'hégémon (« P37 ») avec le ticket 739 (ci-dessous) ; l'écran vient ensuite.

Conflits (ticket 741).
Décision : un conflit se déclare par un décret de l'assemblée (`conflict_declare`), qui vise une cité ou une ligue et dit le genre du conflit : embargo, blocus ou guerre de course.
Décision (défense mutuelle) : la ligue de la cité qui déclare et celle de la cité visée entrent au conflit avec toutes leurs cités ; la base écrit les deux camps à la déclaration, et ils ne changent plus.
Décision (la règle la plus simple) : une cité entrée dans une ligue après la déclaration n'entre pas au conflit, et une cité qui en sort y reste.
Une cité ne déclare de conflit ni à elle-même, ni à sa ligue, ni à une cité de sa ligue, et une cité n'est dans un camp qu'une fois.
Deux cités sont opposées dans un conflit en cours au plus : une déclaration qui opposerait de nouveau deux cités déjà opposées est caduque.
La durée en jours de jeu, la majoration de l'embargo et l'allongement de la guerre de course viennent de la configuration (`decrees.models.conflict_declare`), avec les genres ouverts ; ils sont fixés au conflit à sa déclaration.
Décision (paramètres neutres) : les deux modèles étaient fermés au départ.
Depuis #765, la configuration initiale les ouvre : les trois genres, une saison de conflit (7 jours), un embargo qui majore de moitié le droit de port, une guerre de course qui allonge les trajets de 25 %, comme la plus faible tempête (7.4).
Le conflit court du jour que la clôture de sa déclaration ouvre jusqu'à la clôture de son dernier jour, qui le fait expirer (`expired`).
Il finit plus tôt par la paix : chaque camp applique un décret `conflict_peace` d'une de ses cités, qui désigne le conflit, et l'application du second le finit (`peace`).
Une paix appliquée vaut pour toute la vie du conflit ; une paix d'une cité hors du conflit, ou dans un conflit fini, est caduque.
Décision : la clôture fait expirer les conflits avant de régler les paix ; une paix réglée le jour du terme est caduque.
La résolution par les contributions (« P40 ») vient avec le ticket 742, ci-dessous.
Effets, sous le verrou de l'agora, pendant les jours du conflit seulement (4.6, 5.6) :
- embargo : le droit de port d'un navire d'une maison du camp visé (sa citoyenneté, métèque comprise) est majoré dans les ports du camp déclarant ;
- blocus : aucun départ entre une cité d'un camp et une cité de l'autre (`ROUTE_BLOCKADED`) ;
- guerre de course : un trajet entre les deux camps s'allonge comme par une tempête de cette ampleur, sans perte.
Aucun effet ne retire un bien ni une obole à une maison au-delà du droit de port majoré.
Un décret de conflit devient caduc quand son modèle ou son genre est fermé (`model_closed`, `kind_closed`), sa cible inconnue du monde ou une ligue dissoute (`target_inactive`), dans le camp de la cité (`same_camp`), ou les camps déjà opposés (`in_conflict`) ; une paix, quand le conflit est fini ou inconnu (`conflict_inactive`) ou la cité hors du conflit (`not_in_conflict`).
À la proposition, l'API refuse déjà ce que les conflits ne permettent plus : `CONFLICT_TARGET_NOT_FOUND`, `SAME_CAMP`, `ALREADY_IN_CONFLICT`, `CONFLICT_NOT_FOUND` et `NOT_IN_CONFLICT`.
Événements : `ConflictDeclared` et `ConflictEnded` (issue, et décret de la paix), que la chronique de chaque cité des deux camps annonce, face à son adversaire.
Les joueurs connectés lisent les conflits de leur monde et leurs camps, en cours et finis (12).
La feuille de départ lit la majoration de l'embargo (#742) : une maison sous embargo y voit le droit de port majoré, celui que l'API prélève.

Contributions et résolution (ticket 742).
Une maison citoyenne d'une cité d'un camp d'un conflit en cours y contribue par la commande `conflict.contribute`, dans le camp de sa cité.
Elle donne des oboles (les mercenaires, détruites au puits `sink_conflict_contributions`, 5.5), des vivres (biens de `conflicts.supplyGoodIds`, pris à son stock libre dans sa cité et détruits) ou des galères (navires sans cargaison, à quai et armés, 4.6).
Une maison métèque ne contribue pas (`NOT_CITIZEN`), ni une maison d'une cité hors des deux camps (`NOT_IN_CONFLICT`).
La valeur d'une contribution, et le score de chaque camp, restent des entiers sûrs ; au-delà, la contribution est refusée (`CONTRIBUTION_TOO_LARGE`).
La valeur d'une contribution est la somme de ses oboles, de ses vivres au prix de référence du bien et de ses galères au prix d'achat de leur classe, dans la configuration en vigueur ; la valeur vue fait foi (`VALUE_CHANGED`).
Pour la calculer, tout joueur connecté lit les vivres acceptés et leur prix de référence, la part du tribut et la Timè gagnée de la configuration en vigueur (`conflict_rules`, 12, #1287).
Une galère engagée reste à quai jusqu'à la fin du conflit : elle ne part ni en tête ni en escorte (`SHIP_ENGAGED`), et n'est engagée que dans un conflit en cours à la fois.
Décision (écran de départ, #1563) : la feuille de départ lit `engaged_conflict_id` de `my_ships` ; elle ne propose pas une galère engagée en escorte, la nomme comme engagée, et ne propose aucun départ à une galère engagée, dont elle dit qu'elle reste à quai.
Décision (la règle la plus simple) : une contribution ne se reprend pas ; seules les galères reviennent, libres, à la fin du conflit.
Le score d'un camp est la somme des valeurs des contributions de ses maisons, et des contributions des trésors de ligue (ticket 1230, ci-dessous).
La clôture qui met fin à un conflit le résout, une fois, juste après l'étape des conflits et avant l'entretien : rejouée, ou lancée deux fois en même temps, elle ne le résout pas deux fois.
Au terme de ses jours, le camp au plus fort score gagne ; à égalité, aucun camp ne gagne.
Décision : une paix n'a pas de vainqueur ; elle se résout sans tribut.
Le camp vainqueur lève un tribut : chaque cité vaincue verse `conflicts.tributeShareBps` de son trésor, à l'obole inférieure, aux trésors des cités victorieuses, à parts égales, le reste à la première par identifiant.
Le tribut est une écriture `conflict.tribute` entre trésors de cités : aucune monnaie n'est créée, et aucun trésor ne devient négatif ; un trésor vide ne verse rien.
Les cités d'un camp sont celles que la déclaration y a écrites, ligues comprises, même sorties de leur ligue depuis.
Chaque maison qui a contribué, au camp vainqueur ou non, paix comprise, gagne `conflicts.honorGain` de Timè à la résolution, une fois par conflit (motif `conflict_contribution`, 4.1).
Décision (paramètres neutres) : la configuration initiale n'avait pas de section `conflicts` ; aucune contribution ne s'ouvrait et aucun tribut ne se levait.
Depuis #765, elle en a une : les vivres sont les biens de la table (blé, farine, pain, orge, galettes, poisson, poisson salé, sel, huile, vin), le tribut est le dixième du trésor de chaque cité vaincue, et chaque maison qui a contribué gagne 100 Timè, autant qu'une liturgie accomplie.
Ordre de déploiement : une version de configuration qui ajoute la section `conflicts` ne se publie qu'une fois en service le moteur qui porte l'étape `conflictResolution` : sans elle, un conflit fini ne serait jamais résolu, ni tribut levé ni Timè versée.
Événements : `ConflictContributed` et `ConflictResolved` (scores, vainqueur, tribut versé et reçu par cité).
Une maison lit ses contributions (`my_conflict_contributions`) ; tout joueur connecté lit les résolutions des conflits de son monde (`conflict_resolutions`), aucun autre la contribution d'une autre maison.
Contribution d'une ligue (ticket 1230).
L'hégémon d'une ligue engage son trésor dans un conflit par un décret `league_conflict_contribution` de son assemblée, qui désigne la ligue, le conflit et un montant borné par la configuration (`decrees.models.league_conflict_contribution`, de 600 à 60 000 oboles, comme une contribution au trésor).
Décision (la règle la plus simple) : la ligue contribue au camp où elle est entrée à la déclaration (ligue de la cité qui déclare ou de la cité visée), et seulement si son hégémon y est aussi ; une ligue fondée depuis, ou dont l'hégémon est entré dans la ligue après la déclaration, n'y contribue pas.
À la proposition, l'API refuse une ligue inconnue ou dissoute (`LEAGUE_NOT_FOUND`), une cité qui n'en est pas l'hégémon (`NOT_HEGEMON`), un conflit inconnu ou fini (`CONFLICT_NOT_FOUND`), une ligue ou un hégémon hors du conflit (`NOT_IN_CONFLICT`) et un montant au-delà du trésor de la ligue (`LEAGUE_TREASURY_SHORT`).
La clôture le règle avec les décrets de conflit, dans l'ordre de la fin des votes, après l'expiration des conflits finis, sous le verrou de l'agora, une seule fois même rejouée.
Le montant voté est ramené au maximum du modèle en vigueur, puis payé s'il tient tout entier dans le trésor de la ligue, relu sous son verrou : une écriture `conflict.contribution` du trésor de la ligue au puits `sink_conflict_contributions` (5.5), et `DecreeApplied` dit le montant payé.
Décision : aucun plafond `spendingCapShareBps` ne s'applique ; le trésor d'une ligue n'existe que pour les conflits (« P40 »), et peut s'y vider tout entier.
Sinon le décret devient caduc : modèle fermé (`model_closed`), ligue dissoute (`league_inactive`), cité qui n'en est plus l'hégémon (`not_hegemon`), conflit fini, même par la clôture qui le règle (`conflict_inactive`), ligue ou hégémon hors du conflit (`not_in_conflict`), trésor qui ne couvre pas le montant (`uncovered`, avec ce qu'il permettait).
La contribution compte au score du camp de la ligue, comme celles des maisons, et ne donne de Timè à personne.
Aucun joueur ne lit la contribution d'une ligue en tant que telle : le décret, public, dit le montant engagé, les flux du trésor de la ligue la montrent (nature `other`), et le score n'est public qu'à la résolution.
Limite connue : la chronique n'annonce pas encore la résolution, ni le tribut.
Décision (écran, #743) : le score de chaque camp d'un conflit en cours n'est pas public, car les comptes d'une maison restent à elle (4.1).
L'écran montre pendant le conflit la seule contribution de la maison (`my_conflict_contributions`), et les scores, le vainqueur et le tribut une fois la résolution écrite (`conflict_resolutions`).
Décision (feuille de contribution, #1297) : le client ne propose que les galères à quai dans la cité de la maison, armées et sans cargaison.
Décision (#1327) : `my_ships` dit, pour chaque galère de la maison, le conflit en cours où elle est engagée (`engaged_conflict_id`, nul sinon) ; la feuille ne propose plus une galère engagée, et la nomme comme engagée.
Une maison ne lit ainsi que les engagements de ses galères, jamais ceux d'une autre maison.
Une galère que la feuille vient d'engager quitte sa liste sans attendre la relecture.
Une galère engagée entre la lecture et l'envoi reste refusée par l'API (`SHIP_ENGAGED`), ce que la feuille dit en mots.

Élection de l'hégémon (ticket 739).
Décision : chaque `leagues.hegemonTermDays` jours de jeu, les archontes en charge des cités membres votent, chacun au nom de sa cité, pour une cité membre, la sienne comprise (`league.voteHegemon`).
La cité la plus votée, seule en tête, devient hégémon ; une égalité, sans bulletin comprise, garde l'hégémon sortant.
Une cité sans archonte en charge (charge vacante, finie ou quittée par ostracisme, 6.4) ne vote pas ; une cité vote une fois par élection, même si son archonte change pendant le vote.
À la commande, l'API refuse `NOT_ARCHON`, `NOT_IN_LEAGUE`, `CANDIDATE_NOT_IN_LEAGUE`, `VOTING_CLOSED`, `ALREADY_VOTED` et `HEGEMON_ELECTION_NOT_FOUND` ; la base refait chaque contrôle et fait foi sous concurrence.
Le calendrier vient de la configuration (`leagues.hegemonTermDays` et `leagues.hegemonVotingDays`, ensemble, le vote au plus le mandat, absents avant #765, de 28 et 3 jours depuis, comme le mandat et le vote de l'archonte) : sans eux, aucune élection ne s'ouvre, et la fondatrice reste l'hégémon.
La clôture ouvre l'élection de chaque ligue en activité qui n'en a pas en cours : le premier mandat commence `hegemonTermDays` jours après cette clôture, chaque suivant à la fin du précédent, et le vote s'ouvre `hegemonVotingDays` jours avant.
Comme pour l'archonte (ADR 0007), le calendrier est fixé à l'ouverture, et un vote manqué (moteur arrêté) se rouvre entier à la clôture suivante, l'hégémon sortant restant d'ici là.
La clôture qui suit la fin du vote dépouille, juste après les décrets de ligue et avant l'entretien, une seule fois même rejouée, puis ouvre l'élection suivante.
Décision (la règle la plus simple) : ne comptent que les bulletins des cités membres au dépouillement, pour une cité membre au dépouillement.
Une cité qui quitte la ligue pendant le vote, même par un décret réglé par la clôture qui dépouille, ne vote plus, n'est plus choisie, et le bulletin qu'elle avait déposé ne compte pas.
Seule compte l'appartenance au dépouillement : une cité qui quitte la ligue pendant le vote puis y revient avant le dépouillement y compte de nouveau, avec le bulletin qu'elle avait déposé.
L'hégémon sortant est celui du moment du dépouillement : si l'hégémon a quitté la ligue pendant le vote, c'est le plus ancien membre restant qu'une égalité garde.
Une ligue dissoute avant le dépouillement n'élit personne (`dissolved`).
L'événement `HegemonElected` dit l'issue (`elected` ou `tie`), l'hégémon du mandat, le sortant, ses voix et les bulletins comptés ; une élue qui quitte ensuite la ligue laisse l'hégémonie au plus ancien membre restant, comme avant.
Décision (ADR 0007) : le vote est secret envers les joueurs ; ni la réponse de `league.voteHegemon` ni l'événement `HegemonBallotCast` ne nomment la cité choisie.
Comme pour l'archonte, ce secret ne vaut pas envers l'exploitant : le choix reste lié à la cité dans `hegemon_ballots`, et en clair dans le journal des commandes.
Les joueurs connectés lisent le calendrier et l'issue des élections des ligues de leur monde, le fait que leur cité a voté, sans son choix, et les voix de chaque cité choisie après le dépouillement (12).

## 6.6 Outils communautaires

- Messagerie privée, canaux par cité, ligue, confrérie et marché ; forum intégré par cité.
- Profil public de maison : blason, devise, palmarès, historique des mandats, avis des partenaires de contrat.
- **Chronique** : journal quotidien de chaque cité rédigé par l'IA à partir des faits du jour, avec tribunes libres des joueurs.
- **Parrainage** : un vétéran devient le proxène d'un nouveau ; les deux sont récompensés aux paliers de progression du filleul.
- **Jeux panhelléniques** : à chaque fin d'Olympiade, épreuves économiques par cité et par maison (meilleure marge, plus belle fête, plus longue route), avec titres permanents.

Dans la phase 3 (ticket 748), les Jeux de l'Olympiade concluent chaque Olympiade.
Une Olympiade dure `games.olympiadDays` jours de jeu (112, soit 16 semaines, 3), comptés comme les saisons depuis le lundi 5 janvier 1970 (`olympiadOfGameDay`) : chaque Olympiade commence avec une saison.
Ses jours se lisent avec l'horloge en vigueur, comme les comptes de la maison (4.1).
Épreuves de la phase, chacune ouverte si la configuration la nomme (`games.events`) :
- meilleur résultat d'exploitation d'une maison sur l'Olympiade (`operating_result`, colonne `operating_result` du compte de résultat, 4.1) ;
- plus grand nombre d'heures de mer arrivées (`sea_hours`) : la durée prévue, du départ à l'arrivée prévue, de chacun de ses voyages arrivés pendant l'Olympiade, sommée puis arrondie à l'heure inférieure ;
- plus grande dépense de liturgies (`liturgy_spending`) : dû, faste et prélèvements d'office, nature `liturgies` de ses flux de trésorerie ;
- pour les cités, plus grande dépense de fêtes (`festival_spending`) : ce que son trésor a versé par des écritures `city.festival` (5.5).

La première clôture jouée d'une Olympiade conclut celle qui s'achève, juste avant l'entretien.
Après une interruption plus longue qu'une Olympiade, elle conclut chacune de celles qui ont fini depuis la clôture précédente, de la plus ancienne à la plus récente ; la première clôture d'un monde n'en conclut aucune.
Chaque épreuve classe ses concurrents par score décroissant, à égalité le plus ancien (création, puis identifiant), puis le plus petit identifiant (`rankGamesEvent`, `packages/sim`).
Ni une maison PNJ de secours (8.3), ni une maison dont le compte est exclu (15.4), ni un concurrent de score nul ou négatif n'est classé.
Décision (ambiguïté du ticket, « meilleure marge ») : un résultat d'exploitation négatif ne classe pas ; une épreuve sans concurrent n'a pas de rang.
Le rang n reçoit la récompense et le titre du n-ième rang de son épreuve (`games.events[].ranks`, dix au plus) ; il y a au plus autant de rangs que la configuration en décrit.
La récompense est payée par le robinet `faucet_games_rewards` (5.5), à la trésorerie de la maison ou au trésor de la cité, en une écriture `games.reward` ; une récompense nulle n'a pas d'écriture.
Un titre est un identifiant que l'interface traduira (`victor`, `laureate` au départ) ; il ne s'achète pas, ne se perd pas et ne change pas, même si la maison est exclue plus tard.
La configuration initiale ouvre les quatre épreuves, trois rangs chacune, titre `victor` au premier et `laureate` aux deux suivants.
Depuis #765, leurs récompenses sont de 3 000, 1 500 et 750 oboles (5.5, « Calibrage de la phase 3 (2/2) ») ; elles étaient nulles avant.
Un événement `GamesConcluded` par Olympiade conclue porte ses rangs, même s'il n'en a aucun ; la chronique de chaque cité du monde annonce le premier de chaque épreuve.
Une Olympiade qui a son événement n'est pas conclue une seconde fois : rejouée, l'étape n'écrit rien, épreuves sans concurrent comprises.
La base tient un seul événement par monde et par Olympiade, un rang par épreuve et par Olympiade, une maison ou une cité une fois, et des jours qui répondent à l'indice de l'Olympiade pour sa durée.
La configuration est commune à tous les mondes : `games.olympiadDays` est la durée de l'Olympiade de chacun d'eux.
Olympe ne doit donc pas la changer dès qu'un monde a conclu une Olympiade.
Dans un tel monde, les périodes de deux Olympiades pourraient se recouvrir, ou un indice d'Olympiade déjà conclu revenir, et ses épreuves ne seraient alors pas reclassées.
La base ne l'empêche pas : elle ne vérifie que la cohérence de chaque rang avec sa propre durée.
Un joueur lit le palmarès (`public.games_results`) et les titres (`public.titles`) des mondes où il a une maison, sans les scores : les comptes d'une maison restent à elle seule (4.1).
Décision (ambiguïté du ticket) : le score ne sort pas de la base, seuls le rang, la récompense et le titre sont publics.
Hors de la phase : la plus belle fête jugée par les joueurs et les concours des fêtes de saison.
Limite connue : une commande dont la transaction commence avant la clôture qui conclut et valide après la lecture des scores n'y est pas comptée.
Dans la phase 3 (ticket 1253), tout joueur connecté lit les règles des Jeux en vigueur par la vue `games_rules` : la durée d'une Olympiade et les épreuves ouvertes, dans l'ordre de la configuration, avec la récompense et le titre de chaque rang ; aucune ligne sans section `games`.
Depuis #1270, la vue ne rend de chaque épreuve que son identifiant et ses rangs, et de chaque rang que sa récompense et son titre : un champ ajouté plus tard à la configuration ne devient pas lisible par tout joueur.
Une maison lit son classement provisoire par la vue `my_games_standing` : pour chaque épreuve ouverte de l'Olympiade en cours (celle du jour de jeu présent), son rang et le nombre de concurrents classables.
Depuis #1270, ce classement n'est plus calculé à la lecture : chaque clôture quotidienne l'écrit pour son monde, et la lecture ne relit que ce qu'a écrit la dernière clôture pour l'Olympiade en cours.
Décision (#1270) : tant que la clôture du jour présent n'est pas jouée, la lecture rend le classement écrit par la précédente, qui compte un jour de moins, s'il est de la même Olympiade ; un classement d'une autre Olympiade, ou d'autres jours après un changement de `games.olympiadDays`, n'est pas lu.
Une vente comptée, ou une exclusion validée, après la clôture ne change le classement qu'à la clôture suivante.
Décision (ambiguïté du ticket, « jours déjà écoulés ») : les scores sont ceux des jours de l'Olympiade du premier à la veille du jour présent, comme les comptera la clôture ; le premier jour, rien n'est classé, et le classement ne bouge qu'une fois par jour.
Le classement est celui de `rankGamesEvent`, égalités comprises : ni maison PNJ, ni compte exclu, ni score nul ou négatif, puis score décroissant, ancienneté et identifiant.
Décision : le rang provisoire est la place parmi tous les concurrents classables, même au-delà des rangs récompensés ; une maison non classable a un rang nul et voit le nombre de concurrents.
Pour une épreuve de cités, la ligne donne le rang de la cité de la maison.
Aucun score ne sort de la base, ni le sien ni celui d'un autre ; une maison ne lit que son propre classement, un compte sans maison ne lit rien, un visiteur anonyme ni l'une ni l'autre vue.
Dans la phase 3 (ticket 749), l'onglet Cité a une pastille Jeux : le palmarès des Olympiades conclues, lu dans `public.games_results`.
Il montre, de la plus récente à la plus ancienne, chaque Olympiade avec ses dates, puis chaque épreuve et ses rangs.
Un rang nomme la maison (lien vers sa fiche, 6.6) ou la cité classée, avec sa récompense si elle n'est pas nulle ; jamais de score.
La lecture est bornée à 120 rangs : si elle atteint cette borne, l'Olympiade la plus ancienne, peut-être coupée, n'est pas montrée et l'écran dit que les plus anciennes ne le sont pas.
Au-dessus du palmarès, une carte montre l'Olympiade en cours : son numéro, les jours qui restent avant les Jeux (le jour présent compris) et chaque épreuve ouverte.
Les règles viennent de la vue `public.games_rules`, l'Olympiade du jour de jeu présent de `olympiadOfGameDay` ; sans section `games` dans la configuration, la carte n'est pas montrée.
Pour chaque épreuve, la carte dit le rang provisoire de la maison et le nombre de concurrents classables, lus dans `public.my_games_standing`, sans score.
Ce classement est écrit à chaque clôture sur les jours écoulés de l'Olympiade et l'écran l'annonce comme provisoire : il peut changer jusqu'aux Jeux.
Une maison sans rang (aucun score positif, maison PNJ ou exclue) se lit « Pas encore classée » ; le premier jour de l'Olympiade, rien n'est classé et l'écran le dit.

Dans la phase 3 (ticket 705), la fiche publique d'une maison est l'écran `/maison/<identifiant>`.
Elle montre le blason, le nom, la cité, le statut de métèque ou de citoyenne, la Timè (4.1), et les mandats en cours puis passés.
Elle ne lit que des vues publiques : `houses`, `house_honor`, `offices`, `npc_houses` et `titles`, jamais une vue `my_*`.
Décision (ambiguïté du ticket, « mandats passés et en cours ») : seules les charges pourvues sont des mandats, les candidatures n'y figurent pas.
Depuis le ticket 749, elle montre aussi ses titres des Jeux de l'Olympiade, lus dans la vue publique `titles`.
Chaque titre dit son nom traduit, l'épreuve et l'Olympiade, le plus récent d'abord ; une maison sans titre le dit.
Jamais de score ni de récompense : seuls le rang et le titre sont publics.
Décision : une maison absente, d'un autre monde ou désignée par une adresse mal formée mène à l'écran introuvable, sans qu'aucune autre vue soit lue ; la devise, les cosmétiques et les avis des partenaires attendent.
La vue `houses` ne rend d'ailleurs à un joueur que les maisons de son monde (#857) : une maison d'un autre monde n'arrive plus dans la réponse.
On y arrive par le nom d'un auteur de message, d'un candidat et de l'archonte en charge.

Dans la phase 2 (ticket 273), la discussion compte deux sortes de canaux.
Décision (ambiguïté de cette section) : un canal par cité, où écrit et lit toute maison de la cité, citoyenne ou métèque, et des conversations privées entre deux maisons d'un même monde, de la même cité ou non.
Les canaux de ligue, de confrérie et de marché et le forum de la cité viennent avec les phases suivantes.
Une conversation privée s'ouvre par `chat.openDirect` ; elle est unique pour une paire de maisons, quel que soit qui l'ouvre, et une maison ne converse pas avec elle-même.
Elle ne s'ouvre qu'avec une maison de joueur : une maison PNJ de secours (8.3), sans compte pour la lire, est refusée comme une maison inconnue (#949).
Un message s'écrit par `chat.post`, dans le canal de sa cité ou dans l'une de ses conversations, nulle part ailleurs ; un canal où la maison n'écrit pas est refusé sous le même code qu'un canal inconnu (`CHANNEL_NOT_FOUND`), pour ne pas révéler les conversations des autres.
Le texte est débarrassé de ses blancs de début et de fin, ne peut être vide ni porter de caractère de contrôle (hors saut de ligne et tabulation), et compte au plus `chat.maxMessageLength` caractères (500).
Une maison écrit au plus `chat.rateLimit.messages` messages (10), tous canaux confondus, sur toute fenêtre glissante de `chat.rateLimit.windowSeconds` secondes (60) ; au-delà, `TOO_MANY_MESSAGES`.
Ce débit s'ajoute à la limite générale de l'API par commande (13).
Son refus est un refus métier, journalisé comme les autres (statut 409), et non un refus avant exécution : il n'entre pas dans les compteurs `rate_limited` de la Vigie.
Un message masqué par la modération (#275, #276) reste listé, dit masqué, mais ne rend plus son texte aux joueurs.
Dans la phase 2 (ticket 275), un message qui contient un terme interdit de la configuration (`moderation.bannedTerms`) est refusé avant tout enregistrement (`MESSAGE_REJECTED`) ; le terme n'est ni rendu ni journalisé.
Décision (ambiguïté du ticket, « comparaison sans casse ni accent ») : la comparaison se fait mot à mot.
Le texte et chaque terme sont décomposés (NFKD : les lettres pleine chasse ou mathématiques, comme « 𝐌 » ou « ℳ », rejoignent leur lettre), puis mis en minuscules, privés de leurs accents et de leurs caractères de format (espace sans largeur, trait d'union conditionnel), le sigma final ramené au sigma, puis découpés en mots sur tout ce qui n'est ni lettre ni chiffre.
Un terme, d'un ou de plusieurs mots, n'est reconnu que là où il forme des mots entiers qui se suivent : « con » ne refuse pas « conseil », « fils de chien » refuse « Fils-de-chien ».
Limites connues : un terme écrit lettre à lettre (« c o n »), avec des chiffres pour des lettres (« c0n »), au pluriel ou sous une forme fléchie absente de la liste, ou avec une ligature (« œ ») que la décomposition ne sépare pas, n'est pas reconnu.
Un compte réduit au silence (13) n'écrit plus (`SILENCED`) : il lit, signale, ouvre une conversation et fait appel.
Le même filtre et le même silence valent pour le nom d'une maison, à la fondation et au renommage (15.4), pour celui d'une ligue (6.5) et pour celui d'une banque (5.4, #1102).
Toute maison signale un message visible d'une autre maison, dans un canal qu'elle lit, sous l'un des motifs de la configuration (`moderation.reportReasons`), par `chat.report`, une fois par message (`ALREADY_REPORTED`) ; ni ses propres messages (`OWN_MESSAGE`), ni un message déjà masqué (`MESSAGE_HIDDEN`).
Un message d'un canal qu'elle ne lit pas est refusé comme un message inconnu (`MESSAGE_NOT_FOUND`).
Décision (18, conservation limitée) : le moteur supprime chaque message `chat.retentionDays` jours après son écriture (30) ; le journal des commandes n'en garde pas le texte (ADR 0002).
Dans la phase 2 (ticket 274), les messages arrivent sans recharger la page, par Realtime (ADR 0008).
Un message validé est diffusé sur le sujet de son canal pour le canal d'une cité, et sur le sujet de chacune des deux maisons pour une conversation privée.
Décision (ambiguïté du ticket, « le sujet de son canal ») : une conversation privée est diffusée aux maisons, pour que la première réponse d'une conversation que l'autre maison vient d'ouvrir arrive en direct et qu'un client tienne deux abonnements quel que soit son nombre de conversations.
La diffusion ne porte que des identifiants : le texte se relit par la vue des messages, sous règles par ligne.
Le masquage d'un message est diffusé de même, sous l'événement `message_hidden` et avec les seuls identifiants : le client relit le canal et ne montre plus le texte (#532).
Un joueur ne s'abonne qu'aux canaux qu'il lit et aux sujets de ses maisons ; aucun client ne diffuse.
L'onglet Messages compte les messages non lus sur l'appareil (10, écran 8).

Dans la phase 2 (ticket 271), la chronique paraît à chaque clôture quotidienne, une par cité, et raconte ce qui s'est passé depuis la clôture précédente, résultats de celle-ci compris.
Décision (ambiguïté de cette section et de 15.2) : la chronique d'un jour de jeu paraît à la clôture qui l'ouvre, comme une gazette du matin ; on ne programme une version de configuration que pour la prochaine clôture, si bien que la chronique annonce la version qui entre en vigueur à cette clôture, et non la veille.
Ses faits sont lus dans les journaux, jamais inventés : les échanges de l'agora (volume, prix bas, haut et moyen des `chronicle.maxGoods` biens les plus échangés, en oboles entières, et le nombre des autres), les navires arrivés par cité de départ, l'archonte élu et ses voix, les décrets dépouillés, appliqués ou tombés, les événements du monde qui commencent (jamais ceux à venir : 7.3), la version de configuration qui entre en vigueur et la population de la cité avant et après la clôture.
Les événements de domaine comptés sont ceux des cités du monde écrits entre la fin de la clôture précédente et la fin de celle-ci ; sans clôture précédente, depuis la clôture de la veille.
Une nouvelle version de configuration est annoncée quand la clôture a lu une autre version que la clôture précédente : une programmation annulée (par Olympe ou par le moteur) n'est pas annoncée, et un monde sans clôture précédente n'annonce rien.
Un archonte élu dont la maison est introuvable est annoncé sans nom.
Depuis #748, la chronique de chaque cité du monde annonce aussi la fin des Jeux de l'Olympiade (6.6) : pour chaque épreuve, la maison ou la cité classée première, sans score ni récompense ; un premier dont la maison est introuvable n'est pas annoncé.
Depuis #730, la chronique de la cité d'arrivée compte aussi les cargaisons perdues en mer dans la journée, par cité de départ, sans nommer de maison (4.6).
Depuis #1152, un convoi y compte pour un seul navire arrivé, le navire escorté : ses galères d'escorte n'y sont pas comptées, une galère partie seule l'est (4.6).
Depuis #737, elle annonce les ligues que la cité fonde, rejoint ou quitte, et la dissolution de sa ligue (6.5) ; depuis #741, les conflits de la cité, déclarés ou finis, face à la cité ou à la ligue adverse.
La chronique n'est écrite que `chronicle.settleSeconds` secondes après la fin de la clôture (60), pour qu'une commande commencée avant cette fin soit validée.
Seule la dernière clôture d'un monde a sa chronique : comme une clôture manquée (3), une chronique manquée n'est pas rattrapée.
Le moteur la compose d'abord par des gabarits `fr` et `en` (règle 6) : c'est la chronique que lit le joueur quand l'IA est coupée ou que sa réécriture est rejetée.
La passerelle IA (usage `chronicle`, 8.4) la réécrit ensuite à partir des faits et de ce brouillon ; une réécriture vide ou plus longue que `chronicle.maxTextLength` caractères (2 000) est rejetée au profit des gabarits.
Une réécriture ne cite de nombre qu'en chiffres latins, et seulement un nombre des faits : un décimal, ou un nombre dont les milliers séparés par une espace, une virgule, un point ou une apostrophe forment un nombre absent des faits, la fait rejeter.
Elle est aussi rejetée pour tout nombre écrit autrement : chiffres non latins et fractions, chiffres romains de deux lettres majuscules au moins (ordinaux compris, comme « XIIe »), nombres et ordinaux en lettres en français et en anglais, zéro et à partir de deux (« second » et « seconde » compris), et une liste fermée de quantités en lettres.
Cette liste compte les quantités (dizaine à centaine, huitaine, neuvaine, quinzaine, millier, myriade, moitié, demi, tiers, quart, paire, dozen, score, half, twice, thrice, quarter, pair, couple, both, trio, duo, nil, nought, naught), les durées qui comptent des années (siècle, décennie, centenaire, millénaire, century, decade) et les racines des multiplicatifs, avec toutes leurs formes dérivées (doubl…, tripl…, quadrupl…, quintupl…, sextupl…, septupl…, octupl…, décupl…, centupl…, halv…, tout mot en -fold), ainsi que tout mot en -illion (trillion, quadrillion…).
« Un », « une », « one » et « a », qui sont aussi des articles, restent permis.
Les noms des cités et des biens de la configuration sont retirés du texte avant ce contrôle, comme tout nom retiré seulement là où il forme un mot entier (« Vin » ne cache pas « Vingt ») ; le nom d'une cité en base ou d'une maison élue ne l'est que s'il ne porte lui-même ni nombre écrit autrement qu'en chiffres latins, ni chiffre absent des faits, et ne mêle pas plusieurs écritures dans un mot : une réécriture qui cite une maison « Mille Oboles » ou « Deux Rives » est rejetée au profit des gabarits.
Le texte et les noms sont normalisés avant le contrôle (NFKC, caractères de format comme l'espace sans largeur ou le trait d'union conditionnel retirés), les chiffres non latins et les fractions étant lus avant ce repliement ; un mot qui mêle des lettres latines et celles d'une autre écriture (« dеux » au е cyrillique) est rejeté.
Depuis #1104, une réécriture est aussi rejetée si le texte d'une langue tait une maison (archonte élu, premier des Jeux) ou une ligue (de la cité, ou adverse d'un conflit) que les gabarits de cette langue citent ; la comparaison se fait sans casse ni accent, en mots entiers, et reste déterministe, sans modèle (règle 6).
Les gabarits n'écrivent aucun nombre en lettres.
La chronique de repli n'est pas soumise à ce contrôle : elle le passe, sauf quand un nom de maison ou de cité en base porte lui-même un nombre.
Limites connues : un nombre cité est accepté s'il figure parmi les faits, même rattaché au mauvais fait (le prix d'un bien donné pour le nombre de navires, par exemple) ; un nombre écrit sous une forme absente de la liste, ou dans une autre langue que le français et l'anglais, n'est pas détecté.
Le contrôle laisse aussi passer des marques invisibles qui ne sont pas des caractères de format (U+034F, sélecteurs de variante), glissées dans un mot de nombre.
Il laisse passer des marques combinantes visibles ajoutées à un mot de nombre (« vińgt »).
Il laisse passer le i sans point (« vıngt »), lettre latine que le repliement NFKC ne ramène pas au i.
Il laisse passer un mot entièrement non latin qui mêle deux autres écritures (« ԁеυх », cyrillique et grec) : seul le mélange avec des lettres latines est rejeté.
Il laisse passer un nombre écrit entièrement dans une autre écriture (« два »).
Ces formes sont improbables de la part d'un modèle.
Un nom de maison ne peut porter ni marque invisible ni marque combinante, mais peut porter des lettres d'autres écritures, le i sans point ou des lettres accentuées : un tel nom, s'il ne contient aucun nombre ni aucun mot qui mêle des écritures, est retiré du texte comme les autres.
À l'inverse, un mot de la liste qui sert à autre chose (« neuf » pour « nouveau », « un quart d'heure », « harbour quarter », « score ») fait rejeter la réécriture : ce faux positif est sans danger, la chronique paraît alors par les gabarits.
Un bien ou une cité ajoutés plus tard par Olympe sans traduction dans les gabarits du moteur s'affichent dans la chronique sous leur identifiant (une cité, sous son nom en base).
Une chronique est écrite une fois par cité et par clôture : rejouer la tâche n'écrit rien de plus, et deux moteurs ne l'écrivent pas ensemble.
Elle ne change plus une fois écrite, et garde sa source (`ai` ou `fallback`).
Tout joueur connecté lit les chroniques de toutes les cités (vue `chronicle_articles`), sans leurs faits ; un visiteur anonyme n'en lit rien.
L'onglet Cité montre la chronique la plus récente en entier et les six précédentes repliées ; une chronique réécrite par l'IA le dit, et rappelle qu'elle peut attribuer un nombre au mauvais fait.
Les tribunes libres des joueurs viennent avec une phase suivante.

## 6.7 Formes de concurrence

Guerre des prix, course à la qualité, verrouillage d'une ressource, débauchage d'artisans, surenchère sur une concession, prise de contrôle d'une société, campagne électorale, concurrence fiscale entre cités, contrefaçon et renseignement commercial (voie d'Hermès, avec risque d'être découvert).
