import { afterAll, describe, expect, it } from 'vitest';
import { code } from './city-decree.integration-fixtures';
import { scene } from './conflict.integration-fixtures';
import { db, owner } from './voyage.integration-fixtures';

// Galère engagée dans un conflit au départ d'un voyage (6.5, 4.6, #742), contre Supabase local.
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

describe('voyage.depart et galères engagées (#742)', () => {
  it('une galère engagée ne part pas avant la fin du conflit, ni en tête ni en escorte (SHIP_ENGAGED)', async () => {
    const { galley, buy, alice, sail, end, engage, state } = await scene();
    const free = await buy(alice.user);
    const coaster = await buy(alice.user, 'coaster');
    await engage(galley);
    const before = await state();
    expect(code(await sail(galley))).toBe('SHIP_ENGAGED');
    expect(code(await sail(coaster, [free, galley]))).toBe('SHIP_ENGAGED');
    expect(await state()).toEqual(before);
    // Une autre galère de la maison, libre, escorte le caboteur.
    expect(code(await sail(coaster, [free]))).toBe('ok');
    await end();
    expect(code(await sail(galley))).toBe('ok');
  });
});
