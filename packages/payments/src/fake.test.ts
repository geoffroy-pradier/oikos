import { createHmac, randomBytes } from 'node:crypto';
import { translationGaps } from '@oikos/contracts';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import {
  FAKE_PAGE_TEXTS,
  FAKE_SIGNATURE_HEADER,
  FAKE_SIGNATURE_TOLERANCE_SECONDS,
  createFakeProvider,
  fakeCheckoutPage,
  fakeResultPage,
  isFakeProvider,
  pageLocale,
  paymentProviderFromEnv,
  type PaymentNotice,
} from './index';

// Le secret est tiré à chaque exécution : aucun secret n'est versionné.
const secret = randomBytes(32).toString('hex');
const provider = createFakeProvider({ secret, publicUrl: 'http://127.0.0.1:8787' });
const now = new Date('2026-12-02T10:00:00Z');
const notice: PaymentNotice = {
  id: 'evt_751',
  kind: 'payment.succeeded',
  orderId: '01900000-0000-7000-8000-000000000751',
  amountCents: 499,
  currency: 'EUR',
};
const at = (seconds: number) => new Date(now.getTime() + seconds * 1000);

describe('fournisseur factice (ADR 0015, #751)', () => {
  it('ouvre une page locale pour la commande, au montant de la commande', async () => {
    const url = await provider.checkoutUrl({
      orderId: notice.orderId,
      offerId: 'patron_month',
      amountCents: 499,
    });
    expect(url).toBe(
      `http://127.0.0.1:8787/api/payments/fake/checkout/${notice.orderId}?amountCents=499`,
    );
  });

  it('un avis signé se vérifie, à l’instant signé comme aux bornes de la tolérance', () => {
    const { body, signature } = provider.signNotice(notice, now);
    for (const seconds of [0, FAKE_SIGNATURE_TOLERANCE_SECONDS, -FAKE_SIGNATURE_TOLERANCE_SECONDS])
      expect(provider.verifyNotice(body, signature, at(seconds))).toEqual({ ok: true, notice });
  });

  it('vérifie aussi les avis de renouvellement (#752) et de remboursement (#754), et aucune autre nature', () => {
    for (const kind of ['renewal.succeeded', 'renewal.failed', 'payment.refunded'] as const) {
      const renewal = { ...notice, kind };
      const { body, signature } = provider.signNotice(renewal, now);
      expect(provider.verifyNotice(body, signature, now)).toEqual({ ok: true, notice: renewal });
    }
    const dispute = JSON.stringify({ ...notice, kind: 'payment.disputed' });
    const { signature } = provider.signNotice(JSON.parse(dispute) as PaymentNotice, now);
    expect(provider.verifyNotice(dispute, signature, now)).toEqual({
      ok: false,
      reason: 'malformed',
    });
  });

  it('refuse un avis périmé, sans signature, mal formée ou signée d’un autre secret', () => {
    const { body, signature } = provider.signNotice(notice, now);
    const refused = { ok: false, reason: 'bad_signature' };
    expect(
      provider.verifyNotice(body, signature, at(FAKE_SIGNATURE_TOLERANCE_SECONDS + 1)),
    ).toEqual(refused);
    // Hexadécimal en majuscules : la signature exacte attendue est en minuscules.
    const upper = signature.replace(/v1=(\w+)$/, (_, hex: string) => `v1=${hex.toUpperCase()}`);
    expect(upper).not.toBe(signature);
    for (const bad of [undefined, '', 'v1=00', upper, `${signature},v0=ab`])
      expect(provider.verifyNotice(body, bad, now)).toEqual(refused);
    const other = createFakeProvider({ secret: `${secret}x`, publicUrl: 'http://127.0.0.1:8787' });
    expect(provider.verifyNotice(body, other.signNotice(notice, now).signature, now)).toEqual(
      refused,
    );
  });

  it('refuse tout corps modifié après signature, d’un octet ou d’un montant', () => {
    const { body, signature } = provider.signNotice(notice, now);
    const forged = JSON.stringify({ ...notice, amountCents: 1 });
    expect(provider.verifyNotice(forged, signature, now)).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
    fc.assert(
      fc.property(fc.nat({ max: body.length - 1 }), fc.integer({ min: 1, max: 255 }), (i, d) => {
        const bytes = Buffer.from(body);
        bytes[i] = ((bytes[i] ?? 0) + d) % 256;
        return provider.verifyNotice(bytes.toString('latin1'), signature, now).ok === false;
      }),
    );
  });

  it('un avis bien signé mais illisible est refusé comme tel', () => {
    const usd = JSON.stringify({ ...notice, currency: 'USD' });
    for (const body of ['not json', usd, JSON.stringify({ ...notice, extra: 1 })])
      expect(provider.verifyNotice(body, signBody(body), now)).toEqual({
        ok: false,
        reason: 'malformed',
      });
  });

  it('un remboursement accepté envoie après coup son avis signé, sans que la demande l’attende (#754)', async () => {
    const deliver = vi.fn(() => Promise.resolve());
    const sending = createFakeProvider({ secret, publicUrl: 'http://127.0.0.1:8787', deliver });
    await sending.refundOrder({ orderId: notice.orderId, amountCents: 499 });
    expect(deliver).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(deliver).toHaveBeenCalledOnce());
    const [url, init] = deliver.mock.calls[0] as unknown as [
      string,
      { headers: Record<string, string>; body: string },
    ];
    expect(url).toBe('http://127.0.0.1:8787/api/payments/fake/notices');
    const verified = provider.verifyNotice(
      init.body,
      init.headers[FAKE_SIGNATURE_HEADER],
      new Date(),
    );
    expect(verified).toMatchObject({
      ok: true,
      notice: {
        kind: 'payment.refunded',
        orderId: notice.orderId,
        amountCents: 499,
        currency: 'EUR',
      },
    });
    // Une demande répétée pour la même commande ne rembourse pas deux fois : aucun autre avis.
    await sending.refundOrder({ orderId: notice.orderId, amountCents: 499 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(deliver).toHaveBeenCalledOnce();
    // Sans remise, le factice des tests n'envoie rien.
    await expect(
      provider.refundOrder({ orderId: notice.orderId, amountCents: 499 }),
    ).resolves.toBeUndefined();
  });

  it('secret trop court refusé ; tiré de l’environnement, jamais en production', () => {
    expect(() => createFakeProvider({ secret: 'short', publicUrl: 'http://x.test' })).toThrow();
    expect(paymentProviderFromEnv({})).toBeNull();
    expect(paymentProviderFromEnv({ PAYMENT_PROVIDER: '' })).toBeNull();
    expect(
      paymentProviderFromEnv({ PAYMENT_PROVIDER: 'fake', PAYMENT_FAKE_SECRET: secret })?.name,
    ).toBe('fake');
    expect(() => paymentProviderFromEnv({ PAYMENT_PROVIDER: 'fake' })).toThrow();
    expect(() => paymentProviderFromEnv({ PAYMENT_PROVIDER: 'stripe' })).toThrow();
    expect(() =>
      paymentProviderFromEnv({
        PAYMENT_PROVIDER: 'fake',
        PAYMENT_FAKE_SECRET: secret,
        NODE_ENV: 'production',
      }),
    ).toThrow(/production/);
  });

  it('page en français et en anglais, mêmes textes, montant affiché en euros', () => {
    expect(translationGaps(FAKE_PAGE_TEXTS)).toEqual([]);
    expect(pageLocale('en-GB,en;q=0.9')).toBe('en');
    expect(pageLocale('fr-FR,en;q=0.5')).toBe('fr');
    expect(pageLocale(undefined)).toBe('fr');
    expect(fakeCheckoutPage('fr', 499)).toContain('4,99');
    expect(fakeCheckoutPage('en', 499)).toContain('€4.99');
    // Mentions de vente et de rétractation avant le paiement, dans les deux langues (#754).
    expect(fakeCheckoutPage('fr', 499)).toContain('perdre votre droit de rétractation de 14 jours');
    expect(fakeCheckoutPage('en', 499)).toContain('lose your 14-day right of withdrawal');
    for (const locale of ['fr', 'en'] as const) {
      const html = fakeCheckoutPage(locale, 499);
      const shown = html.indexOf(FAKE_PAGE_TEXTS[locale].withdrawal.slice(0, 20));
      expect([shown > 0, shown < html.indexOf('<form')]).toEqual([true, true]);
    }
    expect(fakeResultPage('en', 'paid')).toContain(FAKE_PAGE_TEXTS.en.paid);
    expect(isFakeProvider(provider)).toBe(true);
  });
});

/** Signe un corps brut quelconque avec le secret du test, comme le ferait le fournisseur. */
function signBody(body: string): string {
  const seconds = Math.floor(now.getTime() / 1000);
  return `t=${seconds},v1=${createHmac('sha256', secret).update(`${seconds}.${body}`).digest('hex')}`;
}
