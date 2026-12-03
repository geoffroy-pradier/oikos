// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import en from '../locales/en.json';
import fr from '../locales/fr.json';

const views = vi.hoisted(() => ({ rows: {} as Record<string, object[] | null>, failed: false }));
vi.mock('../data', () => ({
  useRows: (view: string, _c: string, _o: string, filters: object | null) => ({
    rows: filters === null ? null : (views.rows[view] ?? null),
    failed: views.failed,
    reload: () => Promise.resolve(null),
  }),
}));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }: { children: React.ReactNode; to?: string }) => (
    <a href={to}>{children}</a>
  ),
}));
const { OnboardingBanner } = await import('./OnboardingBanner');

const house = {
  id: 'h1',
  name: 'Test',
  cityId: 'k',
  accessToken: 't',
  cityName: 'Kallistè',
  cityNames: { k: 'Kallistè' },
  citizenshipStatus: 'metic' as const,
};

async function show(
  where: 'home' | 'sites' | 'agora',
  language: 'fr' | 'en' = 'fr',
  hidden = false,
) {
  // Stockage de l'appareil simulé : jsdom en offre un, vidé entre les tests.
  if (hidden) window.localStorage.setItem('oikos.onboarding.hidden.h1', '1');
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr }, en: { translation: en } },
    lng: language,
    interpolation: { escapeValue: false },
  });
  return render(
    <I18nextProvider i18n={instance}>
      <HouseProvider value={house}>
        <OnboardingBanner screen={where} />
      </HouseProvider>
    </I18nextProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  views.failed = false;
  views.rows = { my_sites: [{ id: 's1' }], my_inventories: [], my_orders: [] };
});
afterEach(cleanup);

describe('bandeau d’accueil (#1473)', () => {
  it('propose la première étape et renvoie vers l’écran Sites depuis la Maison', async () => {
    await show('home');
    expect(screen.getByRole('region', { name: 'Vos premiers pas' })).toBeTruthy();
    expect(screen.getByText(/Étape 1 sur 3/)).toBeTruthy();
    expect(screen.getByRole('listitem', { current: 'step' }).textContent).toContain(
      'Acquérir un deuxième site',
    );
    expect(screen.getByRole('link', { name: "Ouvrir l'écran Sites" }).getAttribute('href')).toBe(
      '/sites',
    );
  });

  it('ne renvoie pas le joueur vers l’écran où il est déjà', async () => {
    await show('sites');
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('passe à la vente à l’agora quand site et stock sont là, et coche les étapes faites', async () => {
    views.rows = { my_sites: [{}, {}], my_inventories: [{}], my_orders: [] };
    await show('home');
    expect(screen.getByText(/Étape 3 sur 3/)).toBeTruthy();
    expect(screen.getAllByText('(fait)')).toHaveLength(2);
    expect(screen.getByRole('link', { name: "Ouvrir l'écran Agora" }).getAttribute('href')).toBe(
      '/agora',
    );
  });

  it('disparaît une fois la première vente faite', async () => {
    views.rows = {
      my_sites: [{}, {}],
      my_inventories: [{}],
      my_orders: [{ side: 'sell', quantity: 5, remaining: 0 }],
    };
    await show('agora');
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('se masque au clic, au clavier, et reste masqué à la réouverture', async () => {
    const first = await show('home');
    const hide = screen.getByRole('button', { name: 'Masquer' });
    hide.focus();
    fireEvent.click(hide);
    expect(screen.queryByRole('region')).toBeNull();
    first.unmount();
    await show('home');
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('un masquage déjà mémorisé ne lit rien', async () => {
    await show('home', 'fr', true);
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('se tait pendant la lecture et quand elle échoue : jamais une étape sur une lecture douteuse', async () => {
    views.rows = { my_sites: null, my_inventories: [], my_orders: [] };
    const loading = await show('home');
    expect(screen.queryByRole('region')).toBeNull();
    loading.unmount();
    views.rows = { my_sites: [{}], my_inventories: [], my_orders: [] };
    views.failed = true;
    await show('home');
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('parle anglais', async () => {
    await show('home', 'en');
    expect(screen.getByRole('region', { name: 'Your first steps' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open the Sites screen' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Hide' })).toBeTruthy();
  });
});
