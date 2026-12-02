// @vitest-environment jsdom
import { INITIAL_CONFIG } from '@oikos/config';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import fr from '../locales/fr.json';

// Arrêts d'un site sur la carte des sites (#1113) : un atelier que Némésis a fait déserter n'est pas un impayé, et un
// nouvel arrêt est une autre relance que celle restée sans réponse. Lectures simulées, relues à chaque rendu.
const workshop = {
  id: 's1',
  city_id: 'c1',
  recipe_id: 'mill_flour',
  cycle_started_at: '2026-05-31T20:00:00Z',
  halted_at: '2026-05-31T22:00:00Z' as string | null,
};
const state = vi.hoisted(() => ({ sites: [] as unknown[], omens: [] as unknown[] }));
const restartSite = vi.hoisted(() => vi.fn());
vi.mock('../api', () => ({
  collectSite: vi.fn(),
  acquireSite: vi.fn(),
  restartSite,
  setSiteRecipe: vi.fn(),
}));
vi.mock('../data', async () => {
  const { parseSiteRules } = await import('../site-rules');
  const rules = parseSiteRules(INITIAL_CONFIG);
  const identity = { city_id: 'c1', slug: 'kalliste', terroir: null, has_port: true };
  const byView = (view: string) =>
    ({ my_sites: state.sites, my_omens: state.omens, city_identity: [identity] })[view] ?? [];
  return {
    useRows: (view: string) => {
      const rows = byView(view);
      return { rows, failed: false, reload: () => Promise.resolve(rows) };
    },
    useSiteRules: () => ({ rules, failed: false, reload: () => Promise.resolve() }),
  };
});
vi.mock('../server-clock', () => ({
  serverClock: { now: () => new Date('2026-06-01T00:00:00Z') },
  syncServerClock: () => Promise.resolve(),
}));
const { SitesCard } = await import('./Sites');

/** Affiche la carte ; `again` la rend de nouveau, avec les lectures du moment (une relecture). */
async function show() {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr } },
    lng: 'fr',
    interpolation: { escapeValue: false },
  });
  const house = { id: 'h1', name: 'Test', cityId: 'c1', accessToken: 't', cityName: 'Kallistè' };
  const ui = (
    <I18nextProvider i18n={instance}>
      <HouseProvider value={{ ...house, cityNames: {}, citizenshipStatus: 'metic' }}>
        <SitesCard stock={[]} onChanged={() => Promise.resolve()} />
      </HouseProvider>
    </I18nextProvider>
  );
  const view = render(ui);
  return { again: () => view.rerender(ui) };
}
Element.prototype.scrollIntoView = () => undefined;
/** Sanction tombée sur l'atelier, qui reprend à `resumesAt`. */
const desertion = (resumesAt: string) => ({
  id: 'o1',
  house_id: 'h1',
  site_id: 's1',
  outcome: 'struck',
  resumes_at: resumesAt,
});
const RESTART = /^Relancer : /;
beforeEach(() => {
  window.sessionStorage.clear();
  restartSite.mockReset();
  state.sites = [workshop];
  state.omens = [];
});
afterEach(cleanup);

describe('atelier déserté par Némésis (#1113, point 2)', () => {
  it('la fiche dit la vraie cause et la clôture de reprise, sans bouton de relance, ni impayé à surveiller', async () => {
    state.omens = [desertion('2026-06-01T03:00:00Z')];
    await show();
    expect(await screen.findByText(/son artisan a déserté \(Némésis\)/)).toBeTruthy();
    expect(screen.queryByText(/entretien impayé/)).toBeNull();
    expect(screen.queryByRole('button', { name: RESTART })).toBeNull();
    const watch = screen.getByRole('region', { name: fr.home.watch });
    expect(within(watch).getByText(new RegExp(fr.home.alert.deserted))).toBeTruthy();
    expect(within(watch).queryByText(new RegExp(fr.home.alert.halted))).toBeNull();
  });

  it('passé l’instant de reprise, l’arrêt restant est un impayé : la relance est proposée', async () => {
    state.omens = [desertion('2026-05-31T23:00:00Z')];
    await show();
    expect(await screen.findByRole('button', { name: RESTART })).toBeTruthy();
    expect(screen.getByText(/entretien impayé/)).toBeTruthy();
  });

  it('arrêt découvert à la relecture : annoncé par sa cause, même quand les présages arrivent après les sites', async () => {
    state.sites = [{ ...workshop, halted_at: null }];
    const { again } = await show();
    await screen.findByRole('heading', { name: /Moulin/ });
    // La clôture a fait déserter l'atelier : les sites relus le montrent arrêté, les présages ne sont pas encore relus.
    state.sites = [workshop];
    again();
    const alert = () =>
      screen
        .getAllByRole('alert')
        .map((region) => region.textContent)
        .join('');
    await waitFor(() => expect(alert()).toMatch(/faute d'entretien payé/));
    state.omens = [desertion('2026-06-01T03:00:00Z')];
    again();
    await waitFor(() => expect(alert()).toMatch(/^Artisan parti pendant votre visite/));
    expect(alert()).not.toMatch(/entretien/);
  });
});

describe('relance restée sans réponse, puis nouvel arrêt (#1113, point 3)', () => {
  it('un nouvel arrêt est une autre demande : clé neuve, jamais celle de la relance précédente', async () => {
    restartSite.mockResolvedValue({ ok: false, error: { code: 'INTERNAL', message: 'lost' } });
    const { again } = await show();
    const restart = async () => {
      fireEvent.click(await screen.findByRole('button', { name: RESTART }));
      const sheet = screen.getByRole('dialog');
      fireEvent.click(within(sheet).getByRole('button', { name: /^Relancer pour / }));
    };
    await restart();
    await waitFor(() => expect(restartSite).toHaveBeenCalledTimes(1));
    // Le même arrêt : la clé en attente repart.
    await restart();
    await waitFor(() => expect(restartSite).toHaveBeenCalledTimes(2));
    // La clôture a relancé l'atelier, puis l'a arrêté de nouveau, à un autre instant.
    state.sites = [{ ...workshop, halted_at: '2026-05-31T23:30:00Z' }];
    again();
    await restart();
    await waitFor(() => expect(restartSite).toHaveBeenCalledTimes(3));
    const keys = restartSite.mock.calls.map((call) => call[3] as unknown);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });
});
