import { afterEach, describe, expect, it, vi } from 'vitest';
import { listenForOpenScreen, OPEN_SCREEN_MESSAGE } from './open-screen';

afterEach(() => vi.unstubAllGlobals());

describe('clic sur une notification (#760)', () => {
  it('un clic de notification ouvre l’écran visé, sans rien d’autre, jusqu’à ce qu’on cesse d’écouter', () => {
    const listeners = new Set<(event: MessageEvent<unknown>) => void>();
    vi.stubGlobal('navigator', {
      serviceWorker: {
        addEventListener: (_: string, listener: never) => listeners.add(listener),
        removeEventListener: (_: string, listener: never) => listeners.delete(listener),
      },
    });
    const opened: string[] = [];
    const stop = listenForOpenScreen((path) => opened.push(path));
    const send = (data: unknown) =>
      [...listeners].forEach((listener) => listener({ data } as MessageEvent));
    send({ type: OPEN_SCREEN_MESSAGE, path: '/agora' });
    send({ type: OPEN_SCREEN_MESSAGE, path: 'https://evil.test/' });
    send({ type: OPEN_SCREEN_MESSAGE, path: '//evil.test' });
    send({ type: 'autre', path: '/cite' });
    send(null);
    expect(opened).toEqual(['/agora']);
    stop();
    send({ type: OPEN_SCREEN_MESSAGE, path: '/carte' });
    expect(opened).toEqual(['/agora']);
  });
});
