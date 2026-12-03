# Registre des traitements

Registre des activités de traitement d'OIKOS (RGPD, article 30 ; spécification 18, Conformité).
C'est un projet tenu par les agents, à relire par un juriste avant la bêta ouverte.
Il commence avec l'âge déclaré (#750) ; les autres traitements (compte et adresse électronique, messages, journaux, appels à l'IA) y entrent avec le ticket des textes légaux.

## Âge déclaré

| Rubrique | Contenu |
| --- | --- |
| Finalité | Vérifier que le joueur a l'âge d'inscription (15 ans, âge du consentement numérique en France) et réserver les achats aux majeurs (spécification 9) |
| Base légale | Obligation légale : âge du consentement numérique (RGPD, article 8 ; loi Informatique et libertés, article 45) et protection des mineurs dans la vente à distance |
| Personnes concernées | Joueurs qui fondent une maison ou déclarent leur naissance dans les Réglages |
| Données | Mois et année de naissance déclarés, date de la déclaration, date de la dernière correction et, pour une correction vers un âge plus grand, le membre de l'équipe qui l'a faite |
| Données exclues | Jour de naissance, pièce d'identité, nom de naissance : jamais demandés |
| Source | Le joueur lui-même, à la fondation de sa première maison ou, s'il n'a pas de déclaration, dans les Réglages (`account.declareBirth`, #1319) ; une correction vers un âge plus grand, par l'équipe, sur une demande écrite du joueur, sans pièce d'identité : aucune pièce n'est reçue ni gardée |
| Destinataires | Le compte lui-même (`public.my_birth`) ; l'API de jeu, qui la compare à la date du jour ; aucun autre joueur, aucun sous-traitant, aucun fournisseur d'IA ; l'équipe ne la lit pas, mais une correction lui apprend si la date proposée est antérieure à la déclaration (15.3) |
| Transferts hors de l'Union européenne | Aucun |
| Durée de conservation | Celle du compte : la déclaration est effacée avec lui |
| Traces dérivées | Sans le mois ni l'année : la ligne `TOO_YOUNG` du journal des commandes (le code seul dit une tranche d'âge), les événements `BirthDeclared` (compte) et `BirthCorrected` (compte et auteur) et l'audit des corrections (compte visé, membre de l'équipe, instant, issue) ; journal des commandes et événements gardés 90 jours (ADR 0002) |
| Sécurité | Règle par ligne, testée en pgTAP (`750_birth_declarations`) ; absente des vues publiques, des événements de domaine, des réponses et du journal des commandes, empreinte de l'entrée comprise (ADR 0002) |
| Droits | Rectification vers un âge plus jeune par le joueur lui-même (`account.correctBirth`), vers un âge plus grand par l'équipe (`admin.correctBirth`) ; effacement avec le compte |

## Abonnements aux notifications push

| Rubrique | Contenu |
| --- | --- |
| Finalité | Prévenir le joueur, sur les appareils qu'il a abonnés, des événements de jeu qu'il a choisis (spécification 10, Exigences) |
| Base légale | Consentement : l'abonnement d'un appareil, demandé par le joueur et accordé par son navigateur ; retiré par le désabonnement, la coupure d'un type ou le retrait de l'autorisation dans le navigateur |
| Personnes concernées | Joueurs qui abonnent un appareil |
| Données | Par appareil : point d'envoi du service push du navigateur, clés de chiffrement de l'abonnement (`p256dh`, `auth`), nom court de l'appareil (navigateur et système) et date ; par compte : l'état de chaque type de notification |
| Données exclues | Adresse IP, empreinte ou modèle de l'appareil, agent utilisateur complet, localisation : jamais demandés |
| Source | Le navigateur du joueur, à sa demande (point d'envoi et clés) ; le client, qui compose le nom de l'appareil ; le joueur, pour les types |
| Destinataires | Le compte lui-même (`public.my_push_subscriptions`, sans point d'envoi ni clés ; `public.my_notification_preferences`) ; l'API et le moteur de jeu ; le service push du navigateur (Google, Mozilla, Apple ou Microsoft selon le navigateur), qui reçoit chaque notification chiffrée pour l'appareil (#759) ; aucun autre joueur, aucun fournisseur d'IA |
| Transferts hors de l'Union européenne | Possibles vers le service push du navigateur choisi par le joueur, qui ne reçoit que des notifications chiffrées de bout en bout : à qualifier par un juriste avant la bêta ouverte |
| Durée de conservation | Abonnement : jusqu'au désabonnement, à la reprise de l'appareil par un autre compte, au retrait du plus ancien appareil au-delà de la limite, à son expiration constatée par le moteur (#759) ou à l'effacement du compte ; préférences : celle du compte |
| Traces dérivées | Sans point d'envoi ni clé : journal des commandes (taille et empreinte de l'entrée seulement), événements `PushSubscribed` et `PushUnsubscribed` (compte et identifiant de l'abonnement) et `NotificationPreferencesSet` (compte et types changés), gardés 90 jours (ADR 0002) |
| Sécurité | Règles par ligne, testées en pgTAP (`758_notifications`) ; aucune écriture client ; points d'envoi limités aux services push admis ; clé privée VAPID tenue par le seul moteur, hors du dépôt |
| Droits | Retrait du consentement à tout moment (désabonnement, coupure d'un type, autorisation retirée dans le navigateur), y compris pour un compte suspendu ; effacement avec le compte |
