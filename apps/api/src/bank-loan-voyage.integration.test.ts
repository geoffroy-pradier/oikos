import { ensureInitialConfig, INITIAL_CONFIG } from '@oikos/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accept,
  BOTTOMRY_TERMS,
  codeOf,
  newBank,
  offer,
  RULES,
  statusOf,
  vaultOf,
  voyageOf,
} from './bank-loan.integration-fixtures';
import { appWithConfig, db, ELAIA, newShipowner, owner } from './voyage.integration-fixtures';

// Offres de prêt maritime (#731), contre Supabase local : la garantie est un voyage, que seul le départ accepte.
beforeAll(() => ensureInitialConfig(db, INITIAL_CONFIG));
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

describe('bank.offerLoan à garantie voyage', () => {
  it('nomme un navire de l’emprunteur et une route de la configuration ; l’acceptation passe par le départ', async () => {
    const bank = await newBank();
    const player = await newShipowner();
    const stranger = await newShipowner();
    const made = await offer(bank.user, player.houseId, {
      ...BOTTOMRY_TERMS,
      collateral: voyageOf(player),
    });
    expect(made.status).toBe(200);
    expect(made.body.data).toMatchObject({
      ...BOTTOMRY_TERMS,
      interest: 10,
      collateral: voyageOf(player),
    });
    const noRoute = appWithConfig((config) => ({
      ...config,
      banks: RULES,
      ships: {
        ...config.ships,
        routes: config.ships.routes.filter((route) => !route.cities.includes('elaia')),
      },
    }));
    const refused = [
      offer(bank.user, player.houseId, {
        ...BOTTOMRY_TERMS,
        collateral: voyageOf(player, ELAIA, stranger.shipId),
      }),
      offer(
        bank.user,
        player.houseId,
        { ...BOTTOMRY_TERMS, collateral: voyageOf(player) },
        noRoute,
      ),
    ];
    for (const reply of refused) expect(codeOf(await reply)).toBe('COLLATERAL_NOT_FOUND');
    // Un prêt maritime ne s'accepte pas comme un prêt gagé : rien n'est versé.
    const offerId = made.body.data.offerId as string;
    const reply = await accept(player.user, offerId, {
      ...BOTTOMRY_TERMS,
      collateral: voyageOf(player),
    });
    expect(codeOf(reply)).toBe('ACCEPTED_AT_DEPARTURE');
    expect([await statusOf(offerId), await vaultOf(bank.bankId)]).toEqual(['open', 5_000]);
  });
});
