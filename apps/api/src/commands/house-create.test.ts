import { describe, expect, it } from 'vitest';
import type { CommandContext } from '../registry';
import { TEST_CONFIG } from '../test-config';
import { houseCreate } from './house-create';

// L'âge se compte au jour de la commande dans le fuseau du jeu (Europe/Paris), pas en UTC (#750). Le gestionnaire est
// appelé seul : toute lecture de la base lève `CONTINUED`, preuve que la commande a passé le contrôle de l'âge.
const CONTINUED = new Error('continued past the age check');
const trx = new Proxy(
  {},
  {
    get: () => {
      throw CONTINUED;
    },
  },
) as CommandContext['trx'];
const at = (instant: string) =>
  houseCreate.handler(
    {
      trx,
      userId: '00000000-0000-4000-8000-000000000750',
      emit: () => undefined,
      config: TEST_CONFIG.config,
      now: new Date(instant),
      configAt: async () => TEST_CONFIG.config,
      adminRole: null,
      settings: {} as CommandContext['settings'],
    },
    {
      cityId: '01900000-0000-7000-8000-000000000101',
      name: 'Alcméonides',
      blazon: { shape: 'hoplon', tincture: 'aegean', emblem: 'owl' },
      birth: { year: 2011, month: 3 },
    },
  );

describe('house.create : âge au fuseau du jeu (#750)', () => {
  it('né en mars 2011 : trop jeune le 31 mars 2026 à 23 h 30 à Paris (21 h 30 UTC)', async () => {
    expect(await at('2026-03-31T21:30:00Z')).toMatchObject({
      ok: false,
      error: { code: 'TOO_YOUNG' },
    });
  });

  it('quinze ans le 1er avril à 0 h 30 à Paris, quand il est encore le 31 mars en UTC (22 h 30)', async () => {
    await expect(at('2026-03-31T22:30:00Z')).rejects.toBe(CONTINUED);
  });
});
