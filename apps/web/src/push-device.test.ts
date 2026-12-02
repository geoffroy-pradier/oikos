import { describe, expect, it } from 'vitest';
import { deviceName, pushSupport, subscribeInput } from './push-device';

const KEY = new Uint8Array(65);
const subscription = (json: object) => ({ toJSON: () => json }) as unknown as PushSubscription;

describe('appareil et abonnement push (#760)', () => {
  it('le navigateur offre tout, ou rien, ou tout sans la clé du serveur', () => {
    const scope = (without?: string) => ({
      navigator: without === 'serviceWorker' ? {} : { serviceWorker: {} },
      ...(without === 'PushManager' ? {} : { PushManager: {} }),
      ...(without === 'Notification' ? {} : { Notification: {} }),
    });
    expect(pushSupport(scope(), KEY)).toBe('supported');
    expect(pushSupport(scope(), null)).toBe('unconfigured');
    for (const missing of ['PushManager', 'Notification', 'serviceWorker'])
      expect(pushSupport(scope(missing), KEY), missing).toBe('unsupported');
  });

  it('l’appareil se nomme par navigateur et système, rien de plus', () => {
    const chromeLinux =
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
    const edgeWindows =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0';
    const safariIphone =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1';
    const firefoxAndroid = 'Mozilla/5.0 (Android 14; Mobile; rv:127.0) Gecko/127.0 Firefox/127.0';
    expect(deviceName(chromeLinux)).toBe('Chrome · Linux');
    expect(deviceName(edgeWindows)).toBe('Edge · Windows');
    expect(deviceName(safariIphone)).toBe('Safari · iOS');
    expect(deviceName(firefoxAndroid)).toBe('Firefox · Android');
    expect(deviceName('')).toBe('Web');
    for (const agent of [chromeLinux, edgeWindows, safariIphone, firefoxAndroid])
      expect(deviceName(agent)).not.toMatch(/\d/);
  });

  it('la commande reprend le point d’envoi et les clés du navigateur, ou rien sans clés', () => {
    const keys = { p256dh: 'p', auth: 'a' };
    expect(
      subscribeInput(subscription({ endpoint: 'https://push.test/x', keys }), 'Chrome'),
    ).toEqual({
      endpoint: 'https://push.test/x',
      keys,
      device: 'Chrome',
    });
    expect(subscribeInput(subscription({ endpoint: 'https://push.test/x' }), 'Chrome')).toBeNull();
    expect(subscribeInput(subscription({ keys: { p256dh: 'p' } }), 'Chrome')).toBeNull();
  });
});
