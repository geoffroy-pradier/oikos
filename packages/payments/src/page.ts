import en from './locales/en.json' with { type: 'json' };
import fr from './locales/fr.json' with { type: 'json' };

/** Textes de la page de paiement factice, en français et en anglais (règle 7). */
export const FAKE_PAGE_TEXTS = { fr, en } as const;
export type PageLocale = keyof typeof FAKE_PAGE_TEXTS;

/** Langue de la page : l'anglais si le navigateur le préfère, le français sinon. */
export const pageLocale = (acceptLanguage: string | undefined): PageLocale =>
  /^\s*en\b/i.test(acceptLanguage ?? '') ? 'en' : 'fr';

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const page = (locale: PageLocale, body: string) =>
  `<!doctype html><html lang="${locale}"><head><meta charset="utf-8">` +
  `<meta name="viewport" content="width=device-width, initial-scale=1">` +
  `<title>${escape(FAKE_PAGE_TEXTS[locale].title)}</title></head>` +
  `<body><main><h1>${escape(FAKE_PAGE_TEXTS[locale].title)}</h1>` +
  `<p>${escape(FAKE_PAGE_TEXTS[locale].warning)}</p>${body}</main></body></html>`;

/**
 * Page de paiement d'une commande : son montant, les mentions de vente et de rétractation (#754, en attente de la
 * relecture d'un juriste), et deux boutons qui envoient l'issue au même chemin.
 */
export function fakeCheckoutPage(locale: PageLocale, amountCents: number): string {
  const texts = FAKE_PAGE_TEXTS[locale];
  // Affichage seul : le montant reste en centimes entiers partout ailleurs.
  const amount = new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' }).format(
    amountCents / 100,
  );
  return page(
    locale,
    `<p>${escape(texts.amount.replace('{{amount}}', amount))}</p>` +
      `<p>${escape(texts.terms)}</p><p>${escape(texts.withdrawal)}</p>` +
      `<form method="post"><input type="hidden" name="amountCents" value="${amountCents}">` +
      `<button name="outcome" value="succeeded">${escape(texts.pay)}</button> ` +
      `<button name="outcome" value="failed">${escape(texts.refuse)}</button></form>`,
  );
}

/** Page rendue après l'envoi de l'avis : payée, refusée, ou avis non accepté. */
export function fakeResultPage(locale: PageLocale, outcome: 'paid' | 'failed' | 'error'): string {
  return page(locale, `<p role="status">${escape(FAKE_PAGE_TEXTS[locale][outcome])}</p>`);
}
