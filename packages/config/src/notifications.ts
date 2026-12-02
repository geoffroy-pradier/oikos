import { z } from 'zod';

/**
 * Valeurs lues pour les versions publiées avant l'envoi des notifications (#759). FIGÉES : une version déjà publiée
 * doit se relire à l'identique.
 */
export const DEFAULT_NOTIFICATIONS = Object.freeze({
  maxPerHour: 6,
  maxAttempts: 5,
  retrySeconds: 60,
  ttlSeconds: 86_400,
  gapSeconds: 900,
  loanDueDays: 3,
  retentionDays: 30,
  batchSize: 500,
});

/**
 * Notifications push (docs/specs/10-ux-ui.md, Exigences ; #759) : la tâche du moteur qui les fait naître des événements
 * de domaine, puis les pousse aux appareils abonnés.
 */
export const notificationsSchema = z.strictObject({
  /** Envois au plus par compte et par heure glissante ; au-delà, le reste part regroupé en un seul envoi. */
  maxPerHour: z.number().int().min(1).max(60),
  /** Essais au plus d'un envoi vers un appareil (service push indisponible, réseau) avant de l'abandonner. */
  maxAttempts: z.number().int().min(1).max(20),
  /**
   * Attente avant le deuxième essai, en secondes ; elle double à chaque essai suivant. Au moins 30 secondes : plus que
   * l'attente d'une réponse (`PUSH_SETTINGS.requestTimeoutMs`), pour qu'un envoi réservé parte avant son échéance.
   */
  retrySeconds: z.number().int().min(30).max(3_600),
  /**
   * Durée pendant laquelle le service push garde un envoi pour un appareil éteint, en secondes (28 jours au plus) ; une
   * notification qui attend plus longtemps n'est plus poussée. Au moins une minute : sinon rien ne partirait.
   */
  ttlSeconds: z.number().int().min(60).max(2_419_200),
  /**
   * Attente d'un rang d'événement manquant, en secondes : une transaction encore ouverte peut le valider ensuite. Au-delà,
   * le rang est tenu pour annulé et le curseur le passe, avec tous ceux qui manquaient déjà au début de l'attente. Au
   * moins dix minutes : une clôture, la plus longue transaction du moteur, dure au plus cinq minutes.
   */
  gapSeconds: z.number().int().min(600).max(86_400),
  /** Jours avant l'échéance d'un prêt où son emprunteur est prévenu. */
  loanDueDays: z.number().int().min(1).max(30),
  /** Conservation d'une notification dans la liste du compte, en jours. */
  retentionDays: z.number().int().min(2).max(365),
  /** Événements lus au plus par passage de la tâche. */
  batchSize: z.number().int().min(10).max(10_000),
});
