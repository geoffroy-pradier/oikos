import { z } from 'zod';

/** Écrans où le bandeau d'accueil envoie le joueur : leur chemin est dans le client. */
export const ONBOARDING_SCREENS = ['sites', 'agora'] as const;

/**
 * Condition d'une étape, lue dans les vues du joueur (aucune écriture, aucune vue nouvelle) :
 * - `sitesAtLeast` : `my_sites` compte au moins `count` sites (le premier est offert à la fondation) ;
 * - `goodsHeld` : `my_inventories` a une ligne, c'est-à-dire qu'un bien est déjà entré en stock ;
 * - `saleMade` : un ordre de vente de `my_orders` a déjà été servi, en tout ou en partie.
 */
const conditionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('sitesAtLeast'), count: z.number().int().min(1).max(20) }),
  z.strictObject({ kind: z.literal('goodsHeld') }),
  z.strictObject({ kind: z.literal('saleMade') }),
]);
export type OnboardingCondition = z.infer<typeof conditionSchema>;

export const onboardingSchema = z.strictObject({
  /** Durée annoncée au joueur, en minutes : une promesse de rythme, jamais un délai (le bandeau ne s'éteint pas seul). */
  minutes: z.number().int().min(1).max(120),
  /** Une étape par geste, dans l'ordre. Le texte de chacune est `onboarding.steps.<id>` dans les traductions. */
  steps: z
    .array(
      z.strictObject({
        id: z.string().regex(/^[a-zA-Z]+$/),
        screen: z.enum(ONBOARDING_SCREENS),
        condition: conditionSchema,
      }),
    )
    .min(1)
    .refine((steps) => new Set(steps.map((step) => step.id)).size === steps.length, {
      message: 'Identifiants d’étape distincts',
    }),
});
export type OnboardingSettings = z.infer<typeof onboardingSchema>;
export type OnboardingStep = OnboardingSettings['steps'][number];

/**
 * Accueil guidé (docs/specs/10-ux-ui.md, Exigences ; #1473) : quinze minutes jusqu'à une première vente. Réglage du
 * client, hors équilibrage : il ne change aucun chiffre du jeu.
 */
export const ONBOARDING: Readonly<OnboardingSettings> = Object.freeze(
  onboardingSchema.parse({
    minutes: 15,
    steps: [
      { id: 'acquireSite', screen: 'sites', condition: { kind: 'sitesAtLeast', count: 2 } },
      { id: 'harvest', screen: 'sites', condition: { kind: 'goodsHeld' } },
      { id: 'sell', screen: 'agora', condition: { kind: 'saleMade' } },
    ],
  }),
);
