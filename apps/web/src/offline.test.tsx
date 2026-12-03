// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import fr from './locales/fr.json';
import { sendCommand } from './api';
import { useCommandRun } from './command-run';
import { OfflineNotice } from './OfflineNotice';

function setOnline(online: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);
  window.dispatchEvent(new Event(online ? 'online' : 'offline'));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('écriture coupée hors ligne (#1479)', () => {
  it('une commande hors ligne n’est pas envoyée et rend OFFLINE', async () => {
    setOnline(false);
    const fetchImpl = vi.fn<typeof fetch>();
    const result = await sendCommand('site.acquire', {}, 't', 'k', fetchImpl);
    expect(result).toMatchObject({ ok: false, error: { code: 'OFFLINE' } });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('sans réponse puis hors ligne, la même saisie garde sa clé jusqu’au succès', async () => {
    const replies = ['INTERNAL', 'OFFLINE', null, null].map((code) =>
      code ? { ok: false as const, error: { code, message: '' } } : null,
    );
    const keys: string[] = [];
    const { result } = renderHook(() => useCommandRun('sites'));
    for (const reply of replies)
      await act(() =>
        result.current.run({ recipe: 'grow_wheat' }, (key) => {
          keys.push(key);
          return Promise.resolve(reply ?? { ok: true as const, data: {}, replayed: false });
        }),
      );
    expect(new Set(keys.slice(0, 3)).size).toBe(1);
    expect(keys[3]).not.toBe(keys[0]);
  });

  it.each([
    ['fr', 'hors ligne', 'Vous êtes hors ligne'],
    ['en', 'offline', 'You are offline'],
  ] as const)(
    'le bandeau paraît hors ligne (%s), disparaît au retour de la connexion',
    async (lng, word, title) => {
      const instance = i18next.createInstance();
      await instance.use(initReactI18next).init({
        resources: { fr: { translation: fr }, en: { translation: en } },
        lng,
        interpolation: { escapeValue: false },
      });
      render(
        <I18nextProvider i18n={instance}>
          <OfflineNotice />
        </I18nextProvider>,
      );
      expect(screen.queryByRole('status')).toBeNull();
      act(() => setOnline(false));
      expect(screen.getByRole('status').textContent).toContain(title);
      expect(screen.getByRole('status').textContent?.toLowerCase()).toContain(word);
      act(() => setOnline(true));
      expect(screen.queryByRole('status')).toBeNull();
    },
  );
});
