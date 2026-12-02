import { describe, expect, it } from 'vitest';
import { DEFAULT_NOTIFICATIONS, INITIAL_CONFIG, validateConfig, type GameConfig } from './index';

const initial = () => structuredClone(INITIAL_CONFIG) as Partial<GameConfig>;
const errors = (notifications: Partial<GameConfig['notifications']>) => {
  const config = initial();
  const result = validateConfig({
    ...config,
    notifications: { ...DEFAULT_NOTIFICATIONS, ...notifications },
  });
  return result.ok ? [] : result.errors;
};

describe('notifications (#759)', () => {
  it('une version publiée avant l’envoi reste lisible, avec les valeurs figées', () => {
    const older = initial();
    delete older.notifications;
    const result = validateConfig(older);
    if (!result.ok) throw new Error(result.errors.join('\n'));
    expect(result.config.notifications).toEqual({
      maxPerHour: 6,
      maxAttempts: 5,
      retrySeconds: 60,
      ttlSeconds: 86_400,
      gapSeconds: 900,
      loanDueDays: 3,
      retentionDays: 30,
      batchSize: 500,
    });
    expect(Object.isFrozen(DEFAULT_NOTIFICATIONS)).toBe(true);
  });

  it('la configuration initiale la porte explicitement', () => {
    const result = validateConfig(INITIAL_CONFIG);
    if (!result.ok) throw new Error(result.errors.join('\n'));
    expect((INITIAL_CONFIG as Partial<GameConfig>).notifications).toEqual(
      result.config.notifications,
    );
  });

  it('chaque réglage a ses bornes, et chaque écart est nommé', () => {
    const valid: Partial<GameConfig['notifications']>[] = [
      { maxPerHour: 1 },
      { maxPerHour: 60 },
      { maxAttempts: 1 },
      { maxAttempts: 20 },
      { retrySeconds: 30 },
      { retrySeconds: 3_600 },
      { ttlSeconds: 60 },
      { ttlSeconds: 2_419_200 },
      { gapSeconds: 600 },
      { gapSeconds: 86_400 },
      { loanDueDays: 1 },
      { loanDueDays: 30 },
      { retentionDays: 2 },
      { retentionDays: 365 },
      { batchSize: 10 },
      { batchSize: 10_000 },
    ];
    expect(valid.map(errors)).toEqual(valid.map(() => []));
    const wrong: [Partial<GameConfig['notifications']>, string][] = [
      [{ maxPerHour: 0 }, 'maxPerHour'],
      [{ maxPerHour: 61 }, 'maxPerHour'],
      [{ maxPerHour: 1.5 }, 'maxPerHour'],
      [{ maxAttempts: 0 }, 'maxAttempts'],
      [{ maxAttempts: 21 }, 'maxAttempts'],
      [{ retrySeconds: 29 }, 'retrySeconds'],
      [{ retrySeconds: 3_601 }, 'retrySeconds'],
      [{ ttlSeconds: 0 }, 'ttlSeconds'],
      [{ ttlSeconds: 59 }, 'ttlSeconds'],
      [{ ttlSeconds: 2_419_201 }, 'ttlSeconds'],
      [{ gapSeconds: 599 }, 'gapSeconds'],
      [{ gapSeconds: 86_401 }, 'gapSeconds'],
      [{ loanDueDays: 0 }, 'loanDueDays'],
      [{ loanDueDays: 31 }, 'loanDueDays'],
      [{ retentionDays: 1 }, 'retentionDays'],
      [{ retentionDays: 366 }, 'retentionDays'],
      [{ batchSize: 9 }, 'batchSize'],
      [{ batchSize: 10_001 }, 'batchSize'],
    ];
    for (const [value, key] of wrong)
      expect(errors(value)).toEqual([
        expect.stringMatching(new RegExp(`^notifications\\.${key}: `)),
      ]);
    expect(errors({ extra: 1 } as Partial<GameConfig['notifications']>)).not.toEqual([]);
  });
});
