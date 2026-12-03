import { describe, expect, it } from 'vitest';
import type { CommandContext } from '../registry';
import { TEST_CONFIG } from '../test-config';
import { accountCorrectBirth, accountDeclareBirth } from './account-birth';

// Une naissance postérieure au mois en cours, au fuseau du jeu (Europe/Paris), est refusée avant toute lecture (#750).
const CONTINUED = new Error('continued past the date check');
const trx = new Proxy(
  {},
  {
    get: () => {
      throw CONTINUED;
    },
  },
) as CommandContext['trx'];
const context = (instant: string): CommandContext => ({
  trx,
  userId: '00000000-0000-4000-8000-000000000750',
  emit: () => undefined,
  config: TEST_CONFIG.config,
  now: new Date(instant),
  configAt: async () => TEST_CONFIG.config,
  adminRole: null,
  settings: {} as CommandContext['settings'],
});
const at = (instant: string) =>
  accountCorrectBirth.handler(context(instant), { birth: { year: 2026, month: 4 } });
const declaring = (instant: string, birth: { year: number; month: number }) =>
  accountDeclareBirth.handler(context(instant), { birth });

describe('account.correctBirth : mois en cours au fuseau du jeu (#750)', () => {
  it('avril 2026 est dans l’avenir le 31 mars à 23 h 30 à Paris (21 h 30 UTC)', async () => {
    expect(await at('2026-03-31T21:30:00Z')).toMatchObject({ error: { code: 'BIRTH_IN_FUTURE' } });
  });
  it('mais plus le 1er avril à 0 h 30 à Paris, encore le 31 mars en UTC (22 h 30)', async () => {
    await expect(at('2026-03-31T22:30:00Z')).rejects.toBe(CONTINUED);
  });
});

// Déclaration hors de la fondation (#1319) : mêmes bornes qu'à la fondation, au fuseau du jeu, avant toute lecture.
describe('account.declareBirth : âge et mois en cours au fuseau du jeu (#1319)', () => {
  it('avril 2026 est dans l’avenir le 31 mars à 23 h 30 à Paris, plus le 1er avril à 0 h 30 (trop jeune alors)', async () => {
    expect(await declaring('2026-03-31T21:30:00Z', { year: 2026, month: 4 })).toMatchObject({
      error: { code: 'BIRTH_IN_FUTURE' },
    });
    expect(await declaring('2026-03-31T22:30:00Z', { year: 2026, month: 4 })).toMatchObject({
      error: { code: 'TOO_YOUNG' },
    });
  });
  it('né en mars 2011 : trop jeune le 31 mars 2026 à 23 h 30 à Paris, quinze ans révolus à 0 h 30 le 1er avril', async () => {
    expect(await declaring('2026-03-31T21:30:00Z', { year: 2011, month: 3 })).toMatchObject({
      error: { code: 'TOO_YOUNG' },
    });
    await expect(declaring('2026-03-31T22:30:00Z', { year: 2011, month: 3 })).rejects.toBe(
      CONTINUED,
    );
  });
});
