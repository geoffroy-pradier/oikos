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
Aucun droit ne touche le grand livre, le journal des stocks ni une valeur d'équilibrage : un achat ne change ni solde, ni stock, ni Timè, ni Charis.
`shop.checkout` (offre, prix vu) ouvre une commande et rend l'adresse de la page de paiement du fournisseur.
Elle refuse un compte qui n'est pas majeur au jour de la commande (`ADULTS_ONLY`), quelle que soit l'offre, un prix qui n'est plus celui que le joueur a vu (`PRICE_CHANGED`), une offre inconnue (`OFFER_NOT_FOUND`) et une boutique sans fournisseur (`SHOP_CLOSED`).
Un compte sans déclaration de naissance, créé avant #750, reçoit aussi `ADULTS_ONLY` ; l'écran (#755) lit alors `public.my_birth`, vide, et l'invite à déclarer sa naissance dans les Réglages (#1227).
La commande fige le prix, les droits et la durée de l'offre ; l'avis du fournisseur, signé, accorde ces droits une seule fois, même rejoué (ADR 0015).
Chaque clé d'idempotence ouvre une commande ; deux clés en ouvrent deux, payables chacune.
