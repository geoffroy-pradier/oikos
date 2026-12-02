// @vitest-environment jsdom
import { INITIAL_CONFIG, type GameConfig } from '@oikos/config';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import fr from '../locales/fr.json';
import { pendingKeys, restartIntent } from '../pending-keys';
import { parseSiteRules } from '../site-rules';

// Prix envoyés par la carte des sites : celui affiché au premier envoi, puis, tant que la clé reste en
// attente, ce même prix, même quand le tarif relu a changé (ticket 145).
const config = INITIAL_CONFIG as GameConfig;
const withPrices = (fieldCost: number, fieldUpkeep: number, dailyWageOboles = {}) =>
  parseSiteRules({
    recipes: config.recipes,
    sites: {
      ...config.sites,
      staff: { dailyWageOboles },
      acquisitionCostOboles: { ...config.sites.acquisitionCostOboles, field: fieldCost },
      upkeep: {
        ...config.sites.upkeep,
        coefficientBps: 10_000,
        dailyOboles: { ...config.sites.upkeep.dailyOboles, field: fieldUpkeep },
      },
    },
  });
const halted = {
  id: 's1',
  city_id: 'c1',
  recipe_id: 'grow_wheat',
  cycle_started_at: '2026-05-31T20:00:00Z',
  halted_at: '2026-05-31T22:00:00Z',
};
const state = vi.hoisted(() => ({
  rules: null as unknown,
  labor: [] as unknown[] | null,
  workforce: [] as unknown[],
}));
const api = vi.hoisted(() => ({ acquireSite: vi.fn(), restartSite: vi.fn() }));
vi.mock('../api', () => ({
  collectSite: vi.fn(),
  acquireSite: api.acquireSite,
  restartSite: api.restartSite,
  setSiteRecipe: vi.fn(),
}));
/** Identité de la cité du site : Kallistè, dont le salaire du jour vient des règles des sites. */
const identity = {
  city_id: 'c1',
  slug: 'kalliste',
  terroir: null,
  has_port: true,
  patron_god_id: null,
  starting_recipe_id: 'grow_wheat',
};
vi.mock('../data', () => {
  const [sites, identities] = [[halted], [identity]];
  return {
    useRows: (view: string) => {
      const rows =
        view === 'city_identity'
          ? identities
          : view === 'labor_market'
            ? state.labor
            : view === 'my_workforce'
              ? state.workforce
              : sites;
      return { rows, failed: false, reload: () => Promise.resolve(rows) };
    },
    useSiteRules: () => ({ rules: state.rules, failed: false, reload: () => Promise.resolve() }),
  };
});
vi.mock('../server-clock', () => ({
  serverClock: { now: () => new Date('2026-06-01T00:00:00Z') },
  syncServerClock: () => Promise.resolve(),
}));
const { SitesCard } = await import('./Sites');

async function show() {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr } },
    lng: 'fr',
    interpolation: { escapeValue: false },
  });
  const house = { id: 'h1', name: 'Test', cityId: 'c1', accessToken: 't', cityName: 'Kallistè' };
  return render(
    <I18nextProvider i18n={instance}>
      <HouseProvider value={{ ...house, cityNames: {}, citizenshipStatus: 'metic' }}>
        <SitesCard stock={[]} onChanged={() => Promise.resolve()} />
      </HouseProvider>
    </I18nextProvider>,
  );
}
Element.prototype.scrollIntoView = () => undefined;

const LOST = { ok: false, error: { code: 'INTERNAL', message: 'lost' } };
const CHANGED = { ok: false, error: { code: 'PRICE_CHANGED', message: 'changed' } };
beforeEach(() => {
  api.acquireSite.mockReset();
  api.restartSite.mockReset();
  window.sessionStorage.clear();
  // La mémoire du module survit au vidage du stockage : l'essai d'un test précédent n'est pas celui-ci.
  pendingKeys('h1', () => window.sessionStorage).settle(restartIntent('s1', halted.halted_at));
  state.rules = withPrices(600, 30);
  state.labor = [];
  state.workforce = [];
});
afterEach(cleanup);

