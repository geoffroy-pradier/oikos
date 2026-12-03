-- Nom d'un appareil abonné (docs/specs/10-ux-ui.md, Exigences ; #1295, après la relecture de #758).
-- La classe `[[:cntrl:]]` de `push_subscriptions_device` dépend de la locale du serveur : elle ne couvre pas toujours les
-- contrôles C1 que refuse le contrat, et jamais les séparateurs U+2028 et U+2029, qui coupent une ligne à l'affichage.
-- La contrainte nomme désormais ses points de code, ceux que refuse `notificationsSubscribeInputSchema` à partir de la
-- seconde partie de #1295 (`\p{Cc}`, `\p{Zl}`, `\p{Zp}` ; U+0000 n'entre jamais dans un `text`), quelle que soit la locale.
-- Un nom déjà gardé qui en porte (U+2028 ou U+2029, que le contrat admettait) les voit remplacés par une espace, de
-- même longueur : la contrainte se valide sur toutes les lignes, et aucun abonnement n'est retiré.
-- Rejouable (mise à jour sans effet la seconde fois, contrainte retirée puis posée). Compatible avec le code précédent :
-- un nom qu'il laisserait passer avec l'un de ces caractères est refusé par la base, sans rien écrire.

update game.push_subscriptions
  set device = regexp_replace(device, '[\u0001-\u001f\u007f-\u009f\u2028\u2029]', ' ', 'g')
  where device ~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]';

alter table game.push_subscriptions drop constraint if exists push_subscriptions_device;
alter table game.push_subscriptions add constraint push_subscriptions_device
  check (char_length(device) between 1 and 64 and device !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]');
