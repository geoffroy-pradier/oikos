import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  paymentNoticeSchema,
  type NoticeVerification,
  type PaymentNotice,
  type PaymentProvider,
} from './provider';

/** En-tête de la signature d'un avis du fournisseur factice. */
export const FAKE_SIGNATURE_HEADER = 'fake-payment-signature';
/**
 * Écart admis entre l'instant signé d'un avis et sa réception, en secondes : au-delà, un avis capturé ne se rejoue
 * plus. Réglage technique du protocole, pas une valeur d'équilibrage.
 */
export const FAKE_SIGNATURE_TOLERANCE_SECONDS = 300;
/** Longueur minimale du secret de signature (`PAYMENT_FAKE_SECRET`). */
export const FAKE_SECRET_MIN_LENGTH = 32;

export interface FakeProviderSettings {
  /** Secret de signature des avis, tiré de l'environnement ; jamais versionné. */
  secret: string;
  /** Adresse publique de l'API, qui sert la page de paiement locale. */
  publicUrl: string;
  /**
   * Remise d'un avis à la route d'avis de l'API, comme le ferait le fournisseur (`fetch` hors des tests). Sans elle, le
   * factice n'envoie de lui-même aucun avis : un test remet ses avis à la main.
   */
  deliver?: (
    url: string,
    init: { method: 'POST'; headers: Record<string, string>; body: string },
  ) => Promise<unknown>;
}

/** Fournisseur factice : sa page de paiement est servie par l'API elle-même, qui lui fait signer l'avis. */
export interface FakePaymentProvider extends PaymentProvider {
  readonly name: 'fake';
  /** Corps et signature d'un avis, signé à l'instant donné. */
  signNotice(notice: PaymentNotice, now: Date): { body: string; signature: string };
}

/** Vrai pour le fournisseur factice, le seul dont l'API sert elle-même la page de paiement. */
export const isFakeProvider = (provider: PaymentProvider): provider is FakePaymentProvider =>
  provider.name === 'fake' && 'signNotice' in provider;

const SIGNATURE = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/;
const hmac = (secret: string, seconds: string, body: string) =>
  createHmac('sha256', secret).update(`${seconds}.${body}`).digest();

/**
 * Fournisseur de paiement factice (ADR 0015) : une page locale et des avis signés par HMAC-SHA256 de l'instant et du
 * corps, sur le modèle des fournisseurs réels. Aucun argent ne circule : il ne sert qu'en local et en test.
 */
export function createFakeProvider({
  secret,
  publicUrl,
  deliver,
}: FakeProviderSettings): FakePaymentProvider {
  if (secret.length < FAKE_SECRET_MIN_LENGTH)
    throw new Error(
      `The fake payment secret must have at least ${FAKE_SECRET_MIN_LENGTH} characters`,
    );
  const base = new URL(publicUrl);
  /** Commandes déjà remboursées par ce fournisseur, le temps du processus. */
  const refunded = new Set<string>();
  const signNotice = (notice: PaymentNotice, now: Date) => {
    const body = JSON.stringify(notice);
    const seconds = String(Math.floor(now.getTime() / 1000));
    return { body, signature: `t=${seconds},v1=${hmac(secret, seconds, body).toString('hex')}` };
  };
  return {
    name: 'fake',
    signatureHeader: FAKE_SIGNATURE_HEADER,
    async checkoutUrl({ orderId, amountCents }) {
      const url = new URL(`/api/payments/fake/checkout/${encodeURIComponent(orderId)}`, base);
      url.searchParams.set('amountCents', String(amountCents));
      return url.toString();
    },
    // Le fournisseur factice n'envoie jamais de renouvellement de lui-même : rien à arrêter.
    async cancelSubscription() {},
    // Le remboursement est accepté aussitôt ; son avis part après coup, sans que la demande l'attende (#754).
    async refundOrder({ orderId, amountCents }) {
      // Idempotent par commande : une demande répétée ne rembourse pas deux fois, et n'envoie pas d'autre avis.
      if (!deliver || refunded.has(orderId)) return;
      refunded.add(orderId);
      const notice: PaymentNotice = {
        id: `evt_${randomUUID()}`,
        kind: 'payment.refunded',
        orderId,
        amountCents,
        currency: 'EUR',
      };
      const { body, signature } = signNotice(notice, new Date());
      const url = new URL('/api/payments/fake/notices', base).toString();
      const headers = { 'content-type': 'application/json', [FAKE_SIGNATURE_HEADER]: signature };
      setTimeout(() => {
        deliver(url, { method: 'POST', headers, body }).catch((error: unknown) =>
          console.error('Fake payment provider: refund notice not delivered', error),
        );
      }, 0);
    },
    signNotice,
    verifyNotice(body, signature, now): NoticeVerification {
      const match = SIGNATURE.exec(signature ?? '');
      if (!match) return { ok: false, reason: 'bad_signature' };
      const [, seconds = '', hex = ''] = match;
      if (Math.abs(now.getTime() / 1000 - Number(seconds)) > FAKE_SIGNATURE_TOLERANCE_SECONDS)
        return { ok: false, reason: 'bad_signature' };
      // Comparaison en temps constant : la durée ne dit pas combien d'octets sont justes.
      if (!timingSafeEqual(hmac(secret, seconds, body), Buffer.from(hex, 'hex')))
        return { ok: false, reason: 'bad_signature' };
      let parsed: unknown;
      try {
        parsed = JSON.parse(body);
      } catch {
        return { ok: false, reason: 'malformed' };
      }
      const notice = paymentNoticeSchema.safeParse(parsed);
      return notice.success
        ? { ok: true, notice: notice.data }
        : { ok: false, reason: 'malformed' };
    },
  };
}

/**
 * Fournisseur tiré de l'environnement (`.env.example`) : aucun sans `PAYMENT_PROVIDER` (la boutique est fermée), le
 * factice avec `PAYMENT_PROVIDER=fake`, son secret `PAYMENT_FAKE_SECRET` et l'adresse publique `PAYMENT_PUBLIC_URL`.
 * Le factice donne des droits sans paiement : il est refusé en production.
 */
export function paymentProviderFromEnv(
  env: Record<string, string | undefined>,
): FakePaymentProvider | null {
  const name = env['PAYMENT_PROVIDER'] ?? '';
  if (name === '') return null;
  if (name !== 'fake') throw new Error(`Unknown PAYMENT_PROVIDER: ${name}`);
  if (env['NODE_ENV'] === 'production')
    throw new Error(
      'PAYMENT_PROVIDER=fake grants entitlements without payment: refused in production',
    );
  return createFakeProvider({
    secret: env['PAYMENT_FAKE_SECRET'] ?? '',
    publicUrl: env['PAYMENT_PUBLIC_URL'] || 'http://127.0.0.1:8787',
    deliver: (url, init) => fetch(url, init),
  });
}
