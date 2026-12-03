# 10. Expérience et interface

L'interface est conçue d'abord pour le téléphone, puis densifiée pour l'ordinateur : même application web responsive, deux mises en page. La règle est qu'une action courante se fait en trois touches au plus.

## Navigation

| Onglet | Contenu |
| --- | --- |
| Maison | Tableau de bord, sites, personnel, comptes, famille |
| Carte | Archipel, cité, parcelles, routes et navires en mer |
| Agora | Carnets d'ordres, contrats, enchères, fret, travail |
| Cité | Assemblée, magistrats, trésor, temples, chronique |
| Messages | Canaux, messagerie, notifications, mentor |

Sur téléphone, barre d'onglets en bas et écrans en fiches empilées. Sur ordinateur, barre latérale, panneaux multiples redimensionnables et tableaux denses triables, parce que les joueurs de gestion veulent voir leurs chiffres.
Chaque onglet porte une icône au trait ; l'onglet actif est marqué par sa couleur et un trait (#575).
L'onglet Messages porte le nombre de messages non lus de tous les canaux, compté comme dans l'onglet sans rien marquer lu : une pastille chiffrée sur ordinateur, un point sur téléphone, et le compte en clair dans le nom du lien.
Hors de l'onglet Messages, ce compte est relu à chaque changement d'écran, au retour sur l'onglet du navigateur, à intervalle (`chatSafetyRereadSeconds`) et quand un canal est marqué lu.
À partir de 1 024 px, la barre latérale porte la marque, la carte de la maison (blason, nom, cité, statut et trésorerie), les cinq onglets et, en bas, un bouton Réglages.
En dessous, un en-tête compact montre le blason, le nom et la cité de la maison et l'heure de jeu, avec le bouton Réglages réduit à son icône, sous le même nom accessible.
Le bouton Réglages ouvre une feuille : lien vers la Boutique (#755), thème (clair, sombre ou celui de l'appareil), langue, naissance déclarée et déconnexion ; Échap la referme et rend le foyer au bouton.
Le lien Boutique ferme la feuille et ouvre l'écran `/boutique`, qui n'a pas d'onglet de navigation : il se quitte par le retour.
La naissance déclarée (#1227) montre le mois et l'année lus par `public.my_birth`, et deux listes (mois, année) pour la corriger vers un âge plus jeune par `account.correctBirth` ; les années offertes vont de l'année en cours à celle déclarée.
Une naissance qui ne rajeunit pas, ou postérieure au mois en cours, est refusée sous le champ sans appeler l'API, et la feuille dit que vieillir une déclaration passe par l'équipe, sur demande écrite au support.
Un compte sans déclaration lit qu'il n'en a pas et que les achats lui restent fermés, et la déclare par les mêmes deux listes, de l'année en cours à 1900, par `account.declareBirth` (#1319, spécification 18).
Une naissance incomplète ou postérieure au mois en cours est refusée sous le champ sans appeler l'API ; l'âge minimal, compté au fuseau du jeu, est dit par la commande (`TOO_YOUNG`), comme à la fondation.
Déclarée, la naissance s'affiche et le formulaire passe à la correction ; une déclaration faite entre-temps d'un autre appareil (`BIRTH_ALREADY_DECLARED`) est relue et affichée de même.
Les années offertes se comptent dans le fuseau du navigateur, non dans celui du jeu : la commande et la base gardent la borne exacte.
Avant la connexion, le jeu et Olympe choisissent la langue au même endroit, à droite de l'en-tête, par un même sélecteur de `@oikos/ui` (`LanguageSelect`) stylé par les jetons, sur une liste native (#868).
La langue du jeu est celle du compte et le suit d'un appareil à l'autre (#756) : à la première visite, celle du navigateur (le français à défaut de l'anglais), puis celle que le joueur choisit dans l'en-tête ou les Réglages.
Le client l'envoie au compte par `account.setLocale` au premier choix, c'est-à-dire à la première session d'un compte qui n'en a pas, puis à chaque changement ; il la mémorise aussi sur l'appareil.
À chaque ouverture de session, il lit la langue du compte (`my_locale`) et l'applique ; une lecture en échec ne change rien.
Décision : un choix fait sur l'appareil que le compte n'a pas encore reçu (avant la connexion, ou envoi en échec) part à la session suivante et l'emporte sur la langue du compte ; une lecture partie avant un choix ne le défait pas, et les envois partent dans l'ordre des choix.
Seule la réponse à l'envoi du dernier choix le retire des choix à envoyer : un envoi plus ancien qui réussit ne dit rien d'un choix fait depuis, même de la même langue.
La fermeture d'une session oublie le choix en attente : il ne part pas au compte suivant sur le même appareil.
Nombres, montants et dates suivent la langue du compte sur tous les écrans (#757) : `Intl` avec la langue de l'interface, jamais un format écrit en dur (« 1 234 » en français, « 1,234 » en anglais ; « 17/11/2026 » et « 11/17/26 » ; pluriels de la monnaie par `money.drachmas` et `money.oboles`).
Un test par onglet (Maison, Carte, Agora, Cité, Messages) vérifie ces formats en anglais.
Les tests de bout en bout de la tranche de départ et de l'Agora se rejouent dans un navigateur anglophone (`apps/web/e2e/english.spec.ts`) et cherchent les mots français les plus courants sur chaque écran visité : l'interface anglaise n'en porte aucun.
Le courriel de connexion part dans la langue du compte (14.3) : l'écran de connexion joint sa langue à la demande de lien, et le client recopie celle du compte dans les métadonnées de Supabase Auth à chaque ouverture de session et à chaque changement.
Le thème de l'appareil n'est pas mémorisé : il suit le réglage du système, même quand celui-ci change en cours de partie.
L'onglet Maison a ses rubriques en pastilles, en tête de la vue d'ensemble et de l'écran Sites (#693) : Vue d'ensemble (le tableau de bord, `/`), Sites (`/sites`), Personnel, Immobilier, Comptes et Finances.
Ce sont des liens, un par écran ; celui de l'écran ouvert est plein et marqué comme la page courante, et la gélule défile quand elle est plus large que l'écran.
Toute rangée de pastilles ou de navigation plus large que l'écran défile ainsi, celles du jeu comme celle des modules d'Olympe (#862).
Elle s'ouvre centrée sur son élément actif, se recentre quand il change, et montre en entier l'élément qui prend le foyer.
Un fondu marque chaque bord où il reste du contenu ; sans débordement, aucun fondu.
Quand l'API refuse une session (`UNAUTHENTICATED`, #565), le jeu comme Olympe la renouvellent d'abord : un jeton expiré au réveil d'un appareil, ou sous une horloge en retard, ne déconnecte personne.
Renouvelée, la session reste ouverte et l'écran invite à réessayer dans un instant ; la commande repart sous la même clé, que l'API n'a pas consommée.
Si Supabase Auth ne répond pas, la session reste aussi ouverte, avec son jeton de renouvellement.
Si Supabase Auth refuse le renouvellement (compte effacé depuis la connexion, session révoquée), la session est fermée sur l'appareil et l'application revient à la connexion.
Un seul renouvellement par jeton refusé : si l'API refuse encore le jeton issu d'un renouvellement (compte effacé sans que ses sessions soient fermées, par exemple), la session est fermée sans nouvel essai, et aucune boucle de renouvellements ne s'installe.
L'écran de connexion dit alors pourquoi, en français et en anglais, et donne le foyer au champ de l'adresse, que ce message décrit ; il ne le dit plus après la connexion suivante.
Si Supabase Auth refuse l'envoi du lien pour excès de demandes (statut 429), l'écran dit d'attendre quelques minutes plutôt que de promettre un nouvel essai « dans un instant » (#953).
La connexion tient en une carte centrée : sur téléphone la scène d'accueil la surmonte, sur ordinateur elle se tient à son côté.
Sur ordinateur, le bloc est aussi centré en hauteur (#869).
Un envoi refusé s'affiche sous le champ de l'adresse, qu'il décrit et marque invalide.
Un Stepper nomme ses étapes sous sa barre ; Continuer, ou la confirmation, prend la largeur que laisse Retour (#869).
Dans un Stepper, Entrée dans un champ de saisie vaut Continuer ; une étape peut garder le joueur sur place (`check`) en expliquant pourquoi, et un refus de l'API qui se corrige à une étape y ramène le joueur (`initialStep`).
La création de maison se fait en quatre étapes : le nom, le blason, la cité d'accueil, puis un récapitulatif confirmé par « Fonder la maison ».
Un nom invalide garde l'étape et se dit sous le champ ; continuer sans cité choisie est refusé de même, aucune cité n'étant choisie d'avance.
Un refus de l'API qui se corrige au nom (nom pris, refusé par la modération, compte réduit au silence) ou à la cité (plus de travailleurs libres) ramène le joueur à cette étape, saisie conservée, le message près du champ.
Tout autre refus reste affiché sur le récapitulatif.
À l'étape de la cité, chaque cité est une carte de choix : sa vignette, son nom, l'emblème de son dieu protecteur, son terroir, son port et son premier site, lus dans la configuration.
Sous 768 px la vignette se place à gauche du texte, au-delà elle le surmonte.
La carte choisie se reconnaît à sa bordure de 2 px, son fond léger et sa coche ; le foyer clavier s'affiche sur la carte.
Le nom accessible de la carte est celui de la cité seule, et sa description reprend en texte dieu, port, terroir et premier site.
Douze cités (#707) : au-dessus des cartes, deux listes de choix filtrent les cités par dieu protecteur et par matière première du terroir (nommée par son bien), et une région polie dit combien de cités sont montrées.
Sans cité qui réponde, un bouton retire les filtres ; une cité choisie puis cachée par un filtre reste choisie, et le récapitulatif la nomme.
Le récapitulatif reprend le nom, le blason, la cité et son dieu protecteur.
Les clés d'idempotence, les régions vivantes et le foyer sont ceux des autres commandes.

## Écrans clés à maquetter en premier

1. Tableau de bord de la maison : trésorerie, alertes, production en cours, tâches du jour.
   Il s'ouvre sur quatre chiffres clés (#693) : la trésorerie, avec sa variation sur les 7 derniers jours de jeu, le séquestre de ses achats et ses ordres ouverts à l'agora ; le résultat d'exploitation du jour de jeu en cours, avec ses ventes et ses charges ; les stocks valorisés du bilan ; les sites en activité (ni à l'arrêt, ni sans production), avec leurs travailleurs et intendants.
   Le solde de fin de chaque jour se retrouve à rebours du solde lu et des flux nets de la trésorerie (`my_cash_flows`) ; sans horloge du monde, aucun jour n'est daté : ni variation, ni résultat du jour, et une valeur non lue s'écrit « — », jamais zéro.
   Première version des alertes (#259) : travailleurs sans logement dans les cités où une nuit d'hébergement coûte, bien à rénover (état sous le seuil où il ne loge plus personne) ou dont l'entretien est impayé, bail résilié pour loyer impayé à la dernière clôture du monde de la maison, chacune avec un lien vers l'écran Personnel ou Immobilier.
   Rien à signaler : la carte se tait.
   Un présage de Némésis en attente (`my_omens`, sans issue, #736) y est aussi une ligne, qui mène à l'écran du temple (`/cite/temple`) ; réglé, ou celui d'une autre maison, il n'alerte pas.
   Ces alertes forment la carte « À faire aujourd'hui » (#693) : une ligne par alerte, avec son icône, qui est tout entière le lien vers l'écran où y répondre.
   La courbe de la trésorerie montre le solde de fin de chacun des 14 derniers jours de jeu ; c'est une image décrite (premier et dernier solde, plus haut, plus bas), doublée d'un tableau des mêmes soldes et de leur mouvement, ouvert au clavier, le jour le plus récent d'abord.
   Le plus haut et le plus bas se lisent au-dessus du dessin, jamais sur la courbe (#869).
   Sous 1 024 px, le titre dit « Bonjour » sans le nom de la maison, que l'en-tête compact porte déjà ; son nom accessible reste entier (#869).
   Sur ordinateur, la courbe et les tâches se partagent une rangée, la courbe seule quand rien n'est à faire ; sur téléphone, les tâches viennent d'abord, puis la production, puis la courbe.
   La production en cours (#693) range chaque site sur une ligne, en tableau sur ordinateur et en fiche sur téléphone : sa cité, l'avancement de son cycle à l'heure du serveur (ou son plafond atteint, son arrêt), ce qu'une récolte donnerait (« — » tant qu'elle n'est pas estimée), « Récolter » tant que sa production existe, et un lien vers sa fiche dans l'écran Sites.
   « Récolter » reste proposé quand rien n'est prêt : l'API dit pourquoi ; « Tout récolter » ne compte que les sites prêts, et chaque issue s'annonce sous sa ligne.
   L'avertissement d'une acquisition restée sans réponse y est rappelé, avec un lien vers l'écran Sites, tant que le joueur n'a pas dit avoir vérifié la liste.
   Le tableau de bord ouvre aussi l'écran Personnel (`/personnel`) : les travailleurs des sites de la maison, cité par cité, logés par ses biens ou hébergés chez les habitants, et le coût d'un jour de cet hébergement au prix du jour de la cité.
   Refonte (#694) : Personnel, Immobilier et Comptes s'ouvrent sur l'en-tête de page et les rubriques de l'onglet Maison en pastilles.
   Personnel donne ses totaux en cartes (travailleurs, logés par ses biens, hébergés, hébergement d'un jour), puis les cités en tableau triable, en fiches sur téléphone (`DataTable`) ; une cité dont le prix n'est pas encore fixé le dit et reste hors du total, qui le dit aussi ; aucune note ne le redit sous le tableau (#869).
   Il ouvre l'écran Immobilier (`/immobilier`) : les biens que la cité vend encore et les offres des maisons de son monde, les biens de la maison (état, entretien, entretien impayé) et ses baux.
   Refonte (#694) : chaque liste de l'Immobilier est un tableau triable, en fiches sur téléphone (`DataTable`).
   Dès que les offres viennent de plus d'une cité, une liste de choix les filtre par cité, « Toutes les cités » d'abord (#869).
   Les baux disent le bien, le rôle de la maison (locataire ou bailleur), le loyer d'un jour et l'état du bail.
   Chaque commande de l'Immobilier s'ouvre dans une feuille qui récapitule, au prix lu à son ouverture, ce qu'elle engage avant sa confirmation.
   Une commande aboutie ferme sa feuille ; son issue s'annonce sous le titre de la liste, où va le foyer.
   Un refus ou une réponse perdue laisse la feuille ouverte, saisie gardée, et s'y annonce près du bouton, dans une région vivante présente avant lui ; un nouvel essai après une réponse perdue repart sous la même clé.
   La feuille de fin de bail rappelle le rôle, le loyer et que la fin demandée est définitive.
   Les offres disent le bien, marqué quand son entretien est impayé, l'offre (cité, maison ou location), le prix et l'état ; « Acheter » ou « Louer » ouvre une feuille qui dit prix, état, entretien d'un jour, cité et, pour un bien impayé, depuis quand, avertissement qui décrit le bouton de confirmation.
   Les biens de la maison disent leur état, leur entretien d'un jour, leur situation (loué, en vente ou à louer, à leur prix) et un entretien impayé ; « Gérer » ouvre la fiche du bien, avec ses commandes.
   Dans la fiche, la rénovation (coût, état rendu) et le retrait de l'offre sont récapitulés avant leur confirmation.
   La mise en vente ou en location s'y fait par étapes : le prix, saisi avec des boutons ±, refusé à la saisie s'il n'est pas un entier positif d'oboles, puis le récapitulatif, avec le net attendu, avant « Confirmer l'offre ».
   Chaque commande de l'immobilier (achat, location, rénovation, mise en vente ou en location, retrait d'une offre, fin de bail) part au prix affiché ; restée sans réponse, elle repart sous la même clé au même prix.
   Ces clés sont gardées en stockage de session, comme celles des sites et des navires : elles survivent au changement d'onglet et au rechargement.
   Après chaque relecture, l'écran rend les clés des commandes qu'il ne propose plus, parce que leur effet est lu ou qu'elles ne peuvent plus être demandées : la même demande, proposée de nouveau plus tard, part sous une clé neuve.
   Le prix de vente et le loyer par jour ont chacun leur saisie et leur libellé.
   Sous le prix de vente, l'écran annonce le net du vendeur après la taxe de marché de la cité du bien (vue `city_rates`, même calcul et même arrondi que l'API), comme l'agora ; tant que ce taux n'est pas lu, ou s'il est nul, il n'annonce rien.
   Ce net est calculé au taux en vigueur à l'affichage, et le texte le dit : un décret peut changer le taux avant la vente.
2. Fiche de site : recette, personnel, stocks, marge unitaire.
   L'écran Sites (`/sites`, #693) porte les fiches des sites de la maison, avec en chiffres clés la trésorerie, le nombre de sites sur la limite du siège, les sites prêts à récolter (« — » tant que l'heure du serveur ou le stock ne sont pas lus) et le coût d'un jour des sites qui tournent (celui de leurs relances, que la clôture prélèvera ; « — » tant qu'un prix manque).
   Chaque fiche porte le pictogramme de sa production, son type et sa cité ; « Détails » du tableau de bord ouvre l'écran sur elle (`/sites#site-…`) et pose le foyer sur son titre.
   Sous son en-tête, la production en cours a sa barre de progression, comme au tableau de bord ; un site à l'arrêt le dit par son avis, sans barre (#869).
   L'issue d'une commande paraît une fois relu ce qu'elle a pu changer, et reste dans la fenêtre quand une relecture (sites, journées de travail, intendants, événements) agrandit une fiche au-dessus d'elle, jusqu'au premier geste du joueur (molette, doigt, pointeur, touche) ou cinq secondes au plus : son défilement n'est jamais interrompu (#869).
   Pendant la relecture des événements de rendement sous une borne nouvelle, ceux déjà lus restent rendus : la fiche ne passe pas par une hauteur plus petite.
   L'issue d'une commande de l'intendant paraît de même une fois l'intendant relu.
   « Acquérir un site » ouvre une feuille, par étapes : la production, chacune avec son pictogramme, son type et son prix, puis un récapitulatif chiffré (cycle, intrants, travailleurs, entretien par jour, prix, trésorerie après l'achat).
   Confirmer referme la feuille et envoie le prix vu ; l'issue s'annonce dans la région de l'acquisition, sous son bouton, comme l'avertissement d'une acquisition restée sans réponse, que le récapitulatif rappelle avant un nouvel achat.
   « Changer la production… » ouvre aussi une feuille par étapes : la production, parmi celles que la cité du site admet (Continuer reste inactif sur l'actuelle), puis ce qui change (extrants, intrants, travailleurs, entretien).
   Confirmer referme la feuille, rend le foyer à son bouton et annonce l'issue sur la fiche ; après un refus (récolter d'abord), le choix est gardé pour l'essai suivant.
   « Relancer » (5.5) ouvre une feuille qui détaille le prix d'un jour (entretien, salaires et hébergement, total) ; la relance part au prix vu, et son bouton disparaissant avec l'arrêt, le foyer passe à l'issue annoncée.
   L'intendant d'un site (4.4) se lit sur sa fiche : son état, le nombre de ses règles, ses dernières opérations et ses ordres ouverts.
   Son encart est resserré : le titre et « Embaucher un intendant » sur une ligne, l'explication dessous, en petit (#869).
   L'embauche (salaire d'un jour, postes occupés), la consigne (#280) et les règles s'ouvrent chacune dans sa feuille ; les règles, voie complète du jeu sans IA, gardent leur formulaire, sur lequel leur feuille pose le foyer, et la consigne y mène (IA coupée, refus, « Modifier »).
   Envoyer referme la feuille ; l'issue s'annonce sur la fiche, et une proposition de l'intendant y est signalée jusqu'à ce qu'on l'ouvre.
   La consigne écrite est gardée par la fiche jusqu'à un envoi réussi : un échec la rend à la feuille rouverte.
   Première version du personnel (#259) : travailleurs requis, logés ou non, salaire du jour de la cité et coût d'un jour (entretien, salaires et hébergement), qui est aussi le prix d'une relance.
   Un champ ou un verger dit la sécheresse ou la bonne année en cours dans sa cité (#417, vue `world_events`), avec sa fin et son ampleur.
   Sa récolte est estimée comme l'API la calculera (`cycleYield`, 4.3 et 7.4), à l'heure du serveur, sous les événements qui finissent après le début de son cycle en cours, et l'écart dû à l'événement est dit.
   L'arrondi se fait cycle par cycle, à l'unité inférieure : la baisse réelle peut dépasser le pourcentage annoncé ; deux événements d'un même modèle ne s'additionnent pas, le plus fort en cours compte.
   Une récolte estimée à zéro par une sécheresse est expliquée : récolter fait quand même avancer les cycles.
   Tant que ces événements ne sont pas lus, la récolte d'un champ ou d'un verger n'est pas estimée ; une lecture en échec est annoncée et se relit.
   Ces événements ne sont lus qu'une fois les sites lus, et seulement s'il y en a.
   Un site à l'arrêt n'annonce pas l'événement en cours : ses cycles sont gelés, sa récolte estimée est celle des cycles faits avant l'arrêt.
   L'issue d'une récolte faite explique l'écart de la quantité rendue par l'API à `cycles` × extrant : réduite à zéro ou de combien par une sécheresse, accrue par une bonne année ; « Tout récolter » nomme les sites touchés.
   Cette explication se déduit de la réponse de la récolte et du type du site, sans dépendre de la lecture des événements.
   Un écart d'un autre signe que celui du modèle (sécheresse en moins, bonne année en plus), par exemple après une version de configuration qui change l'extrant entre l'affichage et la récolte, n'est pas expliqué.
   « Tout récolter » entièrement réduit à zéro le dit « à rien », comme une récolte seule.
   L'issue d'une récolte qui a consommé une grâce (#477) dit ensuite son surplus bien par bien, tel que la réponse le porte (`grace`), après l'écart dû à l'événement.
   « Tout récolter » le dit site par site, à part du total des extrants, comme l'API le porte à part.
   L'onglet Cité montre le marché du travail du jour de la cité (salaire, taux d'emploi, prix de l'hébergement, travailleurs sans logement) et son parc de logements par taille.
   L'onglet Cité montre aussi les événements du monde en cours dans la cité (#417, vue `world_events`) : sécheresse, bonne année et caravane étrangère, chacune avec sa fin et son ampleur en pourcentage (pour une caravane, le bien demandé).
   « En cours » se lit à l'heure du serveur, relue chaque minute et au retour sur l'onglet ; un événement à venir n'est pas lisible (7.3), un événement fini disparaît sans rechargement.
   Seuls sont lus les événements qui finissent après une borne : l'heure du serveur à l'ouverture de l'écran, avancée à l'heure de la relecture qui suit la fin d'un événement lu ; une longue session ne garde pas les événements finis.
3. Carnet d'ordres d'un bien : profondeur, historique de prix, saisie d'ordre.
   Refonte (#695) : la fiche du bien porte son pictogramme, son stock libre dans la cité, le dernier prix en grand avec sa variation sur 24 heures, le meilleur achat et la meilleure vente du carnet, puis les boutons Vendre et Acheter.
   Les chandeliers, doublés de leur tableau, le carnet par niveau de prix et les ordres de la maison, chacun avec « Annuler », suivent ; sur ordinateur, le bien et le carnet sont à gauche, les chandeliers et les ordres à droite.
   Vendre et Acheter ouvrent une feuille en deux étapes : la quantité et le prix limite, puis le récapitulatif et le dépôt ; le bien et la cité sont ceux de l'écran.
   La quantité a des boutons ± et les raccourcis 25 %, 50 % et tout, bornés par le stock libre du bien dans la cité pour une vente, par ce que la trésorerie paie au prix saisi pour un achat.
   Le stock libre et la trésorerie sont relus à chaque ouverture de la feuille ; tant que cette lecture n'a pas abouti, la feuille ne borne rien et l'API juge seule.
   Une vente au-delà du stock libre ainsi lu est refusée à l'étape de la quantité, sans rien envoyer ; un achat au-delà de la trésorerie reste permis, il s'exécute pour la part payable (5.3).
   Sous le prix, la feuille propose le meilleur niveau du côté opposé qui n'est pas fait des seuls ordres de la maison, et dit ce qui s'y échangerait tout de suite.
   Ce meilleur prix est mis en avant, en grand dans un encart à l'accent (#869).
   Le récapitulatif donne le brut, la taxe de marché et le net d'une vente (le brut seul tant que la taxe n'est pas lue ou si elle est nulle), le coût au plus et le séquestre d'un achat.
   Un refus est dit dans la feuille, près du dépôt, qui garde le foyer ; un dépôt réussi ferme la feuille, son résultat paraît sous les boutons et y prend le foyer.
   La saisie survit à la fermeture de la feuille : restée sans réponse, la même saisie repart sous la même clé, même après une annulation entre-temps.
4. Carte de la cité avec parcelles et quartiers.
   Première version (#254) : l'onglet Carte montre l'archipel en vectoriel, sans parcelles.
   Refonte (#696) : l'archipel est un dessin fait à la main (`Archipelago`, `packages/ui/src/illustrations`) : mer et quadrillage discret, deux continents, une île par cité et des îlots, hauts-fonds autour des terres, rose des vents.
   Douze cités (#707) : les huit îles nouvelles ont chacune leur trait (le mont de Delphis, le pic de Dikaia, les deux anses d'Emporion, les bois d'Agrotera, la citadelle de Phrourion, le croissant de Myrrhinè, le volcan de Chalkeia, le détroit de Gamelia), et la côte de l'est recule pour laisser passer Gamelia.
   Chaque cité est posée sur son île par sa place dans `CITY_MAP_POSITIONS` (`packages/config/src/client.ts`), en millièmes du dessin : une valeur d'affichage, sans rien d'équilibrage, qui ne prétend à aucune distance, la durée d'une route venant de la configuration.
   Décision : ces places sont un réglage du client, non versionné en base, parce que le dessin des îles est lui-même dans le client.
   Une cité sans place (ajoutée par Olympe avant que le client ne dessine son île) est posée par la règle de la première version : sur une ellipse, dans l'ordre des identifiants de configuration de toutes les cités.
   Le dessin montre les routes en pointillés et leur durée de référence (en accent celles où un navire de la maison est en mer), la cité de la maison en accent, le nombre de navires de la maison à quai sous chaque cité, et ceux en mer sur leur route, à la part du trajet faite à l'heure du serveur, voile tournée vers leur destination et nommés quand la place le permet.
   Une échelle en heures de mer en donne l'ordre de grandeur : la longueur médiane d'une heure de route sur le dessin, pour 1, 2, 4 ou 8 heures.
   Les noms gardent leur taille à l'écran ; sur un dessin petit (téléphone), les durées et les navires à quai ne sont dits que par la liste.
   Douze cités (#707) : le nom d'une cité se pose au-dessus de son point, sinon au-dessous, à droite ou à gauche, la première place qui ne chevauche ni un autre nom, ni un point de cité, ni les boutons de la carte non zoomée, ni ses navires à quai ou son terroir ; les cités du nord se posent d'abord.
   La durée d'une route se pose au-dessus de son milieu, sinon au-dessous ; sans place libre, seule la liste la dit.
   Finitions (#869) : la durée se pose aussi à droite ou à gauche du milieu, et ni elle ni l'étiquette d'un navire ne coupe une route, ne couvre un navire, les boutons de zoom ou la légende ; un nom de cité évite d'abord les routes, et ne les coupe qu'à défaut d'une autre place.
   Sur un dessin petit, le calque Terroirs ne montre que le terroir de la cité choisie, et le dit sous la carte ; une cité au bas du dessin a son terroir au-dessus d'elle.
   La liste des routes est triée par cité de départ puis d'arrivée, en colonnes sur un écran large.
   La carte se déplace et se zoome (de ×1 à ×4), bornée au dessin : en glissant à la souris ou au doigt, à la molette, en pinçant, au clavier (un arrêt de tabulation : flèches, + et −, 0) et par trois boutons (zoomer, dézoomer, recentrer).
   Conflits (#743) : un blocus en cours barre d'une croix, en couleur de danger, chaque route entre une cité de chaque camp ; un port du camp qui déclare un embargo est cerclé en pointillés, en couleur d'alerte.
   Une carte sous le dessin double ces marques en mots : les routes fermées, et les ports sous embargo avec le droit de port majoré et les maisons visées ; la liste des routes marque aussi celles qui sont fermées.
   Un conflit fini n'a plus d'effet sur la carte, et le trajet allongé d'une guerre de course ne se dessine pas.
   Recentrer mène à la cité de la maison, zoomée au moins à ×2 ; un bouton ou une touche y glisse en 200 ms, sans animation sous `prefers-reduced-motion`.
   Un appui ne devient un glisser qu'au-delà de 4 pixels : en deçà, c'est un clic sur sa cible ; un glisser ne choisit rien. Tant que la carte n'est pas zoomée, le doigt y fait défiler la page verticalement, et pincer zoome.
   Une légende distingue les routes de la maison des autres (couleur et épaisseur, et la liste les dit) ; elle est sur la carte, ou sous elle quand la carte est étroite.
   Deux calques en pastilles, dans l'en-tête : Routes (routes et navires) et Terroirs (sous chaque cité, les biens de son terroir, d'après `city_identity` et les recettes de `site_rules`).
   Un panneau donne la cité choisie, celle de la maison d'abord, choisie par sa liste ou d'un clic sur la carte : population (vue `city_population` ; sans ligne, « Pas encore connue », #869), taxe de marché en vigueur (`city_rates`), le prix moyen observé des trois biens les plus échangés à son agora (`observed_prices`), dieu protecteur et terroir, et un lien qui ouvre l'agora sur elle (`/agora?cite=`) quand l'agora la propose (cités où la maison a un stock ou un site) ; sinon il ouvre l'agora de la cité de la maison, la nomme, et le panneau dit pourquoi.
   À côté de la carte (dessous sur téléphone), « Vos navires en mer » donne pour chaque voyage en cours sa route, sa cargaison, son arrivée prévue et une barre de la part du trajet faite, écrite en pourcentage.
   Il est doublé d'une liste au clavier qui porte les mêmes informations : les routes, puis chaque navire et son état (à quai, en mer vers sa destination avec l'arrivée prévue, désarmé).
   Le chantier naval propose chaque classe à son prix, en drachmes et oboles ; l'achat suit l'acquisition d'un site (4.2) : un achat resté sans réponse garde sa clé jusqu'à la relecture qui montre un navire de plus.
   Refonte (#696) : « Acheter » ouvre une feuille qui dit le prix, la cale, l'entretien par jour et la cité où le navire naît, et l'achat se confirme au prix vu ; l'issue s'annonce sous le chantier, où va le foyer, la feuille fermée.
   Sans réponse mais un navire de plus à la relecture, la même clé repart une fois pour connaître l'issue ; un navire de plus après une issue inconnue prévient le joueur, rappelé à chaque ouverture de l'écran tant qu'il n'a pas dit avoir vérifié sa flotte.
   La fiche d'un navire liste ses voyages (départ, arrivée prévue ou faite, cargaison) ; un voyage en mer à une lecture et arrivé à la suivante est annoncé, la flotte étant relue chaque minute ou à la demande.
   Refonte (#696) : ces voyages sont un tableau triable sur ordinateur, des fiches sur téléphone (`DataTable`), du plus récent au plus ancien ; l'arrivée dit « Arrivée prévue » ou « Arrivé » avec sa date.
   Le départ se fait depuis la fiche, dans une feuille (ADR 0011), par étapes : la destination, qui dit la durée pour la classe du navire et le coût, la cargaison, puis un récapitulatif (destination, durée, cargaison, tempête, vent et coût vus) et « Partir ».
   Décision (#696) : la refonte remplace les deux touches de la première version par ces étapes, une étape qui ne se valide pas (cargaison au-delà de la cale ou du stock libre) n'ouvrant pas la suivante.
   Par temps ordinaire, chaque destination tient sur une ligne : la cité, puis la durée et le coût ; son nom accessible reste la phrase entière (#869).
   Un départ fait ferme la feuille et son issue s'annonce sur la fiche, où va le foyer ; un refus ou une réponse perdue se dit dans la feuille, près de « Partir », qui reste ouverte.
   Tant que la requête est en vol, la feuille ne se ferme pas (Fermer inactif, Échap et le voile sans effet) et le dit : son issue y est toujours lue.
   Pendant une tempête en cours sur la route (#417, vue `world_events`, à l'heure du serveur), la destination dit la durée allongée comme l'API la comptera (`stormDurationSeconds`, la plus forte tempête de la route ; à égalité, celle du plus petit identifiant, soit la planification la plus ancienne) et celle par temps calme ; la destination choisie dit la tempête, sa fin et son ampleur.
   Tant que les tempêtes ne sont pas lues, la durée annoncée est celle du calme, et l'écran dit qu'elle est provisoire ; une lecture en échec le dit et se relit.
   Après un « Réessayer » réussi, le foyer va au titre de la carte.
   Une durée allongée égale à celle du calme une fois arrondie n'est pas annoncée comme allongée.
   Un vent favorable en attente de la maison (#477, vue `my_graces`) raccourcit la durée annoncée comme l'API la comptera : le plus ancien en attente, s'il retire au moins une seconde à la durée allongée par la tempête (`graceToConsume`, `fairWindSeconds`).
   La destination dit alors aussi la durée sans le vent ; la destination choisie dit que le départ consommera ce vent, de quel dieu, et ce qu'il retire au trajet.
   Un vent qui ne retire que quelques minutes au plus ne change pas la durée arrondie, mais la destination choisie dit qu'il sera consommé.
   Tant que les grâces ne sont pas lues, la durée annoncée est sans vent, et l'écran dit qu'elle est provisoire ; une lecture en échec le dit et se relit, avec les tempêtes, par un seul « Réessayer ».
   Décision (le ticket ne dit rien de leur relecture) : les grâces se lisent à l'ouverture de l'écran et après chaque départ, pas chaque minute, une grâce en attente n'expirant pas.
   Le départ fait dit ce que le vent a retiré au trajet, d'après la réponse de l'API (`fairWind`).
   L'arrivée annoncée après le départ est celle que rend l'API.
   La cargaison est facultative, prise dans le stock libre de la cité, et bornée par la cale et par ce stock ; le coût est annoncé avant l'envoi, et « le prix a changé » rend la main à une demande neuve au coût relu.
   Escorte (#1152) : à l'étape de la cargaison, la feuille d'un navire qui porte une cargaison propose, cases à cocher, les galères de la maison à quai et armées dans la cité, chacune avec la part du risque qu'elle retire ; elle n'en propose aucune à une galère.
   Les destinations, le récapitulatif et « Partir » disent alors la durée et le coût du convoi ; le récapitulatif nomme l'escorte et dit le risque avec elle et sans elle.
   Une galère engagée dans un conflit en cours (`engaged_conflict_id` de `my_ships`, #1563) n'est pas proposée en escorte : l'étape la nomme comme engagée.
   La feuille d'une galère engagée ne propose aucun départ : elle dit que la galère reste à quai jusqu'à la fin du conflit.
   Le risque annoncé compte la réduction de la classe du navire lui-même, comme l'API ; le départ fait dit combien de galères l'escortent, d'après la réponse de l'API (`escorts`).
   La liste des voyages d'une galère dit « en escorte » pour un voyage qui en escorte un autre (`my_voyages.escorted_voyage_id`).
   La même saisie restée sans réponse repart sous la même clé ; une autre saisie (destination, cargaison, escorte ou coût) est une autre demande, sous une clé neuve : si l'essai précédent avait abouti, le navire est en mer et la demande est refusée, sans second départ.
   L'entrepôt de l'onglet Maison montre aussi les cargaisons en mer, sous leur cité d'arrivée.
5. Séance de l'assemblée : décrets en cours, vote, débats.
   Première version (#264), dans l'onglet Cité : la vie politique (statut de la maison relu dans sa ligne de la vue `houses`, archonte en charge, élection en cours avec sa phase, son calendrier et ses candidats, résultats de la dernière élection dépouillée), l'assemblée et le trésor public ; les débats attendent la discussion de la cité (#274).
   Refonte (#697) : vie politique, assemblée, trésor, événements et chronique sont des pastilles de l'onglet Cité, la vie politique d'abord.
   Liturgies et ostracisme (#723) : deux pastilles de plus, Liturgies et Ostracisme, après l'assemblée.
   Liturgies : pour chaque maison désignée de la saison la plus récente, son genre et l'état de sa liturgie (à accomplir, accomplie, prélevée d'office), rangées par nom de maison, jamais un montant ni un ordre de fortune (4.1, 6.4) ; la maison désignée a le lien vers sa liturgie.
   La saison montrée est la plus récente que la cité ait désignée : l'écran ne lit pas le calendrier des saisons, que le client ne connaît pas.
   L'écran en donne le numéro, pour qu'une ancienne liste ne paraisse pas courante après un changement de saison.
   Le compteur « À accomplir » dit qu'il compte aussi les liturgies échues.
   Ostracisme : le vote le plus récent de la cité, avec sa clôture et son quorum ; une citoyenne qui n'a pas voté inscrit un nom dans une feuille par étapes (liste filtrable des citoyens de la cité, sa propre maison comprise, puis confirmation), une maison qui a voté le lit sans que le nom s'affiche, un métèque voit tout sans bouton.
   Si le citoyen choisi disparaît de la liste relue après un refus, la feuille revient au choix, le dit dans une région vivante qui prend le foyer, et n'affiche pas de récapitulatif vide.
   Dépouillé, le vote montre l'ostracisé et jusqu'à quand, les bulletins et les citoyens, et le décompte par nom ; égalité ou quorum manqué : personne n'est ostracisé.
   Le tableau de bord de la maison alerte d'une liturgie désignée et pas encore échue (genre, dû en drachmes et oboles, échéance), avec le lien vers l'écran de la liturgie (`/cite/liturgie`, rattaché à l'onglet Cité).
   Cet écran dit le dû, l'échéance et l'état ; une liturgie désignée s'accomplit dans une feuille de trois étapes : le dû vu, le faste (boutons ± et raccourcis, borné par la configuration lue dans `liturgy_rules`) avec la Timè et la Charis annoncées, puis le récapitulatif dont la confirmation envoie le dû vu.
   La Timè annoncée est celle que la maison gagnera, rognée à la borne de la Timè, et la feuille dit quand un faste plus grand n'en rapporte pas plus (#1105).
   Échue sans être réglée, la liturgie annonce son prélèvement d'office et la perte de Timè ; prélevée, elle le dit avec la Timè perdue lue dans le journal de la Timè de la maison.
   Sans configuration (`liturgy_rules` vide), l'état à accomplir dit pourquoi aucun bouton n'est offert, et l'état échu n'annonce aucune perte chiffrée.
   La Timè gagnée ou perdue ne s'affiche qu'une fois le journal lu : jamais de « 0 » transitoire.
   Ligues et conflits (#743) : deux pastilles de plus, Ligue et Conflits, après le trésor.
   Ligue : la ligue de la cité (nom, cité hégémon, cités membres présentes de la plus ancienne à la plus récente, avec leur date d'entrée), son trésor et la remise du droit de port entre membres (`city_rates`), ou, hors de toute ligue, un état vide qui renvoie aux décrets.
   L'élection de l'hégémon dit son calendrier ; l'archonte en charge dépose le bulletin de sa cité dans une carte d'action, un bouton par cité membre, une seule fois, et la cité qui a voté le lit sans que son choix s'affiche.
   Dépouillée, l'élection montre l'hégémon, ou l'égalité qui garde le sortant, et les voix de chaque cité.
   Conflits : les conflits en cours du monde, ceux de la cité d'abord, chacun en carte avec son genre, ses deux camps (ligues nommées), son effet, ses jours restants d'après l'horloge du monde, et ce que la maison y a apporté.
   Le score d'un camp ne se lit pas avant la résolution (6.5) : l'écran le dit.
   Les cinq derniers conflits finis montrent leur issue, les scores des camps, le vainqueur et le tribut.
   Contribuer (#1297) : sur un conflit en cours dont un camp compte la cité de la maison, une maison citoyenne ouvre une feuille par étapes, tant que `conflict_rules` ouvre les contributions ; sans cette ligne, ou pour un métèque, le bouton n'existe pas.
   Une `conflict_rules` illisible ne retire que le bouton : les conflits restent lisibles.
   Les quatre étapes sont la monnaie, les vivres, les galères, puis le récapitulatif chiffré.
   La monnaie est bornée par la trésorerie (`my_treasury`), chaque vivre par le stock libre de la maison dans sa cité (`my_inventories`, hors réservations), au prix de référence lu dans `conflict_rules`.
   Les galères proposées sont celles à quai dans la cité de la maison, armées et sans cargaison, à leur prix d'achat lu dans `ship_rules`.
   Une galère engagée dans un conflit en cours (`engaged_conflict_id` de `my_ships`, #1327) n'est pas proposée : l'étape la nomme comme engagée.
   Une saisie qui n'est pas un entier positif, ou qui dépasse sa borne, est dite sur son champ, en deux textes distincts, et l'étape n'avance pas.
   La confirmation envoie `conflict.contribute` avec la valeur vue ; l'API refuse une valeur qui a changé (`VALUE_CHANGED`) sans rien verser.
   Un refus s'affiche en mots dans la feuille, qui reste ouverte, même si la relecture des règles ferme ensuite les contributions.
   Après l'envoi, la feuille se ferme, la contribution de la maison est relue et annoncée, et le foyer va sur l'annonce.
   Aucun score de camp n'est montré en cours de conflit, ni dans la feuille ni après l'envoi.
   Le formulaire de décret propose aussi, d'après `decree_rules`, fonder, rejoindre, admettre, quitter et verser à la ligue, et déclarer un conflit (genre parmi ceux qui sont ouverts, cité ou ligue visée, durée et effets annoncés) ; les choix sont des cartes, le récapitulatif nomme les cités et les ligues.
   Le titre d'un panneau ne répète pas la pastille active : il n'est lu que par les lecteurs d'écran, et ne paraît que s'il prend le foyer.
   Les panneaux des pastilles quittées restent montés, cachés : une commande en vol garde sa clé, une saisie survit au changement de pastille.
   Les pastilles sont sous l'en-tête de page, qui porte le lien du temple, comme sur Maison (#862).
   Après le panneau viennent la vignette et l'identité de la cité et trois cartes : population (détail par classe replié), marché du travail et parc de logements.
   Sur ordinateur, ces trois cartes ont la même hauteur ; toutes les cartes de l'onglet Cité ont le même fond, un décret au vote se distinguant par sa bordure (#869).
   La vie politique tient en cartes : statut, archonte en charge, élection en cours (calendrier en trois étapes, l'étape en cours marquée, candidatures en cartes), puis la dernière élection dépouillée, dont les voix sont doublées de barres.
   Dans la carte de l'élection, la candidature et le bulletin sont des cartes d'action : le bulletin a un bouton par candidature, qui nomme la maison.
   L'archonte propose un décret dans une feuille par étapes, ouverte par « Nouveau décret » sous les règles du vote : le modèle (une carte par modèle ouvert, décrite), ses paramètres aux bornes annoncées, puis un récapitulatif chiffré confirmé par « Proposer au vote ».
   Continuer reste inactif tant qu'un paramètre sort des bornes ; Retour garde la saisie ; un refus de l'API se dit au récapitulatif, la feuille ouverte ; proposé, le décret ferme la feuille et le résultat prend le foyer sous le bouton.
   Chaque décret est une carte, illustrée par le pictogramme de son modèle : au vote, ses boutons Pour et Contre y sont ; dépouillé, son décompte est doublé d'une barre (pour, contre, sur les citoyens).
   Les événements en cours sont des cartes, un pictogramme par événement ; la chronique du jour est une carte de lecture, les précédentes des volets repliés ; une liste vide le dit dans un état vide.
   Une citoyenne se porte candidate ou se retire pendant le dépôt, et vote pour une candidature pendant le vote ; votée, elle lit seulement qu'elle a voté.
   Elle vote un décret pour ou contre en deux touches (Tab puis Entrée), chaque bouton nommant le décret ; l'archonte en charge propose un décret d'un modèle ouvert, chaque paramètre avec ses bornes annoncées d'après `decree_rules`, et rien ne part hors des bornes.
   Chaque paramètre est jugé par le schéma borné de `@oikos/contracts`, le même que l'API, et le message tombe sous le champ fautif ; les bornes s'affichent au format de la langue (séparateur des milliers).
   Une saisie s'écrit comme les bornes s'affichent (« 30 000 », ou « 30,000 » en anglais) ; une saisie illisible a son propre message, distinct de « Hors des bornes ».
   Sur un champ entier (montant en oboles, durée en jours), une partie décimale d'exactement trois chiffres (« 30,000 » ou « 30.000 » en français) est refusée comme ambiguë, avec son propre message : lue comme des décimales, elle rendrait mille fois plus petit un montant écrit avec des milliers à l'anglaise ou à l'allemande.
   Une autre saisie décimale sur un champ entier (« 300,5 ») dit « Nombre entier attendu », pas « Hors des bornes » ; les champs décimaux (taux, coefficient) ne changent pas.
   Une fête sans bien coché ou avec trop de biens le dit dans une région toujours présente, reliée au groupe de cases ; une proposition réussie remet le formulaire à zéro, biens compris.
   Une lecture en échec ou illisible (charges ou règles) se dit et se relit ; après un « Réessayer » réussi, le foyer va au titre « Proposer un décret ».
   Les décrets adoptés, en vigueur, rejetés ou caducs s'affichent avec leur décompte après le dépouillement.
   Un métèque voit tout, sans bouton, et l'écran dit pourquoi.
   Le trésor public montre le solde, la taxe de marché et le droit de port en vigueur, et les recettes et dépenses par nature des sept derniers jours où le trésor a bougé.
   Refonte (#697) : solde, taxe et droit de port sont des cartes de chiffres clés, dont un lecteur d'écran lit la phrase entière (« Solde : … »).
   Les recettes et les dépenses de ces jours sont des barres, recettes au-dessus de la ligne et dépenses dessous, image décrite doublée d'un tableau (jour, recettes, dépenses, net) qui s'ouvre au clavier ; le détail par nature suit, une carte par jour.
   Ces écrans ne lisent dans la vue `houses` que les maisons qu'ils nomment (archonte en charge, candidats de l'élection en cours, résultats de la dernière élection, auteurs des décrets au vote) et la ligne de la maison du joueur, d'où vient son statut (#441) : la vue rend au plus 1 000 lignes par lecture.
   Ces maisons sont lues par paquets de 100, en 10 lectures au plus (1 000 maisons), la maison du joueur et l'archonte d'abord ; au-delà, une maison s'affiche « Maison inconnue ».
   Le statut s'affiche avec sa date, « Citoyenne à … depuis le … » ou « Métèque à … depuis le … », lus ensemble dans la ligne de la maison de la vue `my_citizenships` (#420), et ce statut prime sur celui de `houses`, boutons compris.
   La date est le jour de jeu du statut, ou, sans horloge en vigueur, le jour local de son instant ; si la vue ne rend pas de ligne pour la maison, le statut s'affiche seul, relu dans `houses`.
   Un retrait de candidature est définitif : l'écran en avertit avant, et ne propose plus de se présenter après.
   Un décret de taux appliqué est dit « en vigueur » seulement s'il est le dernier appliqué de son modèle ; les autres décrets appliqués disent leur date d'application.
   Le résultat de chaque commande s'annonce près de l'action, dans une région vivante présente avant lui ; restée sans réponse, la commande repart sous la même clé au même contenu.
6. Comptes : résultat, bilan, flux, par période.
   Première version : ouvert au clavier depuis le tableau de bord (`/comptes`), l'écran montre le bilan en fiches (trésorerie, séquestre, stocks au prix moyen observé, total calculé à l'affichage ;
   les stocks sans prix observé sont comptés à part, hors du total).
   Refonte (#694) : le bilan est en cartes (`StatCard`), le total mis en avant, et le compte des stocks sans prix observé se dit sous la carte des stocks.
   Les montants s'y écrivent en drachmes et oboles (« 1 drachme 1 obole », 6 oboles pour 1 drachme) : une part nulle est tue, un montant nul s'écrit « 0 obole », le signe porte sur tout le montant.
   Une lecture en échec ou illisible est annoncée et se réessaie, jamais prise pour un bilan nul.
   Sous le bilan, les stocks valorisés : une fiche par stock sur téléphone ;
   à partir de la largeur d'ordinateur, un tableau (bien, quantité, prix moyen observé et sa date, valeur) trié par défaut de la plus forte valeur à la plus faible, dont chaque en-tête est un bouton qui change le tri au clavier (`aria-sort` et flèche sur la colonne triée ;
   chaque changement de tri est annoncé aux lecteurs d'écran). Un stock sans prix observé est dit tel, non valorisé, et reste en fin de liste quel que soit le tri.
   Refonte (#694) : ces fiches et ce tableau sont ceux du composant `DataTable`.
   Enfin le compte de résultat (4.1), par journée de jeu ou par saison au choix, borné aux 7, 30 ou 90 dernières périodes : mêmes fiches et même tableau triable, périodes les plus récentes d'abord.
   Refonte (#694) : ses trois soldes (résultat d'exploitation, hors exploitation, variation de la monnaie) sont en gras.
   Refonte (#865) : à 1 440 px, la carte du tableau déborde sur les marges de l'écran et toutes ses colonnes tiennent ; un montant passe à la ligne entre drachmes et oboles, jamais au milieu d'une unité.
   Une journée de jeu porte la date civile du jour où sa clôture l'ouvre, une saison celles de son premier et de son dernier jour ;
   sans horloge lisible, la période est dite inconnue et ses montants restent affichés.
   Un compte dont les totaux ne tombent pas juste n'est pas affiché : la lecture est annoncée en échec.
   Sous le compte de résultat, les flux de trésorerie (#272, `my_cash_flows`, compte `treasury`) : pour chacun des 7 derniers jours de jeu où la trésorerie a bougé, son net et le détail par nature, chacune libellée.
   Refonte (#694) : un graphique en barres les montre, entrées au-dessus de l'axe (orange) et sorties en dessous (gris), du plus ancien au plus récent ; c'est une image décrite, doublée d'un `DataTable` des mêmes jours (entrées, sorties, net, détail par nature), le plus récent d'abord.
   Les offrandes et les consultations de la Pythie y sont sous « Offrandes et consultations de la Pythie » (nature `offerings`) ; une nature que le client ne connaît pas encore est dite par son identifiant.
   Décision (le ticket ne dit pas où libeller `offerings`) : ce détail est la seule place de la nature, le compte de résultat la gardant dans « Offrandes et autres mouvements » (4.1).
7. Temple : Charis, grâces, offrandes, oracle.
   Première version (#272) : l'écran du temple (`/cite/temple`) s'ouvre au clavier depuis l'onglet Cité, auquel il appartient.
   Il montre la Charis de la maison envers chaque dieu de la configuration (`temple_rules`, `my_favor` ; nulle sans ligne), et son déclin du jour : ce que la prochaine clôture lui retirera (`charisDecay`, 7.1), ou rien.
   Le taux de déclin, commun aux dieux qui déclinent, n'est dit qu'une fois, sous le titre, et un dieu ne dit son déclin du jour que s'il lui retire quelque chose ; des taux différents restent dits dieu par dieu, « rien » compris (#869).
   La description d'une grâce est plus petite que son titre (#869).
   Il montre la Charis de la cité de la maison envers son dieu protecteur (`city_charis`), ou dit que la cité n'en a pas ; une maison métèque lit qu'elle n'y compte pas.
   Une offrande choisit un dieu parmi ceux qui acceptent un don, puis des oboles (s'il prend la monnaie, saisie en oboles) et des biens qu'il accepte, pris dans le stock libre de la maison dans sa cité, hors réservations.
   La Charis qu'elle rapportera est annoncée avant l'envoi (`offeringCharis`, au taux de `temple_rules`) et envoyée telle quelle ; un autre taux en vigueur est refusé, rien n'est offert.
   Une saisie illisible, au-delà du stock libre ou au-delà de la borne des oboles du contrat de la commande est dite et n'envoie rien.
   La même offrande restée sans réponse repart sous la même clé, une autre saisie sous une clé neuve.
   La clé est rendue dès qu'une relecture montre une autre Charis de la maison envers ce dieu que celle lue à la demande : l'offrande a abouti, ou un déclin, une grâce l'a changée ; la même saisie est alors une demande neuve, jamais le rejeu d'une offrande déjà faite.
   Chaque grâce de la configuration dit son effet, son ampleur, la Charis requise et dépensée et sa recharge, puis son état pour la maison (`my_graces`, à l'heure du serveur relue chaque minute) : en attente de l'action qui la consommera, en recharge jusqu'à une date, Charis insuffisante (de combien), ou à invoquer.
   Le bouton d'une grâce à invoquer nomme la Charis dépensée et ouvre une feuille (ADR 0011) : son effet, la Charis dépensée, celle qui restera envers le dieu et la recharge, foyer sur la confirmation.
   La Charis dépensée part telle quelle ; l'invocation se fait ainsi en trois touches au plus, Tab jusqu'au bouton, Entrée, Entrée.
   Décision (#698, la feuille demandée par la refonte contredisait les deux touches de #272) : la confirmation en feuille prend une touche de plus, dans la limite de trois touches d'une action courante.
   Une offrande s'ouvre en feuille depuis la carte du dieu, sur ce dieu : les dons, puis un récapitulatif au coût vu (monnaie en drachmes et oboles, biens, Charis gagnée et Charis ensuite) ; faite, la feuille se ferme et le foyer passe sur le résultat.
   Restée sans réponse, l'invocation repart sous la même clé et la même Charis dépensée ; une autre Charis dépensée en vigueur est une demande neuve, sous une clé neuve ; la clé est rendue dès que la grâce se lit en attente ou en recharge.
   Décision (le ticket ne dit rien d'une grâce retirée) : une grâce que la configuration ne porte plus reste affichée, sans bouton, tant qu'une invocation de la maison l'attend ou la recharge (ce qui est payé est servi, 7.1).
   La Pythie dit le prix d'une consultation (`temple_rules`, colonne `oracle`) et la Charis qu'elle rapporte à son dieu ; la consultation part au prix vu, et un autre prix en vigueur est refusé, rien n'est payé.
   Une consultation sans oracle est dite payée : la Pythie se tait, aucun événement ne s'annonce.
   Restée sans réponse, la consultation repart sous la même clé et au même prix ; un autre prix en vigueur est une demande neuve, sous une clé neuve.
   La clé est rendue, comme celle d'une offrande, dès qu'une relecture montre une autre Charis de la maison envers le dieu de la Pythie que celle lue à la demande : une consultation suivante n'est jamais le rejeu d'une consultation déjà faite.
   Les oracles consultés (`my_oracles`, les 20 plus récemment consultés) s'affichent dans la langue de l'interface, chacun avec sa date de consultation ; la date de leur événement est dite imprécise, à venir après la consultation.
   Le texte d'un oracle, peut-être réécrit par l'IA (et alors dit tel), s'affiche en texte brut : aucun balisage n'y est interprété (#270).
   Hybris (#736) : une carte « Hybris et présages » ferme l'écran du temple, sous le titre « Hybris et présages ».
   Elle dit le palier de la maison en mots (`my_hubris_tier`, 7.2), de Sereine à Maudite, jamais la valeur de la jauge ; sans ligne, le palier est le plus bas, et un palier au-delà du dernier mot se lit au dernier mot.
   Elle dit en une phrase ce qui fait monter l'Hybris et ce qui la fait baisser, sans seuil ni poids chiffré.
   Un présage en attente (`my_omens`, sans issue ; au plus un par maison) s'y lit dans la langue de l'interface, en texte brut, jamais interprété comme du balisage.
   Il dit son échéance par la date civile de son jour de jeu (`gameDayDate`) et le moyen de l'éviter : faire redescendre l'Hybris avant l'échéance.
   Les 10 sanctions réglées les plus récentes suivent, chacune avec son échéance, son texte et son effet : évitée (rien n'est arrivé), incendie d'entrepôt (quantité et bien brûlés), procès (amende), artisan déserté (atelier arrêté jusqu'à sa reprise, ou repris), navire perdu (cargaison perdue).
   Un effet dont la ligne manque d'un détail (bien d'un incendie, reprise d'un atelier) se dit sans lui.
   Le modèle d'une sanction ne se lit qu'une fois réglée ; l'ampleur et la baisse de la jauge ne se lisent jamais.
   Une lecture qui échoue est dite, avec son bouton pour réessayer.
8. Messages (#274) : le canal de la cité et les conversations privées de la maison, chacun avec ses messages non lus, puis les derniers messages du canal ouvert, nommés et datés ; un message masqué est dit tel.
   Décision (le ticket ne dit pas où se tient la lecture) : les non lus se comptent sur l'appareil, par une marque de lecture de chaque canal en stockage local, l'instant du dernier message lu.
   Un autre appareil, ou un stockage effacé, compte de nouveau comme non lus tous les messages encore conservés ; au-delà des 100 messages les plus récents des autres maisons, un compte est dit « 100 messages non lus ou plus ».
   Le canal ouvert est lu jusqu'à son dernier message tant que l'onglet est visible.
   Sur ordinateur, les canaux et le fil du canal ouvert sont deux panneaux côte à côte (#698).
   Sur téléphone, la liste des canaux vient d'abord, puis le fil du canal choisi, avec un retour à la liste qui dit le total des non lus.
   Décision (#698) : sur téléphone, aucun canal n'est marqué lu tant que la liste est montrée ; le foyer passe au titre du fil à son ouverture, et revient au canal quitté au retour.
   Chaque canal a sa saisie, envoyée par son bouton, par Ctrl+Entrée ou par Cmd+Entrée.
   Sur téléphone, la saisie reste collée en bas de l'écran, au-dessus de la barre d'onglets, même quand le fil est court ; un message est daté au format des autres écrans (date et heure courtes, #869).
   Son brouillon survit au changement de canal, d'onglet et au rechargement (stockage de session), à un refus et à une réponse perdue ; il n'est effacé que si le texte envoyé est encore celui de la saisie.
   Sans stockage de session, il est gardé en mémoire : il survit au changement de canal et d'onglet, pas au rechargement.
   La même saisie restée sans réponse repart sous la même clé ; un autre texte est une autre demande, sous une clé neuve.
   Une conversation s'ouvre par le nom d'une maison du monde, sans tenir compte de la casse.
   Un message reçu est annoncé poliment aux lecteurs d'écran, sans déplacer le foyer : son auteur et son texte dans le canal ouvert, le canal où il est arrivé sinon.
   Une annonce qui nomme une maison pas encore lue attend son nom, au plus `chatPollSeconds` secondes, puis la dit « Maison inconnue ».
   Les messages arrivent par Realtime (ADR 0008) ; quand Realtime ne répond pas, l'écran relit toutes les `chatPollSeconds` secondes (15, réglage du client dans `packages/config`) et le dit.
   L'écran relit aussi dès que ses abonnements sont établis, et toutes les `chatSafetyRereadSeconds` secondes (120) en direct, sans le dire.
   Hors de l'onglet Messages, la navigation porte le nombre de non lus (#760) : les messages des canaux, plus les notifications que le compte n'a pas lues et que cet appareil n'a pas encore montrées.
   Le nombre est dit « n non lus » (« n non lus ou plus » quand une lecture est pleine : `UNREAD_SCAN` messages, `notificationsListed` notifications, 50 au départ, dans `packages/config`).
   Une lecture en échec ne retire rien à l'autre : sans les notifications, le nombre est celui des messages, et inversement.
   Les notifications sont lues par `public.my_notifications` avec les mêmes relectures que les messages : à chaque changement d'écran, au retour sur l'onglet du navigateur et toutes les `chatSafetyRereadSeconds` secondes.
   La liste des canaux de l'onglet Messages commence par « Notifications » (#760), avec le nombre de non lus ; elle ouvre une feuille (ADR 0011) qui liste les `notificationsListed` dernières notifications, lues ou non : titre du type, phrase composée par le client, date, « Nouvelle » pour celles que cet appareil n'avait pas encore montrées, et « Voir l'écran » vers l'écran du type.
   Montrée, la liste est vue sur cet appareil (marque par maison dans le stockage local, ou en mémoire sans stockage) et la navigation se met à jour aussitôt ; le compte n'a pas de commande pour marquer une notification lue, le serveur garde `read_at`.
   Une liste vide, en échec ou en cours de lecture le dit, comme les autres écrans.
   Sous chaque message visible d'une autre maison, « Signaler » (#275) ouvre au clavier le choix d'un motif, foyer sur ce choix, puis l'envoi ; un message déjà signalé par la maison est dit tel, et ni ses propres messages ni un message masqué ne se signalent.
   Un motif ajouté par Olympe sans traduction s'affiche sous son identifiant.
   Le choix du motif se fait dans une feuille, comme l'ouverture d'une conversation, lancée par « Nouvelle conversation » en tête de l'onglet (#698).
   Sur tous les écrans de la maison (#275), les sanctions du compte pas encore finies sont annoncées en tête, à l'heure du serveur : effet, motif, début si elles sont à venir, fin, et l'appel, déjà fait ou à faire par « Faire appel ».
   L'annonce se relit quand l'API refuse une commande pour une sanction, et à la fin de la plus proche.
   Elles forment un bandeau en tête de l'écran (#698) ; « Faire appel » ouvre une feuille, titrée par la sanction, foyer sur le texte de l'appel.
   Un compte qui n'a pas encore fondé de maison ne la voit pas.

9. Finances (#732) : dettes en cours et Trésor du temple (5.4), pastille Finances de l'onglet Maison (`/finances`).
   Les dettes sont celles de la maison seule (`my_loans`) : une fiche de dette par prêt non soldé, avec le prêteur, le reste dû, l'échéance et les intérêts restants sur ceux fixés à l'emprunt, au taux de l'emprunt.
   Un prêt est « en cours », « échu » (l'échéance est passée, la clôture le prélèvera) ou « en défaut » ; l'historique des prêts remboursés n'est pas montré.
   Un prêt soldé sans paiement, saisi ou éteint par la perte de sa cargaison, se lit à part (« Prêts soldés sans paiement »), avec son reste dû remis (`written_off`) et son échéance, sans bouton ni alerte (#1100).
   La marque de déshonneur (`house_honor`) s'annonce en tête, avec son dernier jour quand elle a une fin, ou tant que le prêt en défaut n'est pas soldé.
   Chaque dette a son bouton « Rembourser », qui ouvre une feuille de deux étapes : le montant, en oboles avec boutons ± et raccourcis, borné par le reste dû et la trésorerie lue (`my_balance_sheet`) ;
   puis le récapitulatif, intérêts d'abord (`splitLoanRepayment`), reste dû et trésorerie après, dont la confirmation envoie le montant vu.
   Décision (#732) : si la trésorerie est illisible, le montant n'est borné que par le reste dû et l'API tranche (`INSUFFICIENT_FUNDS`).
   La carte Trésor du temple montre le taux directeur, la Timè de la maison et le plafond du palier qu'elle atteint (`temple_treasury_rules`, `templeLoanCap`).
   « Emprunter » ouvre une feuille de trois étapes : le montant jusqu'au plafond, la durée parmi celles de la configuration avec les intérêts calculés (`templeLoanInterest`), puis le récapitulatif dont la confirmation envoie le principal, la durée et le taux vus.
   Un taux changé est refusé par l'API (`RATE_CHANGED`) : rien n'est emprunté, la feuille reste ouverte et l'écran relit.
   Quand l'emprunt est impossible (temple fermé, marque de déshonneur, prêt du temple déjà en cours, Timè sous le premier palier), la carte le dit à la place du bouton.
   Plafond, taux et durées viennent de la configuration, jamais du client ; des règles illisibles se relisent dans la carte sans masquer les dettes.
   Le tableau de bord alerte d'un prêt dont l'échéance tombe dans les trois jours de jeu (ou est passée sans prélèvement) et d'un prêt en défaut, avec le lien vers l'écran Finances.
   Décision (#732) : les trois jours sont un seuil d'affichage (`DUE_SOON_DAYS`), pas une règle de jeu ; un jour de jeu y vaut vingt-quatre heures.

10. Banques (#733) : pastille Banques de l'onglet Agora (`/agora/banques`), à côté de Marchés.
   Les banques du monde (`banks`) sont rangées par cité, chacune avec son taux de dépôt et son taux de prêt affichés ; la banque de la maison est marquée et ne reçoit pas de dépôt.
   Une banque où la maison garde un dépôt non vide montre aussi sa couverture (`my_deposits.coverage_bps`, #1402), en pour cent, bornée à 100 %.
   « Déposer » et « Retirer » ouvrent une feuille de deux étapes : le montant (boutons ± et raccourcis, borné par la trésorerie lue ou par le solde du dépôt `my_deposits`), puis le récapitulatif dont la confirmation envoie le taux de dépôt vu.
   Un taux changé (`RATE_CHANGED`) ou un coffre qui ne couvre pas le retrait (`VAULT_SHORT`) est dit dans la feuille, qui reste ouverte, et l'écran relit.
   Les offres de prêt reçues (`my_loan_offers`) montrent la banque, le principal, le taux, la durée, l'intérêt fixé et la garantie ; « Accepter » ouvre un récapitulatif dont la confirmation envoie les conditions vues (`TERMS_CHANGED` sinon).
   Une offre de prêt maritime n'a pas de bouton : elle s'accepte au départ du navire (`ACCEPTED_AT_DEPARTURE`).
   Sans banque, la maison la fonde en trois étapes (nom, capital entre le capital minimal et ce que la trésorerie laisse après le droit, récapitulatif), sur les règles de `bank_rules` ; sans règles, la fondation est dite fermée.
   Avec une banque, la carte montre le coffre, la réserve exigée, les dépôts dus, les prêts en cours et les taux affichés (`my_bank`), puis les offres ouvertes (`my_bank_loan_offers`), que « Retirer l'offre » retire.
   « Offrir un prêt » ouvre une feuille de quatre étapes : l'emprunteur nommé, le principal (borné par `bankLendable`), le taux dans les bornes du monde et la durée avec l'intérêt calculé (`loanInterest`), la garantie, puis le récapitulatif.
   Décision (#733) : la garantie offerte par cet écran est un stock de l'emprunteur (cité, bien, quantité) que le banquier saisit sans le lire, puisque l'offre n'apprend rien au banquier du stock ni des logements de l'emprunteur (5.4) ; l'acceptation la vérifie.
   Depuis #1147, la feuille choisit d'abord la nature de la garantie : un stock, un logement (#1173) ou le voyage d'un navire (prêt maritime).
   Pour un voyage, le banquier finance un départ depuis son port : il choisit un navire de l'emprunteur prêt à en partir (`bank_borrower_ships` : à quai dans la cité de la banque, armé, de commerce, engagé dans aucun conflit en cours), dit par sa classe et son port et numéroté par classe, puis une cité qu'une route de la configuration en vigueur relie à ce port, avec la durée du trajet pour sa classe et le risque de perte par temps calme.
   La liste est relue chaque minute : un navire choisi qui en sort efface le choix, la feuille le dit et ne continue pas tant qu'un autre n'est pas choisi.
   Un autre emprunteur nommé ensuite n'hérite pas du navire choisi ; sans navire prêt à partir de ce port, la feuille le dit et ne continue pas.
   Pour un logement (#1173), le banquier choisit une cité, puis l'un des logements qu'y détient une maison, dans le parc public (`city_properties`), dit par sa taille et son numéro ; ni les logements que la cité vend encore ni ceux de sa propre maison ne sont proposés.
   La feuille dit que le parc ne nomme aucun propriétaire, que l'emprunteur désigne son logement au banquier, et que l'acceptation vérifie qu'il est à lui et libre (5.4).
   Une autre cité efface le choix ; sans logement détenu dans la cité, la feuille le dit et ne continue pas.
   Les offres ouvertes de la banque nomment de même leur logement par le parc public ; l'emprunteur lit, d'une offre qui nomme un logement qui n'est pas à lui, qu'elle ne peut être acceptée.
   La feuille de départ d'un navire (fiche du navire) propose, au récapitulatif, les offres de prêt maritime ouvertes pour ce navire et cette route ; « Partir sans prêt » est le choix de départ, et un prêt choisi envoie l'offre et les conditions vues (`bottomryLoan`).
   Un prêt choisi montre son principal, sa prime et son échéance, la clôture `termDays` jours de jeu après le départ ; le départ fait en dit la date, d'après la réponse de l'API (#1147).

11. Marchands (#747) : pastille Marchands de l'onglet Agora (`/agora/marchands`), entre Marchés et Banques.
   Les escales en cours du monde (`merchant_offers`) sont rangées par cité, chacune avec son marchand, la fin de son séjour et ses offres : le bien, le sens (il achète ou il vend), le prix affiché par unité et ce qui reste de l'offre.
   Une offre épuisée est dite et n'a plus de bouton.
   « Vendre » (le marchand achète) et « Acheter » (il vend) ouvrent une feuille de deux étapes : la quantité, bornée par le reste de l'offre et par le stock libre de la maison dans la cité de l'escale (`my_inventories`) ou par ce que sa trésorerie paie au prix affiché ; puis le récapitulatif chiffré, dont la confirmation envoie le prix affiché vu (`PRICE_CHANGED` sinon, dit dans la feuille).
   « Négocier » ouvre une feuille de deux étapes : la quantité et le prix proposé par unité, puis le récapitulatif.
   Décision (#747) : le prix est par unité (8.1), et l'écran montre le total, prix × quantité, avant l'envoi, au récapitulatif et sur le bouton de confirmation.
   Le marchand répond par un texte écrit à la main (`merchants.counter.reply`, `fr` et `en`) selon l'issue : acceptée, refusée avec son prix suivant, ou refusée au dernier tour du jour.
   La réponse du marchand à un formulaire est ce texte, que l'IA soit ouverte ou non : l'API ne la consulte jamais, et le repli de la 8.1 est donc le texte même.
   Après un refus, la feuille dit les tours qui restent aujourd'hui sur l'offre (`roundsLeft` de la réponse) et propose une nouvelle proposition, qui repart du prix suivant du marchand.
   Acceptée, la contre-offre conclut le marché : la feuille se ferme et l'écran annonce le texte du marchand et le marché conclu.
   Au-dessus du formulaire, « Écrire au marchand » ouvre le dialogue (`merchant.submitDialogue`, `my_merchant_dialogues`) : un champ de 500 caractères, et la phrase qui dit que l'IA prête sa voix au marchand sans décider d'aucun prix.
   La réplique de l'IA est dite texte d'ambiance : elle ne conclut rien, et elle ne fixe aucun prix.
   La proposition lue dans le message est montrée avec son total ; « Reprendre dans le formulaire » en remplit la quantité et le prix, et rien n'est envoyé tant que le joueur ne confirme pas.
   Un message sans proposition lisible est expliqué par son refus (`NO_OFFER`, `AMBIGUOUS`, `INVALID_PROPOSAL`).
   IA coupée, plafond du mois ou quota du jour atteint (`AI_UNAVAILABLE`) : l'écran le dit, retire le champ du dialogue, et le formulaire de contre-offre reste entier.
   Depuis #1233, la feuille lit à son ouverture si le dialogue est ouvert (`merchant_negotiation_rules`) : coupé, elle ne propose pas le champ, et le formulaire reste entier.
   Le refus de l'API (`AI_UNAVAILABLE`) reste dit comme plus haut, pour le plafond du mois ou le quota du jour, que la lecture ne connaît pas.
   Elle dit aussi dès l'ouverture les tours qui restent aujourd'hui sur l'offre : `roundsPerDay` moins les tours que sa maison y a joués ce jour (`my_merchant_rounds`), jamais moins de zéro.
   Après une réponse, le compte est celui de la réponse (`roundsLeft`), plus frais que la lecture.
   Plus aucun tour : la feuille le dit, sans formulaire ni dialogue ; sans négociation dans la configuration en vigueur, elle dit que le marchand ne marchande pas.
   Décision (#1233) : une lecture en échec ne retire rien et n'annonce aucun compte, et le champ de dialogue ne paraît pas avant la lecture ; l'API juge seule.

## Direction artistique

Décidée le 19 novembre 2026 (ADR 0011), elle remplace la direction inspirée de la céramique grecque.
L'interface est épurée : fond neutre, graphite en thème sombre et gris très clair en thème clair, un seul accent orange pour l'action principale, l'état actif et les données mises en avant.
Aucun ornement : ni frise, ni texture, ni police de titrage ; Inter seule, avec des chiffres tabulaires pour tout montant ou quantité.
Les chiffres clés sont en cartes, les sous-sections d'un onglet en onglets à pastilles, les listes en tableaux denses et triables sur ordinateur et en fiches sur téléphone.
Un tableau plus large que son cadre défile à l'horizontale et le dit par un fondu sur le bord où il reste des colonnes (#865) ; défilant, il prend le foyer au clavier (flèches) sous le nom du tableau.
Les en-têtes de tableau sont en casse normale et tiennent sur deux lignes au plus : un libellé trop long est raccourci, son détail va dans le texte d'introduction.
Une colonne de boutons n'a pas de ligne « Action » dans les fiches : ses boutons ferment la fiche, sous un trait.
Sur téléphone, un plan inversé (jetons `inverse`, sombre dans les deux thèmes) met en tête la trésorerie du tableau de bord, sur toute la rangée ; les autres chiffres clés y passent en petites cartes, sans icône ni ligne secondaire.
Le détail de la trésorerie (séquestre, ordres ouverts à l'agora) se lit sous les cartes, hors de la carte de la trésorerie (#863).
En sombre, ce plan est plus clair que les surfaces, pour se distinguer des autres cartes (#869).
Une carte de chiffre montre sa valeur en grand sur une seule ligne, dans le format unique des montants, sans abréviation : la taille du chiffre suit la largeur de la carte.
Elle a au plus une ligne secondaire (variation, précision, petite courbe).
Les cartes de chiffres du jeu et d'Olympe se rangent dans une même grille (`StatGrid`) : deux par rangée sous 1 280 px de large.
À partir de 1 280 px, des cartes qui tiennent en cinq colonnes (une carte large en compte deux) forment une seule rangée, où toutes les valeurs prennent la taille de la plus serrée ; au-delà, quatre par rangée.
Les cartes d'une rangée ont la même hauteur, et leurs libellés, valeurs et lignes secondaires s'alignent : un libellé sur deux lignes ne décale pas la valeur.
Le chiffre principal d'un écran (la trésorerie sur Maison, Sites et Comptes) est en carte large, sur deux colonnes ; une valeur trop longue pour une colonne fait aussi de sa carte une carte large : dans une rangée, aucune valeur n'est plus petite que celle d'une carte voisine.
Sous 1 280 px, une carte restée seule sur sa rangée la prend entière.
Un ratio s'écrit en toutes lettres, « 1 sur 4 » (« 1 of 4 »).
Plusieurs gestes sur un même objet gardent une action principale ; les autres vont dans un menu d'actions (`Menu`), chacun avec son icône, parcouru aux flèches, refermé par Échap qui rend le foyer à son bouton (#868).
Une action qui demande plus d'un choix s'ouvre dans une feuille (montée du bas sur téléphone, panneau latéral ou boîte de dialogue sur ordinateur) ; une action à plusieurs champs se fait par étapes, avec validation à la saisie et un récapitulatif chiffré avant la confirmation.
Aucun formulaire ne reste ouvert en permanence dans un écran.
Chaque onglet, chaque action et chaque état porte une icône au trait (lucide) ; une icône est décorative, un texte porte toujours l'information.
Les titres de section d'un écran ont un même style (`SectionTitle`) et portent tous une icône, ou aucun (#869).
Olympe a les mêmes titres de section, tous avec une icône, et son contenu tient dans la même colonne que celui du jeu (#870).
Un titre d'Olympe est dans sa carte, jamais seul sur le fond de la page ; le tableau des valeurs d'un graphique se replie sous lui (« Valeurs, jour par jour »).
La barre d'une part (« Part de chaque puits ») se mesure à la plus grande part : des parts proches restent distinguables, et la part exacte est écrite à côté.
Une carte de chiffre qui compte des échecs ou des refus (Vigie) porte son état par une icône et la teinte de son bord, jamais par la couleur seule : danger pour une panne, alerte pour un refus, succès à zéro.
Un tick de la Vigie nomme son monde par son nom, l'identifiant abrégé ne servant que si l'API ne le donne pas.
Une version sans auteur n'est pas « par — » : sa date seule est dite.
Chaque bouton d'action d'Olympe porte une icône au trait, ce que vérifie `apps/admin/src/action-icons.test.ts`.
L'explication d'un écran ou d'une section tient en une ligne, « Comment ça marche ? », qui l'ouvre au clavier comme à la souris (#869).
Les illustrations (accueil, écrans vides, biens, dieux, cités) sont des SVG dessinés dans le dépôt, sans image sous licence ni image matricielle, colorés par les jetons pour suivre le thème.
Elles ne se composent que de tracés (`packages/ui/src/illustrations`), décoratives sauf quand l'appelant leur donne un nom, avec un dessin neutre pour un bien, un dieu ou une cité inconnus ; la page `illustrations.html` les montre dans les deux thèmes.
Un bien sans dessin propre prend celui de son niveau, corbeille, ballot ficelé ou coffre, quand l'appelant donne ce niveau (#708).
Les écrans du jeu rendent un bien par `GoodPicture`, qui donne à `GoodIcon` le niveau publié par la vue `good_tiers` (#873).
La connexion d'Olympe a sa scène (`OlympusScene`) : le temple au sommet de l'Olympe, devant le soleil, au-dessus des nuages (#868).
L'icône de l'application est le soleil levant de la scène d'accueil, orange sur graphite ; ses PNG se régénèrent par `apps/web/scripts/render-icons.mjs`.
La carte est un dessin vectoriel fait main de l'archipel, déplaçable et zoomable.
De courtes animations répondent au survol, à l'appui et à l'apparition d'une feuille ; elles sont coupées sous `prefers-reduced-motion`.
Un chargement se montre par des formes qui annoncent le contenu, et une liste vide dit pourquoi, avec une illustration et l'action qui la remplit.
Une liste vide du jeu et d'Olympe prend le composant `EmptyState` (#866) : le dessin de sa famille, la raison, et l'action qui la remplit quand elle existe.
Les familles sont les sites, l'entrepôt, les biens immobiliers, l'agora, la flotte, la cité, les messages, la modération et les registres de comptes.
Dans une section déjà titrée, l'état vide se réduit à une rangée, un petit dessin à côté de la raison, sans titre de plus.
Une liste ou une section vide prend toujours `EmptyState`, en variante compacte si la section a déjà un titre.
Une valeur absente dans une carte ou un formulaire se dit en une phrase, sans dessin (marché du travail pas encore fixé, siège sans poste d'intendant, intendant sans règle, départ sans bien libre).
Une lecture en échec et une adresse inconnue prennent la même présentation : une icône ou une illustration, le message, et l'action qui en sort (« Réessayer », « Revenir à la maison »).
Chaque écran s'ouvre sur un en-tête de page commun (`PageHeader`) : titre de 26 px, heure de jeu et prochaine clôture quotidienne en sous-titre atténué, recherche si l'écran en a une, action principale à droite.
Le titre est à la même hauteur sur chaque écran, quelle que soit la hauteur de l'action ; quand la place manque (téléphone), l'action passe sous le titre, dans l'en-tête, sans le couper.
Actions principales : « Acquérir un site » (Sites), le choix du bien (Agora), « Nouvelle conversation » (Messages), et sur la Carte « Faire partir un navire » dès qu'un navire armé est à quai (sa fiche s'il est seul, la flotte sinon).
L'heure de clôture et le fuseau du monde sont des règles publiques, lues par les joueurs connectés (vue `clock_rules`, pgTAP 690) ; sans horloge en vigueur, sous un fuseau que la base ou le navigateur ne connaît pas, ou si la lecture échoue, l'en-tête ne donne que l'heure.
Les jetons et les composants de `@oikos/ui` font foi ; la page `catalogue.html` les montre dans les deux thèmes.
Les maquettes de référence sont dans l'artefact « OIKOS — nouvelle interface ».

## Exigences

- Premier affichage en moins de 2,5 s sur réseau mobile 4G ; application installable, consultation hors ligne des dernières données.
- Hors ligne (#1479) : chaque lecture réussie d'une vue est gardée sur l'appareil (`localStorage`, sous la clé de la lecture), dans les limites `offlineReadMaxRows` et `offlineReadMaxEntries` du réglage client.
  Appareil hors ligne (`navigator.onLine`), une lecture qui échoue rend la dernière lecture réussie ; en ligne, un échec reste un échec, jamais caché par d'anciennes lignes.
  Sont gardées de même (`keptRead`) les lectures d'ouverture de l'application (maison et cités, sous l'identifiant du compte) et les règles en vigueur (`useRulesRow`) : rouverte hors ligne, l'application montre la coquille et les écrans sur les dernières données lues.
  Limite : rouverte hors ligne après l'expiration du jeton de session (une heure par défaut de Supabase Auth), qui ne se renouvelle pas sans réseau, l'application montre l'écran de connexion (#1603).
  Ne sont pas gardés, et disent leur échec sans le cacher : l'export des comptes, la recherche d'une maison par son nom (offre de prêt, nouvelle conversation), la langue du compte (`my_locale` : l'appareil garde la sienne) et le fil en direct des messages (Realtime), dont les lignes déjà lues restent gardées.
  Les lectures gardées sont celles du compte connecté : elles sont effacées à la déconnexion et quand un autre compte se connecte.
  Elles sont en clair dans `localStorage` (soldes, messages privés) jusqu'à la déconnexion, y compris sur un appareil partagé où le joueur ne se déconnecte pas.
  Un bandeau (`OfflineNotice`) dit, tant que l'appareil est hors ligne, que l'écran montre les dernières données lues et que les actions sont coupées ; il paraît aussi avant la coquille (connexion, ouverture en échec).
  C'est une région vivante montée une seule fois, hors du bloc de chaque écran, et présente avant son contenu.
  Une commande n'est pas envoyée hors ligne : `sendCommand` rend l'erreur `OFFLINE`, traduite (`errors.OFFLINE`).
  `OFFLINE` ne dit rien de l'issue d'un essai précédent resté sans réponse : comme `INTERNAL`, il garde la clé d'idempotence en attente (`outcomeKnown` de `pending-keys.ts`, fondé sur `keepsKey`, seul prédicat des écrans), et la même saisie repart sous la même clé au retour de la connexion.
  Un essai `OFFLINE` sans essai précédent en attente ne garde rien : ni clé, ni prix, ni avertissement de demande restée sans réponse.
- Budgets de performance (#1479) : `PERFORMANCE_BUDGET` de `@oikos/config/client` fixe, par adresse du routeur, le poids maximal en gzip des morceaux JS et CSS chargés au premier affichage (document, script d'entrée, imports statiques, feuilles de style, écran à la demande de la route), et le premier affichage maximal de 2,5 s.
  Le premier affichage est calculé sans navigateur, pour qu'il soit le même à chaque exécution de `ci` : allers-retours (connexion, document, script d'entrée, un de plus pour un écran à la demande) fois le délai du profil, plus les octets au débit du profil.
  Le profil 4G est celui de WebPageTest (9 Mbit/s, 170 ms aller-retour) ; le temps de calcul du navigateur et les mesures sur appareil réel n'en font pas partie.
  `apps/web/scripts/check-budgets.mjs`, lancé par `ci` après la construction, lit `dist/.vite/manifest.json` et échoue au premier dépassement.
  Un écran lourd qui ferait dépasser le budget se charge à la demande (`lazyRouteComponent`) ; tant que le budget tient, les écrans sont dans le script d'entrée.
- Une nouvelle version du client est proposée par un bandeau (« Mettre à jour » ou « Plus tard ») et ne s'installe qu'à la demande du joueur : rien ne recharge la page pendant une saisie. Un onglet resté ouvert vérifie lui-même qu'une version est parue, à intervalle régulier (`updateCheckMinutes`, réglage du client dans `packages/config`, une heure au départ), tant qu'il est visible et en ligne.
- Notifications push web paramétrables par type (ordre exécuté, navire arrivé, vote ouvert).
  Décision (#758) : push web standard (VAPID), six types pour la phase 3, les trois ci-dessus plus liturgie désignée, échéance d'un prêt et présage (`NOTIFICATION_TYPES` de `@oikos/contracts`).
  Aucune notification ne part vers un compte sans appareil abonné : l'abonnement, que le joueur demande depuis un appareil, est le consentement explicite.
  Chaque type s'active ou se coupe ensuite pour le compte, tous ses appareils compris ; un type jamais réglé est actif.
  Règle (#1295) : un type ajouté après l'abonnement d'un appareil part coupé pour les comptes qui ont déjà un appareil abonné, car leur consentement ne le couvrait pas.
  La migration qui ajoute le type pose pour chacun de ces comptes une préférence coupée, et la feuille Réglages le leur propose (#760) ; un compte qui abonne son premier appareil après elle le reçoit actif, comme les autres types.
  Le client abonne l'appareil par `notifications.subscribe`, avec le point d'envoi et les clés que donne le navigateur et un nom court de l'appareil (navigateur et système, rien de plus), le désabonne par `notifications.unsubscribe` et règle les types par `notifications.setPreferences`, qui refuse un type inconnu.
  Un appareil n'appartient qu'au dernier compte qui l'abonne, et un compte garde au plus `maxSubscriptionsPerAccount` appareils (`@oikos/config/push`, 10 au départ), le plus ancien retiré au-delà.
  Seuls les services push des navigateurs (Chrome, Firefox, Safari, Edge) sont admis comme point d'envoi : le moteur, qui les joindra, ne joint jamais un serveur choisi par un joueur.
  Décision (#1295) : l'API verrouille et garde le point d'envoi sous sa forme canonique (`canonicalPushEndpoint` de `@oikos/contracts`), celle que sérialise le navigateur (`new URL(endpoint).href`), sans fragment.
  Le reste de l'adresse est opaque : ses échappements restent tels quels, car le navigateur ne les change pas (WNS, `*.notify.windows.com`, les écrit en minuscules, `%2b`).
  Deux écritures d'un même appareil (`https://FCM.googleapis.com/x` et `https://fcm.googleapis.com/x`) n'ont donc qu'un détenteur, et un point d'envoi sans forme canonique dans le schéma est refusé comme un service inconnu.
  L'abonnement et le désabonnement cherchent la forme reçue et la forme canonique : une ligne gardée avant #1295 sous une autre écriture est retrouvée, reprise à un autre compte (`replaced`) ou remplacée par la forme canonique.
  Une ligne gardée sous une troisième écriture, ni reçue ni canonique, n'est pas retrouvée : seul un client qui n'est pas un navigateur l'a écrite.
  Le nom de l'appareil n'admet ni caractère de contrôle (C0, C1) ni séparateur de ligne ou de paragraphe (U+2028, U+2029), au contrat comme en base, quelle que soit la locale du serveur.
  Une commande dont le journal tait l'entrée (`redactInput`, données personnelles) ne laisse d'une erreur de base, dans les journaux de l'API, que sa classe, son code, ses noms de schéma, de table, de colonne et de contrainte, sa routine, son indication et sa position : ni message, ni détail, ni ligne refusée.
  Le client lit la clé publique VAPID dans sa configuration (`VITE_VAPID_PUBLIC_KEY`) ; sans elle, il ne propose aucun abonnement.
  Envoi (#759) : une tâche du moteur, hors de toute transaction de jeu, fait naître chaque notification d'un événement de domaine, une fois par événement et par compte, même rejouée.
  Ordre exécuté (#1325) : les exécutions d'un même ordre de joueur dans une même transaction, donc un même tick ou une même commande, ne font qu'une notification par compte.
  Elle dit la quantité totale exécutée et le prix moyen à l'unité, arrondi à l'obole, et garde pour événement source le premier du groupe : rejouée, elle retombe sur la même clé (`notifications_once`) et ne se double pas.
  Le regroupement se fait dans un passage de la tâche ; les exécutions du même ordre lues à un autre passage, ou à un autre tick, font une autre notification.
  Mesure sur le scénario d'intégration (`fill.integration.test.ts`) : sept exécutions d'un tick et une du suivant, soit huit notifications avant et trois après.
  Ordre exécuté : `TradeExecuted`, pour le vendeur et l'acheteur de joueur ; navire arrivé : `VoyageArrived` ; liturgie désignée : `LiturgyAssigned` ; présage : `OmenReceived`.
  Vote ouvert : `DecreeProposed` et `OstracismOpened` pour les citoyens de la cité (sauf l'archonte qui propose le décret), `ElectionVotingOpened` pour les citoyens à l'élection de l'archonte et pour l'archonte de chaque cité membre à celle de l'hégémon.
  Échéance d'un prêt : `LoanDueSoon`, que la clôture émet une fois par prêt en cours qui échoit dans `notifications.loanDueDays` jours (trois au départ) ; `ElectionVotingOpened` est émis de même, une fois par élection, à la première clôture qui atteint l'ouverture du vote.
  La tâche garde son curseur sur les événements ; un rang manquant, d'une transaction encore ouverte, la retient jusqu'à sa validation, ou `notifications.gapSeconds` s'il a été annulé, après quoi tous les rangs qui manquaient déjà sont passés ensemble (13).
  Le compte lit ses dernières notifications, lues ou non, par la vue privée `my_notifications` (type et variables, que le client compose ; #760) ; elles sont purgées après `notifications.retentionDays` jours.
  Le client compose le titre et la phrase d'une notification dans sa langue, d'après son type et ses variables, avec les mêmes gabarits que l'envoi (`apps/engine/src/push/locales`) et les noms des cités et des biens de ses catalogues ; une cité, un bien ou un genre de liturgie sans nom est dit par son identifiant (#760).
  Rien ne part pour un type coupé, pour un compte sans appareil abonné, ni pour une notification plus ancienne que `notifications.ttlSeconds`.
  Décision (#759) : rien ne part non plus vers un compte suspendu ou exclu ; il garde sa liste, et peut toujours régler ou couper ses appareils.
  Au plus `notifications.maxPerHour` envois par compte sur l'heure glissante (`packages/config`, six au départ) ; au-delà, le dernier envoi permis regroupe le reste en un seul (« 7 nouvelles notifications vous attendent. »), puis les suivantes attendent l'heure d'après.
  Chaque envoi part vers chaque appareil du compte, chiffré pour lui (RFC 8291) et signé par la clé VAPID (RFC 8292), après une nouvelle lecture de la liste des services push admis : un point d'envoi hors liste n'est jamais joint.
  Un abonnement que le service dit expiré (404 ou 410) est retiré ; un service indisponible est retenté au plus `notifications.maxAttempts` fois, à intervalle doublé à chaque essai.
  Les textes, en français et en anglais, sont dans la langue du compte (le français s'il n'en a pas choisi) ; ils ne portent que des cités, des biens, des quantités et des jours, aucun nom de joueur ni donnée du compte.
  Sans clé VAPID (`VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`), la liste se remplit et rien n'est poussé, et aucune notification ne part par courriel.
  Réglages (#760) : la section « Notifications » de la feuille Réglages porte un interrupteur par type (`notifications.setPreferences`, pour tous les appareils du compte ; un type jamais réglé est actif) et dit combien d'appareils sont abonnés au compte (`my_push_subscriptions`).
  Un refus de l'API laisse l'interrupteur où il était et le dit ; une lecture en échec n'est jamais prise pour des réglages par défaut.
  Au-dessus, l'état de l'appareil : abonné ou non, avec « Activer sur cet appareil » quand il ne l'est pas, « Désactiver sur cet appareil » quand il l'est.
  L'autorisation du navigateur n'est demandée que sur ce geste ; la refuser, ou l'avoir déjà refusée, est dit à l'écran sans bouton qui ne mènerait nulle part, de même qu'un navigateur sans notifications ou un serveur sans clé VAPID.
  Un appareil que le compte ne connaît plus (expiré, repris par un autre compte) est proposé de nouveau à l'abonnement.
  Désactiver retire d'abord l'appareil du compte (`notifications.unsubscribe`), puis l'abonnement du navigateur ; si l'API refuse, l'appareil reste abonné et l'écran le dit.
  Service worker (#760) : `apps/web/public/push-sw.js`, importé par le service worker que Workbox génère, montre chaque envoi tel que le moteur l'a composé, une notification par type à la fois (la nouvelle remplace la précédente du même type).
  Au clic, il ouvre l'écran du type : ordre exécuté, l'Agora ; navire arrivé, la Carte ; vote ouvert, la Cité ; liturgie désignée, l'écran de la liturgie ; échéance d'un prêt, les Finances ; présage, la Maison ; envoi regroupé, l'onglet Messages.
  Si une page du jeu est ouverte, elle reçoit l'écran à ouvrir et y passe sans se recharger ; sinon une fenêtre s'ouvre dessus.
- Français et anglais dès la structure du code, aucun texte en dur.
  Les textes français portent une espace insécable avant « : », « ; », « ! » et « ? », vérifiée par un test sur `fr.json` (#869).
  Parité (#756) : les catalogues `fr` et `en` du jeu, d'Olympe, du site public et de chaque gabarit du moteur (tout dossier `locales` d'`apps/engine` : chronique, oracles de repli, présages) ont les mêmes clés, rang des listes compris, et les mêmes variables.
  Un test par application le vérifie (`translationGaps` de `@oikos/contracts`) et nomme chaque écart : clé absente d'une langue, dans les deux sens, texte vide (une valeur nulle, un groupe ou une liste vide en sont un), variables différentes.
  Décision : `@oikos/ui` n'a pas de catalogue ; ses composants reçoivent tout texte de l'appelant, déjà traduit, et un test refuse tout texte écrit en dur dans ses sources : entre balises, dans un attribut de texte, en expression (condition, repli, gabarit) ou en valeur par défaut d'un paramètre de texte.
  Les répliques des marchands n'ont pas encore de gabarit : le moteur n'en écrit aucune hors du modèle, et un gabarit ajouté sous `apps/engine` sera couvert sans autre changement.
  Site public (#756) : une page d'accueil par langue, le français à la racine et l'anglais sous `/en/`, composée par `apps/site` (`sitePages`) des seuls catalogues `fr` et `en`.
  Chaque page se déclare dans sa langue (`lang`), nomme l'autre (`hreflang`) et y mène par un lien qui se lit dans cette autre langue ; « Jouer » ne mène qu'à une adresse `https:` ou sous la racine.
  Décision : en attendant le site statique prévu (Astro, 11), le site se compose en TypeScript sans dépendance ; sa construction et sa mise en ligne viendront avec lui.
- Montants : partout dans le client, un seul format, en drachmes et oboles (« 1 drachme 1 obole », 6 oboles pour 1 drachme ; une part nulle est omise, un montant nul s'écrit « 0 obole »), comme l'écran Comptes. Seules les saisies de prix restent en oboles, l'unité des commandes, et le disent dans leur libellé ; les prix des carnets et des chandeliers sont des nombres d'oboles, annoncés comme tels.
- Une commande dont un appel lève (relecture ou annonce en échec ; un réseau coupé, lui, rend déjà une erreur) est annoncée comme une erreur et rend l'écran utilisable : les contrôles ne restent jamais en attente.
- Accessibilité : contrastes AA, navigation clavier, tailles de police réglables, aucune information portée par la couleur seule.
  Un graphique est une image décrite, doublée d'un tableau des mêmes valeurs accessible au clavier ;
  sur les chandeliers de l'agora, hausse et baisse se distinguent par la forme (corps vide ou plein).
  Le résultat d'une action paraît près de l'action, dans une région vivante présente avant lui ;
  si le contrôle qui l'a lancée disparaît ou devient inactif, le foyer passe sur ce résultat, sinon il reste sur le contrôle.
- Actions impossibles (#864) : l'écran ne décide jamais à la place de l'API.
  Il ne rend un bouton inactif que si ce qu'il a lu rend l'action certainement impossible ; sans cette lecture (en cours, en échec), le bouton reste actif et l'API juge.
  Le bouton inactif porte `aria-disabled` : il garde le foyer, ignore l'activation et prend un style à part (bordure tiretée, texte atténué sur `muted`), distinct d'un bouton secondaire actif dans les deux thèmes.
  Sa raison est écrite à côté et reliée par `aria-describedby` ; les refus de l'API s'affichent comme avant.
  Actions concernées : « Récolter » sur Maison et sur Sites, quand le calcul affiché ne prévoit rien (« Rien de prêt », « Rien à récolter pour l'instant ») ; « Acheter » un navire au chantier naval et « Acheter » un bien à la cité ou à une maison sur Immobilier, quand la trésorerie lue est sous le prix affiché (ce qui manque est dit).
  Une location n'est pas concernée : rien n'est payé à sa signature.
  La trésorerie de ces écrans se relit après chaque commande et chaque minute.
- Un même geste garde la même hiérarchie sur tous les écrans : « Récolter » et « Tout récolter » sont des actions principales sur Maison comme sur Sites ; « Acheter » une offre (navire ou bien) est secondaire, sur la Carte comme sur Immobilier.
- Accueil : 15 minutes guidées qui mènent à une première vente, puis objectifs quotidiens du mentor pendant 7 jours.
  Décision (#1473) : la première moitié, les 15 minutes guidées, est un bandeau « Vos premiers pas » sur Maison, Sites et Agora.
  Les étapes sont dans `ONBOARDING` (`packages/config`, réglage du client) : une par geste, acquérir un deuxième site, récolter, vendre à l'agora.
  La maison reçoit un premier site à la fondation : l'acquisition compte donc au deuxième.
  Chaque condition se lit dans les vues du joueur, sans vue ni commande nouvelle : `my_sites` (au moins deux sites), `my_inventories` (un bien est entré en stock), `my_orders` (un ordre de vente servi, en tout ou en partie).
  La lecture est approchée : un bien acheté compte comme un bien en stock, la récolte n'étant pas lue elle-même.
  Le bandeau montre les trois étapes, la première non faite en évidence (`aria-current="step"`), et un lien vers l'écran où agir, sauf sur cet écran.
  Les « 15 minutes » sont une promesse de rythme affichée, pas un délai : le bandeau ne s'éteint pas avec le temps.
  Il ne bloque aucune commande, se masque au clavier, et le masquage est mémorisé par maison sur l'appareil, sans effet sur le compte.
  Il disparaît une fois la première vente faite, et se tait pendant une lecture ou après son échec plutôt que d'annoncer une étape sur une donnée douteuse.
  Après une commande de l'écran (acquisition, récolte, ordre), il relit les étapes.
  Les objectifs quotidiens du mentor relèvent de la seconde moitié (hors périmètre de #1473).
- Aide contextuelle (#1475) : chaque écran qui emploie des termes du glossaire a un bouton d'icône « Aide sur cet écran », à droite de l'en-tête, après l'action principale.
  Il ouvre une feuille qui dit en une phrase ce que fait l'écran, puis nomme chaque terme du glossaire qu'on y croise, avec une définition courte.
  Les écrans concernés sont Maison, Sites, Agora, Cité, Temple, Liturgie, Carte, Banques, Immobilier, Finances, Personnel et Marchands.
  La liste des termes de chaque écran est dans `apps/web/src/help.ts` ; les textes sont dans les catalogues (`help.screens`, `help.terms`), sans chiffre d'équilibrage et sans la valeur d'une jauge cachée comme l'Hybris.
  Un test vérifie que chaque terme français est une entrée du glossaire, que chaque écran et chaque terme a un texte en `fr` et en `en`, et qu'aucun texte n'est orphelin.
  La feuille se ferme par Fermer, Échap ou le voile, et rend le foyer au bouton.
  Elle ne lit rien et ne lance aucune commande.
  Règle des listes vides : une liste qui se remplit par un geste du joueur dit, sous la raison, quel geste la remplit, dans une phrase en `fr` et en `en` (`description` d'`EmptyState`), avec un lien quand le geste est sur un autre écran.
  Les écrans qui ont déjà l'action dans l'état vide (Maison, Personnel, Immobilier, Agora « Mes ordres », Carte sans navire à vendre) la gardent.
  Les listes qui ne dépendent d'aucun geste restent à la seule raison : ce que la configuration en vigueur ne définit pas (dieux, grâces, navires au chantier, routes), ce que le temps ou le monde produit (événements, chronique, Jeux, élections, résultats, décrets adoptés, présages, ostracismes, liturgies désignées à la clôture, population de la cité, parc de logements, cours observés, flux du trésor de la cité), et ce qui concerne une autre maison (mandats et titres d'un profil, offres des autres maisons ou de la cité).
  Le carnet d'une feuille d'ordre, vide d'un côté, n'a pas de phrase de plus : le geste est la feuille elle-même.

## Contrôle visuel

Les écrans clés du jeu et d'Olympe sont comparés à des images de référence, dans les deux thèmes, à 360 et à 1 440 px de large (#700).
Jeu : connexion, Maison, Sites, Personnel, Immobilier, Comptes, Finances (#732), Carte, Agora et sa feuille d'ordre, Cité, Temple, Messages (`apps/web/e2e/visual.spec.ts`) ; pour les liturgies et l'ostracisme (#723), les pastilles Liturgies et Ostracisme (au vote et dépouillé), sa feuille de vote, l'écran de la liturgie et sa feuille, et la Maison avec l'alerte, sur des lectures figées.
Olympe : connexion, Vigie, Économie, Paramètres, Modération (`apps/admin/e2e/visual.spec.ts`).
Chaque écran capturé passe aussi le contrôle axe, sans violation grave (sérieuse ou critique) des règles WCAG A et AA.
Les données sont figées.
Côté jeu, une maison par format, au nom fixe, seule dans une cité qu'aucune autre suite n'emploie (Dikaia, Gamelia), avec un achat en attente et un message ; un nouvel essai la retrouve sans rien doubler.
Le parc de logements et la population des PNJ de cette cité, que d'autres suites remplissent pour tout le monde, sont lus figés ; les abonnements en direct sont acceptés sans pile Realtime.
Côté Olympe, les lectures de l'API, qui portent sur tous les mondes, sont remplacées par des valeurs fixes.
Ce que l'horloge fait varier (heure, dates, durées) est figé (des zéros, un même mois), pour garder la mise en page, puis masqué ; animations et curseur sont figés ; la page est prise entière, le pointeur hors de tout survol.
Le navigateur est le Chromium de l'image Docker officielle de Playwright, à la version du dépôt, que le contrôle visuel lance lui-même (`apps/web/e2e/visual-browser.ts`, `run-server`, réseau de l'hôte, Linux).
Les références sont ainsi produites et comparées dans le même environnement de rendu en local et en `ci` : le Chromium de l'hôte rend le texte autrement d'une machine à l'autre, selon les réglages de fontconfig.
Les autres tests de bout en bout ne démarrent pas ce conteneur et se passent de Docker ; la `ci` télécharge l'image dans une étape à part.
La tolérance est faible : au plus 0,1 % de pixels différents.
Les références sont celles de Linux (suffixe `-linux`) : elles se produisent et se comparent sur une machine Linux, ou sous WSL 2.
Une référence se met à jour sur une base neuve, par `pnpm --filter @oikos/web exec playwright test visual --update-snapshots` (de même pour `@oikos/admin`), et la nouvelle image se relit dans la demande de fusion.
Hors `ci`, le contrôle du jeu est sauté sur une base où sa maison a plus d'une heure.
En `ci`, un écart laisse l'image attendue, l'image obtenue et leur différence dans l'artefact `e2e-visual-<application>-<morceau>` du job de bout en bout qui l'a vu (`e2e-visual-web-2`, par exemple).
