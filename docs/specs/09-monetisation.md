# 9. Monétisation

Le jeu est gratuit et ne vend aucun avantage de puissance : ni drachmes, ni Charis, ni accélération de production. Les revenus viennent du confort, de l'apparence et du mécénat.

| Offre | Contenu | Prix indicatif |
| --- | --- | --- |
| Abonnement Mécène | Statistiques avancées, export des comptes, modèles d'ordres, quotas d'IA relevés, blason animé | 4,99 € par mois |
| Cosmétiques | Apparences de villa, de navire et de temple, blasons, cadres de profil | 1 à 10 € |
| Laurier d'Olympiade | Parcours saisonnier de récompenses purement cosmétiques | 7,99 € par Olympiade |
| Don à la cité | Financement d'un ornement visible par tous, signé du donateur | Libre |

Règles : aucun tirage aléatoire payant, prix affichés en euros, achats réservés aux comptes majeurs, paiement par Stripe sur le web.
Un compte est majeur s'il a 18 ans révolus (`AGE_RULES.adultAge`) d'après sa déclaration de naissance (18, #750), au jour de l'achat dans le fuseau du jeu, le mois de naissance compté en entier (`isAdult`) ; un compte sans déclaration ne l'est pas.
La version web installée (PWA) évite la commission des magasins d'applications tant qu'aucune version native n'est publiée.

## Boutique (#751)

Les offres sont dans la configuration (`shop.offers`) : un prix en centimes d'euro, les droits accordés, pris dans une liste fermée (`patron` pour l'instant), et la durée de l'abonnement en jours, nulle pour un droit sans fin.
Le schéma n'admet aucune clé de tirage ni de lot : une offre accorde toujours exactement sa liste de droits.
L'écran Boutique (#755), ouvert depuis les Réglages (`/boutique`), liste les offres avec leur prix en euros, ce qu'elles donnent, et la mention qu'aucune ne donne d'avantage de jeu.
Un compte mineur, ou sans naissance déclarée, voit les offres sans bouton d'achat, et l'écran dit pourquoi.
Tant que la naissance ou le fuseau du jeu n'est pas lisible, l'écran propose de relire et n'offre aucun achat ; il ne laisse pas l'API décider à sa place.
L'achat se fait en feuille à deux étapes (ADR 0011) : le récapitulatif, puis les mentions de vente et de rétractation, dont la confirmation envoie `shop.checkout` au prix vu.
La page du fournisseur s'ouvre dans un nouvel onglet ; la feuille propose son lien si le navigateur ne l'a pas ouverte, relit la commande quand la fenêtre reprend le foyer ou au bouton « Vérifier mon paiement », puis relit les droits d'une commande payée.
Un prix changé (`PRICE_CHANGED`) ou une offre retirée (`OFFER_NOT_FOUND`) fait relire les règles : la feuille dit le refus et montre le prix en vigueur, sans jamais renvoyer le prix périmé, et se ferme si l'offre n'existe plus.
Une boutique fermée ou un compte non majeur sont dits dans la feuille, qui reste ouverte sans ouvrir de paiement.
La section Mes achats de l'écran liste les droits en cours, avec leur fin, et l'abonnement Mécène avec la fin de sa période payée ; sa résiliation demande une confirmation, passe par `shop.cancelSubscription` et laisse le droit courir jusqu'à cette fin.
Un refus de la résiliation ferme la boîte de confirmation et se lit sur l'écran, jamais caché dessous.
Il porte aussi l'export des comptes du Mécène (écran Comptes, #752) et, par emplacement, le choix du cosmétique porté parmi ceux dont le droit court (`profile.setCosmetic`), ou le dessin de la fondation.
L'écran se partage en onglets (ADR 0011), panneaux gardés montés : Offres, Mes achats et Cité.
L'onglet Cité de l'écran liste les ornements posés dans la cité de la maison (`public.city_ornaments`), avec la maison qui les signe ou la mention « anonyme », jamais le montant d'un don.
Le formulaire de don n'est pas dans l'écran de cette phase : les bornes du don sont lues (`shop_rules`) sans être encore proposées.
Une offre dont le contrat est refusé (identifiant nul) fait échouer la lecture entière : l'écran propose de relire, il ne montre pas une boutique vide.
L'écran Boutique (#755) lit les offres et les bornes du don dans `public.shop_rules` (#1398), qui ne rend rien d'autre de la configuration.
Une offre est en vente tant que la version en vigueur de la configuration la porte.
`SHOP_CLOSED` ne se lit qu'au paiement : le fournisseur est configuré dans l'environnement de l'API, que la vue ne connaît pas.
Aucun droit ne touche le grand livre, le journal des stocks ni une valeur d'équilibrage : un achat ne change ni solde, ni stock, ni Timè, ni Charis.
`shop.checkout` (offre, prix vu) ouvre une commande et rend l'adresse de la page de paiement du fournisseur.
Elle refuse un compte qui n'est pas majeur au jour de la commande (`ADULTS_ONLY`), quelle que soit l'offre, un prix qui n'est plus celui que le joueur a vu (`PRICE_CHANGED`), une offre inconnue (`OFFER_NOT_FOUND`) et une boutique sans fournisseur (`SHOP_CLOSED`).
Elle refuse aussi une offre sans durée dont chaque droit sans fin court déjà pour le compte (`ALREADY_OWNED`, #1317), et une offre à durée tant qu'un abonnement payé, non résilié, d'un même droit court encore (`ALREADY_SUBSCRIBED`).
Un compte sans déclaration de naissance, créé avant #750, reçoit aussi `ADULTS_ONLY` ; l'écran (#755) lit alors `public.my_birth`, vide, ferme l'achat et dit d'écrire au support.
Décision : tant que la déclaration d'un compte d'avant #750 n'a pas d'écran de saisie (#1319), les Réglages ne peuvent pas l'ajouter, et l'écran ne renvoie donc pas aux Réglages pour déclarer.
La commande fige le prix, les droits et la durée de l'offre ; l'avis du fournisseur, signé, accorde ces droits une seule fois, même rejoué (ADR 0015).
Décision (#1317) : une commande encore ouverte de la même offre, aux mêmes conditions et chez le même fournisseur, est rendue au lieu d'en ouvrir une autre, quelle que soit la clé d'idempotence.
Deux onglets ouverts sur la même offre au même prix ne font donc payer qu'une fois, et une page de paiement abandonnée se reprend par un nouvel achat.
Un double paiement reste possible dans quatre cas : une commande en échec que le fournisseur encaisse après un achat nouveau, une commande ouverte à l'ancien prix payée à côté de celle ouverte au nouveau, un abonnement fini ou en nouvel essai (ci-dessous), et les commandes d'avant #1317.
Le support rembourse alors la commande en trop (#754).
Une commande en échec n'est pas reprise : un nouvel achat en ouvre une autre ; une commande ouverte à un prix changé depuis ne l'est pas non plus, le joueur payant le prix vu.
Ces refus et cette reprise ont lieu sous le verrou du compte : deux achats simultanés du même compte s'ordonnent, et le second voit la commande ou le droit laissé par le premier.
Les commandes ouvertes ou en échec du compte sont verrouillées avant la lecture de ses droits : un avis qui en paie une en même temps passe d'abord, et le droit qu'il accorde est vu.
Le fournisseur rend, pour une commande reprise, la même page de paiement ou une page qui remplace la précédente, jamais deux pages payables (#767).

## Abonnement Mécène (#752)

Décision : la phase 3 livre l'export des comptes, les quotas d'IA relevés et le blason animé ; les statistiques avancées et les modèles d'ordres attendent.
L'abonnement est la commande payée d'une offre à durée qui accorde le droit `patron` ; il n'a pas de table à part.
Il se renouvelle par l'avis mensuel du fournisseur (`renewal.succeeded`) : chaque avis appliqué accorde une période de plus, de la durée que la commande a vendue, une seule fois par avis, même rejoué.
Un renouvellement n'est appliqué qu'à un abonnement payé et non résilié, au montant et dans la devise de la commande ; sinon il est gardé `ignored`, sans droit.
Un renouvellement en échec (`renewal.failed`) n'accorde rien : le droit finit à la fin de la période payée ; si le fournisseur réussit ensuite un nouvel essai, son avis accorde la période suivante.
Les périodes d'un même droit d'un compte se suivent sans se recouvrir : la base place chacune après la fin de celle qui court, même vendue par une autre commande, et même sous des avis simultanés.
Décision : deux commandes payées pour la même offre cumulent donc leurs durées, au lieu de n'admettre qu'une commande ouverte par compte.
Décision (#1317) : un abonnement court, pour la souscription, tant que sa commande est payée, non résiliée et qu'une de ses périodes n'est pas finie ; `shop.checkout` refuse alors une autre souscription du même droit (`ALREADY_SUBSCRIBED`), qui ferait payer deux fois chez le fournisseur.
Résilié, l'abonnement laisse souscrire de nouveau, et la période nouvelle suit la dernière payée ; remboursé, ou fini sans renouvellement, il ne ferme plus la souscription.
Deux abonnements payés et non résiliés du même droit peuvent donc encore coexister, et faire payer deux fois : une commande en échec que le fournisseur encaisse après une souscription nouvelle, une commande ouverte à l'ancien prix, des commandes d'avant #1317.
C'est aussi le cas d'un abonnement fini sans renouvellement, ou en nouvel essai après `renewal.failed`, dont la période est passée : une souscription nouvelle passe, et si le fournisseur réussit ensuite un nouvel essai sur l'ancien, le joueur paie deux fois.
Le support rembourse la commande en trop (#754) ; le fournisseur réel (#767) devra trancher la politique d'abonnement face à son calendrier de nouveaux essais.
Décision : une commande en échec que le fournisseur encaisse ensuite (`payment.failed` puis `payment.succeeded`) devient payée et accorde ses droits ; une commande payée ne change plus.
`shop.cancelSubscription` résilie tous les abonnements payés et non résiliés du compte, en base puis chez le fournisseur, dans la même transaction : un refus du fournisseur annule tout.
La résiliation est effective en fin de période : le droit court jusqu'à la fin de sa dernière période payée, que la commande rend, et aucun renouvellement ne le prolonge plus.
Elle refuse un compte sans abonnement en cours (`NO_SUBSCRIPTION`) et une boutique sans fournisseur (`SHOP_CLOSED`) ; un compte suspendu ou exclu peut résilier (13).
Résiliation et renouvellement d'une même commande s'ordonnent par son verrou : un renouvellement arrivé après la résiliation est ignoré.
Un avis arrivé après l'effacement du compte, ou après la résiliation, reste gardé `ignored` ; le module Boutique d'Olympe le liste, pour que le support rende l'argent chez le fournisseur (#754, ci-dessous).
Quotas d'IA relevés : tant que le droit court, les quotas quotidiens de l'intendant et du marchand de la maison du compte sont multipliés par `shop.patronAiQuotaBps`, 20 000 dans la configuration initiale, sans changer le plafond mensuel de l'usage (8.4).
Export des comptes : `public.my_ledger_export` rend les lignes du grand livre des comptes de la maison (écriture, ligne, date, jour de jeu, nature, compte, montant en oboles), et rien sans droit `patron` en cours ; ni la contrepartie d'une écriture ni une autre maison n'y paraissent.
Le fichier CSV y ajoute les flux par nature (`my_cash_flows`) et le compte de résultat (`my_income_statement`), que l'écran des comptes montre déjà à tout joueur : seul le détail des écritures est réservé.
L'écran Comptes offre au seul Mécène le bouton « Exporter les comptes (CSV) » : le fichier n'est remis qu'entier, lu page par page, montants en oboles entières, en-têtes en français ou en anglais, cellules qui ouvriraient une formule de tableur neutralisées.
Blason animé : pour un Mécène, l'emblème de son blason se soulève et un liseré d'ocre luit, lentement ; rien ne bouge sous `prefers-reduced-motion`, où le blason reste celui de tous.
Décision : seul le Mécène voit son blason animé, dans le cartouche de sa maison ; les autres joueurs voient le blason immobile, le droit d'un compte n'étant lisible que par lui.

## Cosmétiques (#753)

Décision : la phase vend des blasons d'apparat (`blazon_star`, `blazon_lyre`) et des cadres de profil (`frame_laurel`, `frame_gilded`), dessinés en SVG dans le dépôt (ADR 0011) ; les apparences de villa, de navire et de temple attendent leurs écrans.
Chaque cosmétique est un droit de la liste fermée, sans fin, vendu par une offre de la configuration à son nom (2 à 3 € dans la configuration initiale).
La configuration refuse une offre à durée qui porte un cosmétique : un dessin choisi ne s'éteint pas.
`profile.setCosmetic` (emplacement, cosmétique ou rien) fait porter à la maison du compte un cosmétique dont le compte a le droit en cours, ou la ramène au dessin de sa fondation.
Un droit en cours a commencé et n'a pas fini ; un droit expiré ou pas encore commencé ne se porte pas.
Elle refuse un cosmétique dont le compte n'a pas le droit (`NOT_OWNED`), un nom hors du catalogue ou d'un autre emplacement (`UNKNOWN_COSMETIC`) et un compte sans maison (`HOUSE_NOT_FOUND`) ; la base vérifie aussi le droit, sous un droit retiré entre-temps.
Le blason d'apparat remplace le blason de la fondation, le cadre l'entoure, sur la fiche publique de la maison (#705) et dans l'en-tête ; tout joueur du monde les voit par `public.house_cosmetics`.
Un cosmétique n'a aucun effet de jeu : ni solde, ni stock, ni Timè, ni Charis, ni Hybris (pgTAP 753_house_cosmetics, test d'intégration de `profile.setCosmetic`).
L'écran Boutique (#755) n'offre pas l'achat d'un cosmétique déjà possédé, et `shop.checkout` le refuse (`ALREADY_OWNED`, #1317), même depuis un second onglet.
Un cosmétique peut encore être payé deux fois par une commande en échec que le fournisseur encaisse après un achat nouveau, par une commande ouverte à l'ancien prix payée à côté de celle ouverte au nouveau, ou par des commandes d'avant #1317 ; le support rembourse la commande en trop (#754).

## Don à la cité (#753)

Décision : le don n'a aucun effet de jeu, ni Timè, ni Charis, ni Hybris, ni écriture au grand livre ; il finance un ornement de plus dans la cité, dessin de l'onglet Cité.
`shop.donate` (montant, ornement, signé ou non) ouvre un don à la cité de la maison du compte : une commande de l'offre `city_donation`, au montant libre en centimes d'euro entre `shop.donation.minCents` et `shop.donation.maxCents` (1 € à 100 € dans la configuration initiale), sans droit ni durée ; aucune offre de la configuration ne prend cet identifiant.
Elle refuse un montant hors des bornes (`AMOUNT_OUT_OF_BOUNDS`), une configuration sans bornes (`DONATION_CLOSED`), un compte sans maison (`HOUSE_NOT_FOUND`), et, comme `shop.checkout`, un compte qui n'est pas majeur (`ADULTS_ONLY`) et une boutique sans fournisseur (`SHOP_CLOSED`).
Le don réserve dans la même transaction un ornement (`stele`, `statue` ou `fountain`), signé du nom de la maison ou anonyme au choix du donateur.
L'avis du fournisseur qui paie le don pose l'ornement, une seule fois, même rejoué ou doublé en même temps ; un don refusé, ou un avis d'un autre montant, ne pose rien.
Un don en échec que le fournisseur encaisse ensuite devient payé et pose son ornement, comme toute commande (#752) ; un second avis de paiement ou un avis de renouvellement sur un don sont gardés `ignored`.
Tout joueur du monde voit les ornements posés de chaque cité et la maison qui les signe par `public.city_ornaments`, jamais le montant, que seul le donateur lit dans ses commandes.
Décision : effacé avec le compte du donateur, le don laisse l'ornement posé à la cité ; la signature s'efface avec la maison.

## Remboursements (#754)

Décision : un remboursement passe par le fournisseur ; l'avis `payment.refunded` qu'il envoie ensuite retire les droits de la commande, et lui seul.
L'équipe le demande d'Olympe par `admin.refundOrder` (commande, motif), réservée au super-administrateur et au support (15.3), jamais pour ses propres commandes (`SELF_REFUND`).
La commande verrouillée, la demande est gardée (`game.shop_refunds` : auteur, motif, instant), une par commande, puis portée au fournisseur dans la même transaction : un refus du fournisseur annule tout.
Elle refuse une commande inconnue (`ORDER_NOT_FOUND`), ouverte ou en échec (`ORDER_NOT_PAID`), déjà remboursée (`ALREADY_REFUNDED`) ou dont le remboursement est déjà demandé (`REFUND_REQUESTED`), et une boutique sans fournisseur (`SHOP_CLOSED`).
Un remboursement fait directement chez le fournisseur envoie le même avis, appliqué de la même façon, sans demande d'Olympe.
Le remboursement est idempotent chez le fournisseur, de clé l'identifiant de la commande : une demande répétée ne rembourse pas deux fois.
Le fournisseur factice accepte tout remboursement, une fois par commande, et remet lui-même l'avis signé à la route d'avis, après coup.
L'avis n'est appliqué qu'à une commande payée, au montant entier de la commande et en euros ; sinon il est gardé `ignored`, sans effet.
Un avis `payment.refunded` reçu avant le `payment.succeeded` de sa commande, encore ouverte ou en échec, est donc gardé `ignored` ; le paiement arrivé ensuite est appliqué et accorde ses droits, et le support règle le remboursement chez le fournisseur (15).
Décision : un remboursement partiel n'est pas pris en charge ; son avis, d'un autre montant, est gardé `ignored` et listé dans Olympe.
Appliqué, il rembourse la commande une seule fois, même rejoué ou doublé en même temps : la commande verrouillée passe à `refunded`, datée par la base, et ne change plus.
Dans la même transaction, chaque période de droit de la commande est retirée (`revoked_at`), y compris celles de ses renouvellements : une période en cours finit à l'instant du retrait, une période pas encore commencée se réduit à rien.
Un abonnement remboursé finit donc aussitôt ; il ne se renouvelle plus et ne se résilie plus.
Décision : une commande remboursée perd sa résiliation (`cancelled_at` vidé), car la contrainte `shop_orders_cancelled`, recréée sans condition au rejeu de la migration 2400, n'admet une résiliation que sur une commande payée.
Décision : les périodes d'une autre commande du même droit, placées après celles de la commande remboursée, ne sont pas avancées ; elles gardent leur durée vendue.
Le cosmétique choisi d'un droit retiré est vidé, sauf si une autre commande en donne encore une période en cours ; il ne se choisit plus ensuite (`NOT_OWNED`).
Un choix simultané ne lui survit pas : le choix et le retrait prennent le même verrou des droits du compte, et le choix relit la fin du droit à l'heure de l'horloge.
L'ornement posé d'un don remboursé est retiré de la cité (`removed_at`) : plus personne ne le voit dans `public.city_ornaments`.
Rien n'est supprimé, et rien ne touche le grand livre, le journal des stocks, la Timè, la Charis ni l'Hybris.
Décision (prérequis relevé sur #752) : un avis d'argent encaissé que la boutique n'applique pas (commande inconnue ou effacée avec son compte, déjà réglée, résiliée, d'un autre montant) n'est pas remboursé automatiquement.
Un remboursement automatique rendrait l'argent d'une commande d'un autre environnement branché sur le même compte du fournisseur ; le module Boutique liste ces avis, et le support les règle chez le fournisseur par l'identifiant de l'avis.
Les écrans d'achat portent les mentions de vente (prix toutes taxes comprises, renouvellement à la fin de chaque période payée et résiliation d'un abonnement, sans durée écrite en dur, aucun avantage de jeu) et de rétractation (renonciation au délai de 14 jours pour un contenu numérique fourni aussitôt), en `fr` et en `en`.
Ces mentions attendent la relecture d'un juriste (18) ; la page du fournisseur factice les montre aujourd'hui, et l'écran Boutique du jeu (#755) les reprend mot pour mot, en `fr` et en `en` ; un test compare les deux (l'espace insécable du français typographique mise à part).
