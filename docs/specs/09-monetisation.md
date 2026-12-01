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
