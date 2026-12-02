import { createHmac, timingSafeEqual } from 'node:crypto';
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
}: FakeProviderSettings): FakePaymentProvider {
  if (secret.length < FAKE_SECRET_MIN_LENGTH)
    throw new Error(
      `The fake payment secret must have at least ${FAKE_SECRET_MIN_LENGTH} characters`,
    );
  const base = new URL(publicUrl);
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
    // Le fournisseur factice accepte tout remboursement ; il n'en envoie pas encore l'avis de lui-même.
    async refundOrder() {},
    signNotice(notice, now) {
      const body = JSON.stringify(notice);
      const seconds = String(Math.floor(now.getTime() / 1000));
      return { body, signature: `t=${seconds},v1=${hmac(secret, seconds, body).toString('hex')}` };
    },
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
  });
}
