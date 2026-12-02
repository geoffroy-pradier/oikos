import type { Locale, NotificationType } from '@oikos/contracts';
import chronicleEn from '../chronicle/locales/en.json' with { type: 'json' };
import chronicleFr from '../chronicle/locales/fr.json' with { type: 'json' };
import en from './locales/en.json' with { type: 'json' };
import fr from './locales/fr.json' with { type: 'json' };

/**
 * Textes d'un envoi push (#759), dans la langue du compte : un titre et une phrase, composés par gabarits à partir des
 * seules variables de la notification. Les noms des cités et des biens sont ceux de la chronique ; un nom absent est dit
 * par son identifiant. Aucun modèle de langage : ces textes sont ceux que le joueur lit.
 */
export interface PushText {
  title: string;
  body: string;
}

const TEXTS: Record<Locale, typeof fr> = { fr, en };
const NAMES: Record<Locale, { cities: Record<string, string>; goods: Record<string, string> }> = {
  fr: chronicleFr,
  en: chronicleEn,
};

function render(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`Missing push variable ${name}`);
    return value;
  });
}

/** Le gabarit `_one` ou `_other` d'un groupe, selon les règles de pluriel de la langue. */
const plural = (locale: Locale, group: { body_one: string; body_other: string }, count: number) =>
  new Intl.PluralRules(locale).select(count) === 'one' ? group.body_one : group.body_other;

export function composePush(
  locale: Locale,
  type: NotificationType,
  params: Record<string, unknown>,
): PushText {
  const texts = TEXTS[locale];
  const number = (key: string) => new Intl.NumberFormat(locale).format(Number(params[key]));
  const text = (key: string) => String(params[key] ?? '');
  const city = NAMES[locale].cities[text('city')] ?? text('city');
  switch (type) {
    case 'order_executed': {
      const good = NAMES[locale].goods[text('good')] ?? text('good');
      const template =
        text('side') === 'buy' ? texts.order_executed.buy : texts.order_executed.sell;
      return {
        title: texts.order_executed.title,
        body: render(template, {
          good,
          city,
          quantity: number('quantity'),
          price: number('price'),
        }),
      };
    }
    case 'ship_arrived':
      return { title: texts.ship_arrived.title, body: render(texts.ship_arrived.body, { city }) };
    case 'vote_opened': {
      const kind = text('kind') as 'decree' | 'ostracism' | 'election' | 'hegemon';
      return { title: texts.vote_opened.title, body: render(texts.vote_opened[kind], { city }) };
    }
    case 'liturgy_assigned': {
      const genres: Record<string, string> = texts.liturgy_assigned.genres;
      const genre = genres[text('genre')] ?? text('genre');
      return {
        title: texts.liturgy_assigned.title,
        body: render(texts.liturgy_assigned.body, { genre, city, due: number('due') }),
      };
    }
    case 'loan_due':
      return {
        title: texts.loan_due.title,
        body: render(plural(locale, texts.loan_due, Number(params['days'])), {
          count: number('days'),
          outstanding: number('outstanding'),
        }),
      };
    case 'omen':
      return {
        title: texts.omen.title,
        body: render(plural(locale, texts.omen, Number(params['days'])), { count: number('days') }),
      };
  }
}

/** Envoi regroupé : le nombre de notifications qu'il remplace, au-delà de `notifications.maxPerHour`. */
export function composeGrouped(locale: Locale, count: number): PushText {
  const texts = TEXTS[locale].grouped;
  return {
    title: texts.title,
    body: render(plural(locale, texts, count), {
      count: new Intl.NumberFormat(locale).format(count),
    }),
  };
}
