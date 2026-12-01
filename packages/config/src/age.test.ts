import { describe, expect, it } from 'vitest';
import { AGE_RULES } from './age';

describe('âges légaux (#750)', () => {
  it('inscription à 15 ans, achats à 18 ans, règles figées', () => {
    expect(AGE_RULES).toEqual({ minimumAge: 15, adultAge: 18 });
    expect(Object.isFrozen(AGE_RULES)).toBe(true);
  });
});
