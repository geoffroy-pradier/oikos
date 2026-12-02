# ADR 0015 — Paiement derrière une interface, fournisseur factice

Date : 2026-12-02 · Statut : acceptée

## Contexte

La boutique (9, #751) vend en euros des droits qui ne donnent aucun avantage de puissance.
Le fournisseur visé est Stripe (11.2), mais il demande un compte, des clés et un contrat : un humain doit s'en charger (ticket `needs-human` à part).
Il faut pourtant livrer les commandes, l'authentification des avis et l'octroi des droits, et les tester sans argent ni compte tiers.

## Décision

- **Une interface**, `PaymentProvider` (`packages/payments`), appelée par la seule API de jeu : elle donne l'adresse de la page de paiement d'une commande et vérifie les avis du fournisseur.
  Elle n'écrit rien : seule l'API touche la base, dans ses propres transactions.
- **Un seul fournisseur dans la phase, factice** (`createFakeProvider`) : sa page de paiement est servie par l'API en local (`/api/payments/fake/checkout/:orderId`), avec deux boutons, payer ou refuser, et ses textes en français et en anglais.
  Le bouton signe un avis et le remet à la route d'avis, comme le ferait le fournisseur réel.
- **Avis signés** : HMAC-SHA256 de l'instant et du corps brut (`t=<secondes>,v1=<hex>`), comparé en temps constant, refusé au-delà de cinq minutes d'écart.
  Le secret vient de `PAYMENT_FAKE_SECRET` (au moins 32 caractères), documentée dans `.env.example`, jamais versionnée ; les tests le tirent au hasard à chaque exécution.
  Un avis mal signé est refusé (400) et compté par heure dans `telemetry.api_refusals` (`payment_notice`, `bad_signature`), sans contenu ni identité, que la Vigie affiche.
- **Un droit une seule fois** : l'avis porte l'identifiant que lui donne le fournisseur ; la base n'en garde qu'un par identifiant (`payment_notices_once`), ne règle une commande qu'une fois (`shop_orders_settled_once`) et n'accorde un droit que de la commande payée dans la même transaction (`entitlements_from_paid_order`, `entitlements_once_per_order`).
  Un avis rejoué, ou un second avis sur une commande déjà réglée, ne change rien et reçoit une réponse 200, pour que le fournisseur cesse de le renvoyer.
- **La commande fige ses conditions** : prix en centimes, droits et durée sont copiés de l'offre à l'ouverture ; un avis dont le montant ou la devise diffèrent de la commande est ignoré.
- **Sans fournisseur, la boutique est fermée** : sans `PAYMENT_PROVIDER`, `shop.checkout` rend `SHOP_CLOSED` et la route d'avis répond 404.
  Le fournisseur factice donne des droits sans paiement : l'API refuse de démarrer avec lui quand `NODE_ENV=production`.

## Conséquences

- Le fournisseur réel s'ajoutera derrière la même interface, avec sa propre vérification d'avis et sa valeur dans les contraintes `shop_orders_provider` et `payment_notices_provider` (migration nouvelle).
- L'adresse de paiement est demandée au fournisseur dans la transaction de `shop.checkout` : pour le fournisseur réel, cet appel réseau devra porter l'identifiant de la commande comme clé d'idempotence, pour qu'un nouvel essai de la commande n'ouvre pas deux sessions de paiement.
- Quiconque connaît l'adresse de la page factice peut payer la commande : c'est voulu, comme pour la page d'un fournisseur réel, et sans conséquence puisqu'aucun argent ne circule.
- Le secret factice se change en redémarrant l'API ; un avis signé avec l'ancien est refusé.
