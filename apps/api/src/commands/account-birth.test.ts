import { describe, expect, it } from 'vitest';
import type { CommandContext } from '../registry';
import { TEST_CONFIG } from '../test-config';
import { accountCorrectBirth } from './account-birth';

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
const at = (instant: string) =>
  accountCorrectBirth.handler(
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
    { birth: { year: 2026, month: 4 } },
  );

describe('account.correctBirth : mois en cours au fuseau du jeu (#750)', () => {
  it('avril 2026 est dans l’avenir le 31 mars à 23 h 30 à Paris (21 h 30 UTC)', async () => {
    expect(await at('2026-03-31T21:30:00Z')).toMatchObject({ error: { code: 'BIRTH_IN_FUTURE' } });
  });
  it('mais plus le 1er avril à 0 h 30 à Paris, encore le 31 mars en UTC (22 h 30)', async () => {
    await expect(at('2026-03-31T22:30:00Z')).rejects.toBe(CONTINUED);
  });
});
