import { LOCALES, NOTIFICATION_TYPES } from '@oikos/contracts';
import { describe, expect, it } from 'vitest';
import { composeGrouped, composePush } from './compose';
import en from './locales/en.json' with { type: 'json' };
import fr from './locales/fr.json' with { type: 'json' };

const NBSP = ' ';
const SAMPLES = {
  order_executed: { city: 'kalliste', good: 'wheat', side: 'sell', quantity: 1_200, price: 30 },
  ship_arrived: { city: 'elaia' },
  vote_opened: { kind: 'decree', city: 'ampelos' },
  liturgy_assigned: { city: 'halos', genre: 'trierarchy', due: 1_500 },
  loan_due: { outstanding: 501, days: 3 },
  omen: { days: 2 },
} as const;

describe('textes des envois push (#759)', () => {
  it('chaque type se compose dans chaque langue, sans variable restée en gabarit', () => {
    for (const locale of LOCALES)
      for (const type of NOTIFICATION_TYPES) {
        const { title, body } = composePush(locale, type, SAMPLES[type]);
        expect(title.length, `${locale}:${type}`).toBeGreaterThan(0);
        expect(body, `${locale}:${type}`).not.toMatch(/\{\{|\}\}|undefined|NaN/);
      }
  });

  it('dans la langue du compte, avec les noms de la chronique et les nombres de la langue', () => {
    expect(composePush('fr', 'order_executed', SAMPLES.order_executed)).toEqual({
      title: 'Ordre exécuté',
      body: `Blé${NBSP}: ${(1_200).toLocaleString('fr')} vendus à Kallistè, 30 oboles l'unité.`,
    });
    expect(composePush('en', 'order_executed', { ...SAMPLES.order_executed, side: 'buy' })).toEqual(
      {
        title: 'Order executed',
        body: 'Wheat: 1,200 bought in Kallistè at 30 obols each.',
      },
    );
    expect(composePush('fr', 'liturgy_assigned', SAMPLES.liturgy_assigned).body).toBe(
      `Votre maison est désignée pour la triérarchie de Halos${NBSP}: ${(1_500).toLocaleString('fr')} oboles.`,
    );
    expect(composePush('en', 'ship_arrived', SAMPLES.ship_arrived).body).toBe(
      'Your ship has docked in Elaia.',
    );
  });

  it('chaque vote ouvert a sa phrase ; un bien ou une cité sans nom sont dits par leur identifiant', () => {
    const bodies = ['decree', 'ostracism', 'election', 'hegemon'].map(
      (kind) => composePush('en', 'vote_opened', { kind, city: 'delphis' }).body,
    );
    expect(new Set(bodies).size).toBe(4);
    for (const body of bodies) expect(body).toContain('Delphis');
    expect(composePush('fr', 'vote_opened', { kind: 'hegemon', city: 'delphis' }).body).toBe(
      'Votre ligue élit son hégémon\u00a0: votez au nom de Delphis.',
    );
    expect(bodies[3]).toBe('Your league is electing its hegemon: vote on behalf of Delphis.');
    expect(
      composePush('fr', 'order_executed', {
        ...SAMPLES.order_executed,
        good: 'amber',
        city: 'atlantis',
      }).body,
    ).toMatch(/^amber\u00a0: .* à atlantis,/);
  });

  it('accorde le nombre : un jour, plusieurs jours, une ou plusieurs notifications regroupées', () => {
    expect(composePush('fr', 'loan_due', { outstanding: 10, days: 1 }).body).toContain('demain');
    expect(composePush('en', 'omen', { days: 1 }).body).toContain('tomorrow');
    expect(composePush('en', 'omen', { days: 4 }).body).toContain('in 4 days');
    expect(composeGrouped('fr', 7)).toEqual({
      title: 'OIKOS',
      body: '7 nouvelles notifications vous attendent.',
    });
    expect(composeGrouped('en', 1).body).toBe('1 new notification is waiting for you.');
  });

  it('aucune donnée personnelle dans un gabarit, et l’espace insécable française avant « : »', () => {
    const texts = [JSON.stringify(fr), JSON.stringify(en)].join(' ');
    for (const variable of texts.match(/\{\{\w+\}\}/g) ?? [])
      expect([
        '{{city}}',
        '{{good}}',
        '{{quantity}}',
        '{{price}}',
        '{{genre}}',
        '{{due}}',
        '{{count}}',
        '{{outstanding}}',
      ]).toContain(variable);
    expect(JSON.stringify(fr)).not.toMatch(/ [:;!?]/);
  });
});
