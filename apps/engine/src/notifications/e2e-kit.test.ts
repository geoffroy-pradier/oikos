import { expect, it } from 'vitest';
import * as kit from './e2e-kit';

// Le parcours de la bêta (`apps/web/e2e/beta-fixtures.ts`) charge ces pièces à l'exécution et vérifie leur forme : ce
// test garde la liste côté moteur, compilée avec lui.
it('exporte les pièces que le parcours de la bêta emploie, aux noms qu’il attend', () => {
  for (const name of [
    'newDevice',
    'decryptPayload',
    'startFakePushService',
    'generateVapidKeys',
    'vapidFromPrivateKey',
    'planPushes',
    'deliverPushes',
  ] as const)
    expect(kit[name], name).toBeTypeOf('function');
  expect(kit.TRADE_SOURCE.recipients).toBeTypeOf('function');
  expect(kit.TRADE_SOURCE.type).toBe('order_executed');
});
