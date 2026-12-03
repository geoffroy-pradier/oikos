// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { CLIENT_SETTINGS } from '@oikos/config/client';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import fr from './locales/fr.json';
import { sendCommand } from './api';
import { useCommandRun } from './command-run';
import { useClockRules, useRows } from './data';
import { bindReadsToAccount, forgetReads, keptRead, recallRows, rememberRows } from './offline';
import { OfflineNotice } from './OfflineNotice';

// Lecture simulée : `outcome` dit si la vue répond ou si la lecture échoue.
const outcome = vi.hoisted(() => ({ rows: [] as unknown[] | null }));
vi.mock('./supabase', () => ({
  supabase: {
    from: () => {
      const query: Record<string, unknown> = {
        then: (ok: (v: unknown) => unknown) =>
          Promise.resolve(
            ok(outcome.rows ? { data: outcome.rows } : { data: null, error: { message: 'down' } }),
          ),
      };
      for (const step of ['select', 'order', 'limit', 'eq']) query[step] = () => query;
      return query;
    },
  },
}));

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

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('lectures gardées pour le hors ligne (#1479)', () => {
  it('rend les dernières lignes gardées, et les efface à la déconnexion ou au changement de compte', () => {
    bindReadsToAccount('u1');
    rememberRows('k', [{ id: 1 }]);
    expect(recallRows('k')).toEqual([{ id: 1 }]);
    bindReadsToAccount('u1');
    expect(recallRows('k')).toEqual([{ id: 1 }]);
    bindReadsToAccount('u2');
    expect(recallRows('k')).toBeNull();
    rememberRows('k', [{ id: 2 }]);
    forgetReads();
    expect(recallRows('k')).toBeNull();
  });

  it('ne garde ni une lecture trop longue ni, au-delà du plafond, les plus anciennes lectures', () => {
    rememberRows(
      'long',
      Array.from({ length: CLIENT_SETTINGS.offlineReadMaxRows + 1 }, () => ({})),
    );
    expect(recallRows('long')).toBeNull();
    let clock = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => ++clock);
    for (let index = 0; index <= CLIENT_SETTINGS.offlineReadMaxEntries; index++)
      rememberRows(`k${index}`, [index]);
    expect(recallRows('k0')).toBeNull();
    expect(recallRows(`k${CLIENT_SETTINGS.offlineReadMaxEntries}`)).toEqual([
      CLIENT_SETTINGS.offlineReadMaxEntries,
    ]);
  });

  it('une lecture hors de `useRows` (ouverture, règles) : gardée, rendue hors ligne seulement', () => {
    expect(keptRead('opening.u1', { house: null })).toEqual({ house: null });
    expect(keptRead('opening.u1', null)).toBeNull();
    setOnline(false);
    expect(keptRead('opening.u1', null)).toEqual({ house: null });
    expect(keptRead('opening.u2', null)).toBeNull();
  });

  it('un stockage refusé ne casse rien : pas de repli, pas d’erreur', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    expect(() => rememberRows('k', [1])).not.toThrow();
    expect(recallRows('k')).toBeNull();
  });
});

describe('useRows hors ligne (#1479)', () => {
  it('hors ligne, une lecture en échec rend la dernière lecture réussie, sans échec', async () => {
    outcome.rows = [{ id: 'a' }];
    const first = renderHook(() => useRows<{ id: string }>('v', 'id', 'id'));
    await vi.waitFor(() => expect(first.result.current.rows).toEqual([{ id: 'a' }]));
    first.unmount();

    outcome.rows = null;
    setOnline(false);
    const second = renderHook(() => useRows<{ id: string }>('v', 'id', 'id'));
    await vi.waitFor(() => expect(second.result.current.rows).toEqual([{ id: 'a' }]));
    expect(second.result.current.failed).toBe(false);
  });

  it('en ligne, un échec reste un échec : d’anciennes lignes ne le cachent pas', async () => {
    outcome.rows = [{ id: 'a' }];
    const first = renderHook(() => useRows<{ id: string }>('v', 'id', 'id'));
    await vi.waitFor(() => expect(first.result.current.rows).not.toBeNull());
    first.unmount();

    outcome.rows = null;
    const second = renderHook(() => useRows<{ id: string }>('v', 'id', 'id'));
    await vi.waitFor(() => expect(second.result.current.failed).toBe(true));
    expect(second.result.current.rows).toBeNull();
  });

  it('les règles en vigueur (`useRulesRow`) sont gardées de même', async () => {
    outcome.rows = [{ daily_close_hour: 3, timezone: 'Europe/Athens' }];
    const first = renderHook(() => useClockRules());
    await vi.waitFor(() => expect(first.result.current.rules).not.toBeNull());
    first.unmount();
    outcome.rows = null;
    setOnline(false);
    const second = renderHook(() => useClockRules());
    await vi.waitFor(() =>
      expect(second.result.current.rules?.clock).toEqual({
        dailyCloseHour: 3,
        timezone: 'Europe/Athens',
      }),
    );
    expect(second.result.current.failed).toBe(false);
  });

  it('hors ligne sans lecture gardée, l’échec est dit comme avant', async () => {
    outcome.rows = null;
    setOnline(false);
    const { result } = renderHook(() => useRows<{ id: string }>('v', 'id', 'id'));
    await vi.waitFor(() => expect(result.current.failed).toBe(true));
  });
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
