# Registre des traitements

Registre des activités de traitement d'OIKOS (RGPD, article 30 ; spécification 18, Conformité).
C'est un projet tenu par les agents, à relire par un juriste avant la bêta ouverte.
Il commence avec l'âge déclaré (#750) ; les autres traitements (compte et adresse électronique, messages, journaux, appels à l'IA) y entrent avec le ticket des textes légaux.

## Âge déclaré

| Rubrique | Contenu |
| --- | --- |
| Finalité | Vérifier que le joueur a l'âge d'inscription (15 ans, âge du consentement numérique en France) et réserver les achats aux majeurs (spécification 9) |
| Base légale | Obligation légale : âge du consentement numérique (RGPD, article 8 ; loi Informatique et libertés, article 45) et protection des mineurs dans la vente à distance |
| Personnes concernées | Joueurs qui fondent une maison |
| Données | Mois et année de naissance déclarés, date de la déclaration, date de la dernière correction et, pour une correction vers un âge plus grand, le membre de l'équipe qui l'a faite |
| Données exclues | Jour de naissance, pièce d'identité, nom de naissance : jamais demandés |
| Source | Le joueur lui-même, à la fondation de sa première maison ; une correction vers un âge plus grand, par l'équipe, sur une demande écrite du joueur, sans pièce d'identité : aucune pièce n'est reçue ni gardée |
| Destinataires | Le compte lui-même (`public.my_birth`) ; l'API de jeu, qui la compare à la date du jour ; aucun autre joueur, aucun sous-traitant, aucun fournisseur d'IA ; l'équipe ne la lit pas, mais une correction lui apprend si la date proposée est antérieure à la déclaration (15.3) |
| Transferts hors de l'Union européenne | Aucun |
| Durée de conservation | Celle du compte : la déclaration est effacée avec lui |
| Traces dérivées | Sans le mois ni l'année : la ligne `TOO_YOUNG` du journal des commandes (le code seul dit une tranche d'âge), l'événement `BirthCorrected` (compte et auteur) et l'audit des corrections (compte visé, membre de l'équipe, instant, issue) ; journal des commandes et événements gardés 90 jours (ADR 0002) |
| Sécurité | Règle par ligne, testée en pgTAP (`750_birth_declarations`) ; absente des vues publiques, des événements de domaine, des réponses et du journal des commandes, empreinte de l'entrée comprise (ADR 0002) |
| Droits | Rectification vers un âge plus jeune par le joueur lui-même (`account.correctBirth`), vers un âge plus grand par l'équipe (`admin.correctBirth`) ; effacement avec le compte |
