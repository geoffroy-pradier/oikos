// @vitest-environment jsdom
import { INITIAL_CONFIG, type GameConfig } from '@oikos/config';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { useState } from 'react';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import fr from '../locales/fr.json';
import { parseShipRules, type ShipRules } from '../ship-rules';
import type { VoyagePick } from './VoyageCollateral';

// Garantie en voyage choisie par le banquier (#1147) : navires de l'emprunteur prêts à partir du port de la banque et
// règles du transport lus par une base simulée.
const db = vi.hoisted(() => ({
  ships: [] as { id: string; house_id: string; class_id: string; docked_city_id: string }[],
  filters: [] as Record<string, unknown>[],
  failed: false,
  reloads: 0,
}));
vi.mock('../data', async () => {
  const { parseShipRules: parse } = await import('../ship-rules');
  const { INITIAL_CONFIG: config } = await import('@oikos/config');
  const rules = parse({ ships: (config as GameConfig).ships });
  return {
    useRows: (view: string, _columns: string, _order: string, filters: Record<string, unknown>) => {
      if (view === 'bank_borrower_ships') db.filters.push(filters);
      return {
        rows: db.failed ? null : db.ships,
        failed: db.failed,
        reload: () => Promise.resolve((db.reloads += 1)),
      };
    },
    useShipRules: () => ({ rules, failed: false, reload: () => Promise.resolve() }),
  };
});
const { VoyageCollateral, voyageReady } = await import('./VoyageCollateral');

const SHIP_RULES = parseShipRules({ ships: (INITIAL_CONFIG as GameConfig).ships }) as ShipRules;
const ID_OF: Record<string, string> = { kalliste: 'k', elaia: 'e', ampelos: 'a', halos: 'h' };
const plain = (node: Element | null | undefined) => node?.textContent?.replace(/\p{Zs}/gu, ' ');
const picks: (VoyagePick | null)[] = [];

function Harness() {
  const [value, setValue] = useState<VoyagePick | null>(null);
  return (
    <VoyageCollateral
      borrowerId="h2"
      value={value}
      onChange={(pick) => {
        picks.push(pick);
        setValue(pick);
      }}
    />
  );
}
async function show() {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr } },
    lng: 'fr',
    interpolation: { escapeValue: false },
  });
  const ui = () => (
    <I18nextProvider i18n={instance}>
      <HouseProvider
        value={{
          id: 'h1',
          name: 'Test',
          cityId: 'k',
          accessToken: 'jeton',
          cityName: 'Kallistè',
          cityNames: { k: 'Kallistè', e: 'Elaia', a: 'Ampélos', h: 'Halos' },
          citySlugs: { k: 'kalliste', e: 'elaia', a: 'ampelos', h: 'halos' },
          citizenshipStatus: 'citizen',
        }}
      >
        <Harness />
      </HouseProvider>
    </I18nextProvider>
  );
  const view = render(ui());
  return () => view.rerender(ui());
}
const destinations = () =>
  [...(screen.getByLabelText('Destination') as HTMLSelectElement).options]
    .map((option) => option.value)
    .filter(Boolean);

beforeEach(() => {
  picks.length = 0;
  db.failed = false;
  db.filters = [];
  db.reloads = 0;
  db.ships = [
    { id: 's1', house_id: 'h2', class_id: 'coaster', docked_city_id: 'k' },
    { id: 's2', house_id: 'h2', class_id: 'coaster', docked_city_id: 'k' },
    { id: 's3', house_id: 'h2', class_id: 'round_ship', docked_city_id: 'k' },
    // Une ligne d'une autre maison n'est jamais proposée, même si la vue la rendait.
    { id: 's4', house_id: 'h9', class_id: 'coaster', docked_city_id: 'k' },
  ];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('garantie en voyage d’une offre de prêt (#1147)', () => {
  it('propose les navires de l’emprunteur au port de la banque, numérotés par classe', async () => {
    await show();
    expect(db.filters).toContainEqual({ house_id: 'h2' });
    expect(screen.getAllByRole('radio').map((radio) => plain(radio.parentElement))).toEqual([
      'Caboteur n° 1 à quai à Kallistè',
      'Caboteur n° 2 à quai à Kallistè',
      'Navire rond à quai à Kallistè',
    ]);
    expect(screen.queryByLabelText('Destination')).toBeNull();
  });

  it('propose les routes du port du navire, avec durée et risque, et rend le navire, son port et la destination', async () => {
    await show();
    fireEvent.click(screen.getByRole('radio', { name: 'Navire rond à quai à Kallistè' }));
    const expected = SHIP_RULES.routes
      .flatMap(({ cities: [a, b] }) => (a === 'kalliste' ? [b] : b === 'kalliste' ? [a] : []))
      .flatMap((slug) => ID_OF[slug] ?? []);
    expect(expected.length).toBeGreaterThan(0);
    expect(destinations().sort()).toEqual(expected.sort());
    expect(voyageReady(picks.at(-1) ?? null, 'h2')).toBe(false);
    const option = [...(screen.getByLabelText('Destination') as HTMLSelectElement).options].find(
      (row) => row.value === 'e',
    );
    expect(plain(option)).toMatch(
      /^Elaia — [\d,]+ h de mer, risque de perte de [\d,]+ % par temps calme$/,
    );
    fireEvent.change(screen.getByLabelText('Destination'), { target: { value: 'e' } });
    expect(picks.at(-1)).toEqual({
      houseId: 'h2',
      shipId: 's3',
      fromCityId: 'k',
      toCityId: 'e',
      ship: 'Navire rond à quai à Kallistè',
    });
    expect(voyageReady(picks.at(-1) ?? null, 'h2')).toBe(true);
    expect(voyageReady(picks.at(-1) ?? null, 'h3')).toBe(false);
    // Un autre navire efface la destination : sa durée et son risque dépendent de sa classe.
    fireEvent.click(screen.getByRole('radio', { name: 'Caboteur n° 1 à quai à Kallistè' }));
    expect(picks.at(-1)).toMatchObject({ shipId: 's1', fromCityId: 'k', toCityId: '' });
    expect((screen.getByLabelText('Destination') as HTMLSelectElement).value).toBe('');
  });

  it('relit la liste chaque minute, et efface le choix d’un navire qui en sort', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const reread = await show();
    fireEvent.click(screen.getByRole('radio', { name: 'Navire rond à quai à Kallistè' }));
    fireEvent.change(screen.getByLabelText('Destination'), { target: { value: 'e' } });
    expect(voyageReady(picks.at(-1) ?? null, 'h2')).toBe(true);
    db.ships = db.ships.filter((ship) => ship.id !== 's3');
    vi.advanceTimersByTime(60_000);
    expect(db.reloads).toBe(1);
    reread();
    expect(picks.at(-1)).toBeNull();
    expect(screen.getByRole('status').textContent).toMatch(
      /n'est plus prêt à partir de votre port/,
    );
    expect(screen.getAllByRole('radio').some((radio) => (radio as HTMLInputElement).checked)).toBe(
      false,
    );
    expect(screen.queryByLabelText('Destination')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Caboteur n° 1 à quai à Kallistè' }));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('dit l’absence de navire à quai, et une lecture en échec avec de quoi relire', async () => {
    db.ships = [];
    await show();
    expect(screen.getByText(/n'a aucun navire prêt à partir du port de votre banque/)).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();
    cleanup();
    db.failed = true;
    await show();
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();
  });
});
