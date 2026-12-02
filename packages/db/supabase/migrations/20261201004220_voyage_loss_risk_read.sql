-- Risque de perte d'un voyage, plus lu par les joueurs dans la table (docs/specs/04-systemes-gestion.md, 4.6 ;
-- docs/specs/12-modele-donnees.md ; ticket 1107). Le client ne lit que le schéma `public`, et `my_voyages` ne porte
-- pas le risque : le droit accordé par la migration 9960 ne servait à rien. Le joueur connaît le risque par la feuille
-- de départ, qui l'annonce, et par la réponse de `voyage.depart`, qui le porte.
-- Rejouable (retirer un droit absent ne fait rien). Compatible avec le code précédent, qui ne lit le risque qu'au nom du
-- service ou du propriétaire.
revoke select (loss_risk_bps) on game.voyages from authenticated;
