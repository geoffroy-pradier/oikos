import type { NotificationType } from '@oikos/contracts';

/**
 * Écran que chaque type de notification ouvre, au clic sur la notification du système (`public/push-sw.js`, qui
 * porte la même table : `push-sw.test.ts` les compare) comme dans la liste de l'onglet Messages.
 */
export const NOTIFICATION_PATHS: Record<NotificationType, string> = {
  order_executed: '/agora',
  ship_arrived: '/carte',
  vote_opened: '/cite',
  liturgy_assigned: '/cite/liturgie',
  loan_due: '/finances',
  omen: '/',
};
/** Envoi regroupé de plusieurs notifications : la liste de l'onglet Messages les détaille. */
export const GROUPED_PATH = '/messages';
