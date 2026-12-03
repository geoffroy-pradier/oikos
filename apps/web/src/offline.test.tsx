// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import fr from './locales/fr.json';
import { sendCommand } from './api';
import { useCommandRun } from './command-run';
import { OfflineNotice } from './OfflineNotice';

/** Traductions fr et en, dans une instance propre au test. */
async function translations(lng: 'fr' | 'en') {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr }, en: { translation: en } },
    lng,
    interpolation: { escapeValue: false },
  });
  return ({ children }: { children: ReactNode }) => (
    <I18nextProvider i18n={instance}>{children}</I18nextProvider>
  );
}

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
    const { result } = renderHook(() => useCommandRun('sites'), {
      wrapper: await translations('fr'),
    });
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
    'le bandeau, région vivante présente avant son contenu, se remplit hors ligne (%s) et se vide au retour',
    async (lng, word, title) => {
      render(<OfflineNotice />, { wrapper: await translations(lng) });
      const region = screen.getByRole('status');
      expect(region.textContent).toBe('');
      act(() => setOnline(false));
      expect(screen.getByRole('status')).toBe(region);
      expect(region.textContent).toContain(title);
      expect(region.textContent?.toLowerCase()).toContain(word);
      act(() => setOnline(true));
      expect(region.textContent).toBe('');
    },
  );
});
