import { ONBOARDING, type OnboardingCondition, type OnboardingStep } from '@oikos/config/client';

/** Colonnes lues pour juger les étapes : ce que les vues du joueur exposent déjà. */
export const ONBOARDING_ORDER_COLUMNS = 'side, quantity, remaining';

export interface OnboardingReads {
  sites: readonly unknown[];
  inventories: readonly unknown[];
  orders: readonly { side: string; quantity: number; remaining: number }[];
}

/** La condition d'une étape, jugée sur ce que la base montre au joueur. */
export function conditionMet(condition: OnboardingCondition, reads: OnboardingReads): boolean {
  switch (condition.kind) {
    case 'sitesAtLeast':
      return reads.sites.length >= condition.count;
    case 'goodsHeld':
      return reads.inventories.length > 0;
    case 'saleMade':
      return reads.orders.some(
        (order) => order.side === 'sell' && order.remaining < order.quantity,
      );
  }
}

export interface OnboardingProgress {
  steps: { step: OnboardingStep; done: boolean }[];
  /** La première étape à faire ; `null` quand toutes le sont. */
  current: OnboardingStep | null;
}

export function onboardingProgress(
  reads: OnboardingReads,
  steps: readonly OnboardingStep[] = ONBOARDING.steps,
): OnboardingProgress {
  const judged = steps.map((step) => ({ step, done: conditionMet(step.condition, reads) }));
  return { steps: judged, current: judged.find((entry) => !entry.done)?.step ?? null };
}

const HIDDEN_KEY = 'oikos.onboarding.hidden';

/**
 * Bandeau masqué par ce joueur sur cet appareil, par maison. Confort de l'appareil seulement : le stockage peut
 * être absent ou refusé, le bandeau reparaît alors, sans autre conséquence.
 */
export function onboardingHidden(houseId: string): boolean {
  try {
    return window.localStorage.getItem(`${HIDDEN_KEY}.${houseId}`) === '1';
  } catch {
    return false;
  }
}

export function hideOnboarding(houseId: string): void {
  try {
    window.localStorage.setItem(`${HIDDEN_KEY}.${houseId}`, '1');
  } catch {
    // Non mémorisé : le bandeau reparaîtra à la prochaine ouverture.
  }
}