/** Clé et prix de chaque envoi d'une commande simulée. */
const sends = (command: typeof api.acquireSite) =>
  command.mock.calls.map((call) => ({ price: call[1] as unknown, key: call[3] as unknown }));

/** Ouvre la feuille d'acquisition (rien si elle reste fermée), choisit `recipe`, passe au récapitulatif, confirme. */
function acquireThrough(recipe?: RegExp) {
  fireEvent.click(screen.getByRole('button', { name: fr.home.acquire }));
  const sheet = screen.queryByRole('dialog');
  if (!sheet) return;
  if (recipe) fireEvent.click(within(sheet).getByRole('radio', { name: recipe }));
  fireEvent.click(within(sheet).getByRole('button', { name: fr.steps.next }));
  fireEvent.click(within(sheet).getByRole('button', { name: /^Acquérir pour / }));
}

/** Ouvre la feuille de relance par `button`, puis confirme au prix vu. */
function restartThrough(button: HTMLElement) {
  fireEvent.click(button);
  const sheet = screen.getByRole('dialog');
  fireEvent.click(within(sheet).getByRole('button', { name: /^Relancer pour / }));
}

describe('prix envoyés par la carte des sites', () => {
  it('relance avec des salaires : le prix envoyé est l’entretien plus les salaires du site dans sa cité', async () => {
    // Champ : 30 d'entretien, 4 travailleurs à 5 oboles à Kallistè ; ailleurs, aucun salaire.
    state.rules = withPrices(600, 30, { kalliste: 5, elaia: 9 });
    // Réponse reçue : la clé ne reste pas en attente pour l'essai suivant.
    api.restartSite.mockResolvedValue({
      ok: true,
      data: { siteId: 's1', upkeepOboles: 30, wagesOboles: 20, cycleStartedAt: halted.halted_at },
    });
    await show();
    restartThrough(
      await screen.findByRole('button', { name: /^Relancer : .*8 drachmes 2 oboles/ }),
    );
    await waitFor(() => expect(api.restartSite).toHaveBeenCalledTimes(1));
    expect(sends(api.restartSite).map((sent) => sent.price)).toEqual([50]);
    expect(await screen.findByText(/Site relancé.*8 drachmes 2 oboles/)).toBeTruthy();
  });

  it('relance au salaire et à l’hébergement du jour de la cité (#258) : deux nuits pour deux non logés', async () => {
    // Salaire du jour 7 (et non 5, le salaire de base des règles), hébergement 3 : 30 + 4 × 7 + 2 × 3.
    state.rules = withPrices(600, 30, { kalliste: 5 });
    state.labor = [{ city_id: 'c1', wage_oboles: 7, lodging_oboles: 3 }];
    state.workforce = [{ site_id: 's1', unhoused: 2 }];
    api.restartSite.mockResolvedValue({
      ok: true,
      data: {
        siteId: 's1',
        upkeepOboles: 30,
        wagesOboles: 28,
        lodgingOboles: 6,
        cycleStartedAt: halted.halted_at,
      },
    });
    await show();
    restartThrough(
      await screen.findByRole('button', { name: /^Relancer : .*10 drachmes 4 oboles/ }),
    );
    await waitFor(() => expect(api.restartSite).toHaveBeenCalledTimes(1));
    expect(sends(api.restartSite).map((sent) => sent.price)).toEqual([64]);
    // Le message compte l'hébergement payé (#1097) : 30 + 28 + 6.
    expect(
      await screen.findByText(
        /Site relancé.*10 drachmes 4 oboles d'entretien, de salaires et d'hébergement/,
      ),
    ).toBeTruthy();
  });

  it('fiche du site (#259) : personnel logé ou non, salaire du jour et coût d’un jour', async () => {
    state.rules = withPrices(600, 30, { kalliste: 5 });
    state.labor = [{ city_id: 'c1', wage_oboles: 7, lodging_oboles: 3 }];
    state.workforce = [{ site_id: 's1', workers: 4, housed: 2, unhoused: 2 }];
    await show();
    expect(await screen.findByText('4 travailleurs : 2 logés, 2 sans logement')).toBeTruthy();
    expect(screen.getByText('Salaire du jour : 1 drachme 1 obole par travailleur')).toBeTruthy();
    // 30 + 4 × 7 + 2 × 3 = 64 oboles : le prix de la relance.
    expect(screen.getByText(/^Coût d'un jour : 10 drachmes 4 oboles/)).toBeTruthy();
  });

  it('hébergement payant mais travailleurs du site non lus : aucun prix annoncé, rien à envoyer', async () => {
    state.labor = [{ city_id: 'c1', wage_oboles: 7, lodging_oboles: 3 }];
    await show();
    await screen.findAllByText(/Plafond d'accumulation/);
    expect(screen.queryByRole('button', { name: /^Relancer/ })).toBeNull();
  });

  it('marché du travail pas encore lu ou illisible : aucun prix de relance annoncé', async () => {
    state.labor = null;
    await show();
    await screen.findAllByText(/Plafond d'accumulation/);
    expect(screen.queryByRole('button', { name: /^Relancer/ })).toBeNull();
  });

  // Délai de 30 s, justifié comme celui d'« acquisition » ci-dessous : deux affichages de l'écran et trois relances.
  // Seul : 0,3 à 0,5 s ; sous charge (huit boucles sur 4 cœurs) : 2,3 s au pire ; `pnpm test` en entier sur une
  // machine partagée (charge 22 sur 4 cœurs) : 6,0 s, au-delà des 5 s par défaut.
  it('relance : le prix affiché, puis le même sous la clé en attente ; après « prix changé », le nouveau sous une clé neuve', async () => {
    api.restartSite.mockResolvedValueOnce(LOST).mockResolvedValueOnce(CHANGED);
    api.restartSite.mockResolvedValue(LOST);
    await show();
    restartThrough(await screen.findByRole('button', { name: /^Relancer : .*5 drachmes/ }));
    await waitFor(() => expect(api.restartSite).toHaveBeenCalledTimes(1));
    // Le tarif relu passe à 36 oboles (écran rouvert) : la clé en attente repart à 30, et c'est ce prix
    // que le bouton et la feuille affichent, sans le détail d'un tarif qui n'est plus le sien (#1113).
    state.rules = withPrices(600, 36);
    cleanup();
    await show();
    fireEvent.click(await screen.findByRole('button', { name: /^Relancer : .*5 drachmes/ }));
    const sheet = screen.getByRole('dialog');
    within(sheet).getByText(fr.sites.restart.retained);
    expect(within(sheet).queryByText(fr.sites.restart.upkeep)).toBeNull();
    fireEvent.click(within(sheet).getByRole('button', { name: /^Relancer pour 5 drachmes/ }));
    await waitFor(() => expect(api.restartSite).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getAllByText(fr.errors.PRICE_CHANGED)).not.toHaveLength(0));
    // Refusé, l'intention est réglée : le bouton affiche le nouveau tarif.
    restartThrough(screen.getByRole('button', { name: /^Relancer : .*6 drachmes/ }));
    await waitFor(() => expect(api.restartSite).toHaveBeenCalledTimes(3));
    const [first, second, third] = sends(api.restartSite);
    expect([first?.price, second?.price, third?.price]).toEqual([30, 30, 36]);
    expect(second?.key).toBe(first?.key);
    expect(third?.key).not.toBe(first?.key);
  }, 30_000);

  it('sous une clé en attente, pas deux prix : « Coût d’un jour » se tait si le prix retenu diffère du tarif relu, le détail reste s’il l’égale', async () => {
    api.restartSite.mockResolvedValue(LOST);
    await show();
    restartThrough(await screen.findByRole('button', { name: /^Relancer : .*5 drachmes/ }));
    await waitFor(() => expect(api.restartSite).toHaveBeenCalledTimes(1));
    // Même tarif relu : le prix retenu est le tarif, le détail de la relance reste affiché.
    cleanup();
    await show();
    expect(await screen.findByText(/^Coût d'un jour : 5 drachmes/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Relancer : .*5 drachmes/ }));
    const sheet = screen.getByRole('dialog');
    within(sheet).getByText(fr.sites.restart.retained);
    within(sheet).getByText(fr.sites.restart.upkeep);
    fireEvent.click(within(sheet).getByRole('button', { name: fr.shell.close }));
    // Tarif relu à 6 : le bouton dit 5, le coût d'un jour ne dit pas 6 à côté.
    state.rules = withPrices(600, 36);
    cleanup();
    await show();
    await screen.findByRole('button', { name: /^Relancer : .*5 drachmes/ });
    expect(screen.queryByText(/^Coût d'un jour : /)).toBeNull();
  }, 30_000);

  // Délai de 30 s : trois passages par la feuille (ouverture, choix, récapitulatif, confirmation), rendus en mode
  // développement de React dans jsdom (profil : 0,95 s de rendu et 0,35 s de requêtes par rôle sur 1,5 s). Seul :
  // 1,2 à 1,4 s. Sous charge (les suites de `admin`, `web` et `sim` en parallèle, huit boucles occupant les 4
  // cœurs) : 4,2 à 4,8 s ; `pnpm test` en entier sur une machine partagée (charge 22 sur 4 cœurs) : 11,0 s.
  // Le délai par défaut de 5 s est trop juste, 30 s laissent près de trois fois la pire mesure.
  it('acquisition : de même, au prix d’acquisition affiché', async () => {
    api.acquireSite.mockResolvedValueOnce(LOST).mockResolvedValueOnce(CHANGED);
    api.acquireSite.mockResolvedValue(LOST);
    await show();
    await screen.findByRole('button', { name: fr.home.acquire });
    acquireThrough(/^Champ de blé/);
    await waitFor(() => expect(api.acquireSite).toHaveBeenCalledTimes(1));
    state.rules = withPrices(660, 30);
    cleanup();
    await show();
    // Le tarif relu passe à 660 : la feuille affiche le prix retenu avec la clé en attente, celui qui repart (#1113).
    fireEvent.click(await screen.findByRole('button', { name: fr.home.acquire }));
    expect(screen.getByRole('radio', { name: /^Champ de blé.*100 drachmes/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: fr.steps.next }));
    expect(screen.getByText(fr.sites.acquire.retained)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Acquérir pour 100 drachmes/ }));
    await waitFor(() => expect(api.acquireSite).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getAllByText(fr.errors.PRICE_CHANGED)).not.toHaveLength(0));
    // Refusé, l'intention est réglée : la feuille propose le nouveau tarif.
    fireEvent.click(screen.getByRole('button', { name: fr.home.acquire }));
    expect(screen.getByRole('radio', { name: /^Champ de blé.*110 drachmes/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: fr.shell.close }));
    acquireThrough(/^Champ de blé/);
    await waitFor(() => expect(api.acquireSite).toHaveBeenCalledTimes(3));
    const [first, second, third] = sends(api.acquireSite);
    expect(api.acquireSite.mock.calls.map((call) => call[0] as unknown)).toEqual([
      'grow_wheat',
      'grow_wheat',
      'grow_wheat',
    ]);
    expect([first?.price, second?.price, third?.price]).toEqual([600, 600, 660]);
    expect(second?.key).toBe(first?.key);
    expect(third?.key).not.toBe(first?.key);
  }, 30_000);
});
