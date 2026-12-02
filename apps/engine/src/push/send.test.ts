import { PUSH_SETTINGS } from '@oikos/config/push';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decryptPayload, newDevice, startFakePushService, verifyVapid } from './fake-push.fixtures';
import { pushOutcome, sendPush, type PushFetch } from './send';
import { generateVapidKeys } from './vapid';
import { vapidFromPrivateKey } from './webpush';

describe('envoi à un service push factice local (#759)', () => {
  let service: Awaited<ReturnType<typeof startFakePushService>>;
  const vapid = vapidFromPrivateKey(generateVapidKeys().privateKey, 'mailto:x@example.test');
  const now = new Date();
  beforeAll(async () => {
    service = await startFakePushService();
  });
  afterAll(() => service.close());
  const send = (endpoint: string, device = newDevice(), fetch: PushFetch = service.fetch) =>
    sendPush(
      { endpoint, ...device },
      { title: 'OIKOS', body: 'Navire arrivé' },
      {
        vapid,
        ttlSeconds: 3_600,
        now,
        fetch,
      },
    );

  it('chiffre, signe et date l’envoi ; l’appareil lit la charge', async () => {
    const device = newDevice();
    expect(await send('https://fcm.googleapis.com/fcm/send/ok', device)).toBe('sent');
    const request = service.received.at(-1);
    expect(request).toMatchObject({ host: 'fcm.googleapis.com', path: '/fcm/send/ok' });
    expect(request?.headers).toMatchObject({
      'content-encoding': 'aes128gcm',
      'content-type': 'application/octet-stream',
      ttl: '3600',
      urgency: 'normal',
    });
    expect(
      verifyVapid(String(request?.headers['authorization']), 'https://fcm.googleapis.com'),
    ).not.toBeNull();
    expect(JSON.parse(decryptPayload(request?.body ?? Buffer.alloc(0), device).toString())).toEqual(
      {
        title: 'OIKOS',
        body: 'Navire arrivé',
      },
    );
  });

  it('un point d’envoi hors des services admis n’est jamais joint', async () => {
    const before = service.received.length;
    for (const endpoint of [
      'https://evil.example/fcm/send/x',
      'https://127.0.0.1/x',
      'https://fcm.googleapis.com.evil.example/x',
      'http://fcm.googleapis.com/fcm/send/x',
    ])
      expect(await send(endpoint)).toBe('refused');
    expect(service.received.length).toBe(before);
  });

  it('classe la réponse : expiré, à retenter ou refusé, sans suivre une redirection', async () => {
    service.respond('/fcm/send/gone', 410, 404, 503, 429, 400, 301);
    const outcomes = [];
    for (let index = 0; index < 6; index += 1)
      outcomes.push(await send('https://fcm.googleapis.com/fcm/send/gone'));
    expect(outcomes).toEqual(['expired', 'expired', 'retry', 'retry', 'rejected', 'rejected']);
    // Le corps de la réponse, jamais lu, est annulé ; une annulation en échec ne change pas l'issue.
    let cancelled = 0;
    const answered: PushFetch = () =>
      Promise.resolve({
        status: 201,
        body: { cancel: () => ((cancelled += 1), Promise.reject(new Error('déjà fermé'))) },
      });
    expect(await send('https://web.push.apple.com/x', newDevice(), answered)).toBe('sent');
    expect(cancelled).toBe(1);
    const unreachable: PushFetch = () => Promise.reject(new Error('ECONNRESET'));
    expect(await send('https://web.push.apple.com/x', newDevice(), unreachable)).toBe('retry');
    expect([200, 201, 202, 408, 413, 500].map(pushOutcome)).toEqual([
      'sent',
      'sent',
      'sent',
      'retry',
      'rejected',
      'retry',
    ]);
  });

  it('refuse une charge trop grande pour un service push', async () => {
    await expect(
      sendPush(
        { endpoint: 'https://fcm.googleapis.com/fcm/send/big', ...newDevice() },
        { body: 'x'.repeat(PUSH_SETTINGS.maxPayloadBytes) },
        { vapid, ttlSeconds: 60, now, fetch: service.fetch },
      ),
    ).rejects.toThrow('too large');
  });
});
