import { z } from 'zod';

/**
 * Types de notification push (docs/specs/10-ux-ui.md, Exigences ; #758) : les trois de la spécification 10 (ordre
 * exécuté, navire arrivé, vote ouvert), plus liturgie désignée, échéance d'un prêt et présage. Chacun s'active ou se
 * coupe ; aucun ne part vers un compte sans appareil abonné. La base porte la même liste
 * (`notification_preferences_type`) : un type ajouté ici l'est aussi par une migration nouvelle, qui le pose coupé pour
 * les comptes ayant déjà un appareil abonné, dont le consentement ne le couvrait pas (spécification 10, #1295).
 */
export const NOTIFICATION_TYPES = [
  'order_executed',
  'ship_arrived',
  'vote_opened',
  'liturgy_assigned',
  'loan_due',
  'omen',
] as const;
export const notificationTypeSchema = z.enum(NOTIFICATION_TYPES);
export type NotificationType = z.infer<typeof notificationTypeSchema>;
export type NotificationPreferences = Record<NotificationType, boolean>;

/**
 * Préférences en vigueur d'un compte, d'après ses lignes : un type sans ligne est actif, l'abonnement d'un appareil
 * valant consentement explicite. Une ligne d'un type que ce contrat ne connaît pas est ignorée.
 */
export function effectivePreferences(
  rows: readonly { type: string; enabled: boolean }[],
): NotificationPreferences {
  const preferences = Object.fromEntries(
    NOTIFICATION_TYPES.map((type) => [type, true]),
  ) as NotificationPreferences;
  for (const row of rows) {
    const known = notificationTypeSchema.safeParse(row.type);
    if (known.success) preferences[known.data] = row.enabled;
  }
  return preferences;
}

const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/**
 * Octets d'un texte en base64url, sans remplissage ; `null` si le texte n'est pas dans sa forme canonique (caractère
 * hors de l'alphabet, longueur impossible, bits de remplissage non nuls) : un texte ne décrit qu'une suite d'octets.
 */
export function base64urlBytes(text: string): Uint8Array | null {
  if (text.length % 4 === 1) return null;
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of text) {
    const value = BASE64URL.indexOf(char);
    if (value < 0) return null;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
    buffer &= (1 << bits) - 1;
  }
  return buffer === 0 ? Uint8Array.from(bytes) : null;
}

/**
 * Clé d'un abonnement, telle que la donne `PushSubscription.toJSON()` : base64url d'un nombre exact d'octets. Un
 * remplissage `=` est accepté et retiré : la clé est gardée sans lui, comme la base l'exige.
 */
const pushKeySchema = (bytes: number, firstByte?: number) =>
  z
    .string()
    .max(128)
    .transform((text, ctx) => {
      const unpadded = text.replace(/={1,2}$/, '');
      const decoded = base64urlBytes(unpadded);
      if (decoded?.length !== bytes || (firstByte !== undefined && decoded[0] !== firstByte)) {
        ctx.addIssue({ code: 'custom', message: `Expected ${bytes} bytes in base64url.` });
        return z.NEVER;
      }
      return unpadded;
    });

/**
 * Point d'envoi d'un abonnement : une adresse `https` en caractères ASCII visibles, sans port ni compte, avec un
 * chemin, de 2 048 caractères au plus. L'API n'accepte en plus que les services push connus (`@oikos/config/push`).
 */
export const pushEndpointSchema = z
  .string()
  .max(2048)
  .regex(/^https:\/\/[A-Za-z0-9.-]+\/[\x21-\x7E]*$/);

/**
 * Forme canonique d'un point d'envoi (#1295), sous laquelle l'API le verrouille et le garde : l'adresse telle que la
 * sérialise le navigateur (`new URL(endpoint).href` : hôte en minuscules, segments `.` et `..` résolus), sans fragment,
 * que le service push ne reçoit jamais. Le reste est opaque : les échappements (`%2b` des adresses WNS) restent tels
 * quels. `null` si l'adresse ne se lit pas, ou si sa forme canonique sort de `pushEndpointSchema`.
 */
export function canonicalPushEndpoint(endpoint: string): string | null {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return null;
  }
  url.hash = '';
  return pushEndpointSchema.safeParse(url.href).success ? url.href : null;
}

/**
 * Commande `notifications.subscribe` (#758) : abonne l'appareil du compte, avec ce que donne le navigateur (point
 * d'envoi et clés) et un nom court de l'appareil que le client compose (navigateur et système, rien de plus). Un point
 * d'envoi déjà abonné par un autre compte lui est retiré : un appareil n'appartient qu'au dernier compte qui l'abonne.
 * Le journal n'en garde que la taille et l'empreinte ; ni la réponse ni les événements ne portent le point d'envoi.
 */
export const notificationsSubscribeInputSchema = z.strictObject({
  endpoint: pushEndpointSchema,
  keys: z.strictObject({ p256dh: pushKeySchema(65, 0x04), auth: pushKeySchema(16) }),
  device: z
    .string()
    .trim()
    .min(1)
    .max(64)
    // Ni caractère de contrôle, ni séparateur de ligne ou de paragraphe : la contrainte `push_subscriptions_device`
    // refuse les mêmes points de code (#1295).
    .regex(/^[^\p{Cc}\p{Zl}\p{Zp}]*$/u),
});
export type NotificationsSubscribeInput = z.input<typeof notificationsSubscribeInputSchema>;
export const notificationsSubscribeOutputSchema = z.object({ subscriptionId: z.uuid() });
export type NotificationsSubscribeOutput = z.infer<typeof notificationsSubscribeOutputSchema>;
export const NOTIFICATIONS_SUBSCRIBE_ERROR_CODES = ['PUSH_SERVICE_NOT_ALLOWED'] as const;

/** Commande `notifications.unsubscribe` (#758) : retire l'abonnement de cet appareil, s'il est au compte. */
export const notificationsUnsubscribeInputSchema = z.strictObject({ endpoint: pushEndpointSchema });
export type NotificationsUnsubscribeInput = z.infer<typeof notificationsUnsubscribeInputSchema>;
export const notificationsUnsubscribeOutputSchema = z.object({ removed: z.boolean() });
export type NotificationsUnsubscribeOutput = z.infer<typeof notificationsUnsubscribeOutputSchema>;
/** Aucun refus propre : un appareil déjà retiré, ou à un autre compte, rend `removed: false`. */
export const NOTIFICATIONS_UNSUBSCRIBE_ERROR_CODES = [] as const;

const preferenceChangesSchema = z
  .strictObject(
    Object.fromEntries(NOTIFICATION_TYPES.map((type) => [type, z.boolean().optional()])) as Record<
      NotificationType,
      z.ZodOptional<z.ZodBoolean>
    >,
  )
  .refine((changes) => Object.values(changes).some((value) => value !== undefined), {
    message: 'At least one notification type.',
  });
const allPreferencesSchema = z.strictObject(
  Object.fromEntries(NOTIFICATION_TYPES.map((type) => [type, z.boolean()])) as Record<
    NotificationType,
    z.ZodBoolean
  >,
);

/**
 * Commande `notifications.setPreferences` (#758) : active ou coupe un ou plusieurs types ; un type inconnu est refusé.
 * Rend les préférences en vigueur, tous types compris.
 */
export const notificationsSetPreferencesInputSchema = z.strictObject({
  preferences: preferenceChangesSchema,
});
export type NotificationsSetPreferencesInput = z.infer<
  typeof notificationsSetPreferencesInputSchema
>;
export const notificationsSetPreferencesOutputSchema = z.object({
  preferences: allPreferencesSchema,
});
export type NotificationsSetPreferencesOutput = z.infer<
  typeof notificationsSetPreferencesOutputSchema
>;
export const NOTIFICATIONS_SET_PREFERENCES_ERROR_CODES = [] as const;

/** Un appareil a été abonné au compte. */
export const pushSubscribedSchema = z.strictObject({
  type: z.literal('PushSubscribed'),
  payload: z.strictObject({ userId: z.uuid(), subscriptionId: z.uuid() }),
});

/**
 * Un abonnement a été retiré : par le compte (`unsubscribed`), parce que l'appareil a été abonné de nouveau, par ce
 * compte ou par un autre (`replaced`), parce que le compte a dépassé sa limite d'appareils (`evicted`), ou parce que le
 * service push l'a dit expiré à un envoi du moteur (`expired`, 404 ou 410, #759). `userId` est le compte qui le perd.
 */
export const pushUnsubscribedSchema = z.strictObject({
  type: z.literal('PushUnsubscribed'),
  payload: z.strictObject({
    userId: z.uuid(),
    subscriptionId: z.uuid(),
    reason: z.enum(['unsubscribed', 'replaced', 'evicted', 'expired']),
  }),
});

/** Les préférences d'un compte ont changé : les seuls types changés, avec leur nouvel état. */
export const notificationPreferencesSetSchema = z.strictObject({
  type: z.literal('NotificationPreferencesSet'),
  payload: z.strictObject({ userId: z.uuid(), preferences: preferenceChangesSchema }),
});
