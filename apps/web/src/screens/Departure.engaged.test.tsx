// @vitest-environment jsdom
import { INITIAL_CONFIG, type GameConfig } from '@oikos/config';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ShipRow } from '../fleet';
import { HouseProvider } from '../house';
import en from '../locales/en.json';
import fr from '../locales/fr.json';
import { parseShipRules, type ShipRules } from '../ship-rules';

// Départ et galères engagées (#1563, suite de #1327) : une galère engagée dans un conflit en cours n'est proposée ni en
// tête ni en escorte, et l'écran la nomme.
vi.mock('../data', () => ({
  useRows: (view: string) => ({
    rows:
      view === 'my_graces' ? [] : [{ city_id: 'k', good_id: 'wheat', quantity: 100, reserved: 0 }],
    failed: false,
    reload: () => Promise.resolve(null),
  }),
}));
vi.mock('../api', () => ({ departVoyage: vi.fn() }));
const { Departure } = await import('./Departure');

const SLUGS = new Map(Object.entries({ k: 'kalliste', e: 'elaia', a: 'ampelos', h: 'halos' }));
const RULES = parseShipRules({ ships: (INITIAL_CONFIG as GameConfig).ships }) as ShipRules;
const ship = (id: string, class_id: string, engaged?: string | null): ShipRow => ({
  id,
  class_id,
  docked_city_id: 'k',
  laid_up_at: null,
  ...(engaged !== undefined && { engaged_conflict_id: engaged }),
});
const NBSP = ' ';

async function mount(lead: ShipRow, others: ShipRow[], language: 'fr' | 'en' = 'fr') {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr }, en: { translation: en } },
    lng: language,
    interpolation: { escapeValue: false },
  });
  const names = { k: 'Kallistè', e: 'Elaia', a: 'Ampélos', h: 'Halos' };
  render(
    <I18nextProvider i18n={instance}>
      <HouseProvider
        value={{
          id: 'h1',
          name: 'Test',
          cityId: 'k',
          accessToken: 't',
          cityName: 'Kallistè',
          cityNames: names,
          citizenshipStatus: 'metic',
        }}
      >
        <Departure
          ship={{ ...lead, docked_city_id: 'k' }}
          shipName="Caboteur"
          rules={RULES}
          slugs={SLUGS}
          voyageCounts={new Map()}
          onDone={() => Promise.resolve()}
          fleet={[lead, ...others]}
          nameOf={(row) => `Galère ${row.id}`}
        />
      </HouseProvider>
    </I18nextProvider>,
  );
}
const next = (label: string) => fireEvent.click(screen.getByRole('button', { name: label }));
const plain = (element: HTMLElement) => (element.textContent ?? '').replaceAll(NBSP, ' ');
afterEach(cleanup);

// Le test lit le fichier brut : la configuration de vitest remplace l'espace insécable par une espace à l'import.
it('les textes français mettent une espace insécable avant « : »', () => {
  const raw = JSON.parse(
    readFileSync(join(process.cwd(), 'src/locales/fr.json'), 'utf8'),
  ) as typeof fr;
  for (const text of [
    raw.departure.escort.engaged_one,
    raw.departure.escort.engaged_other,
    raw.departure.engagedShip,
  ])
    expect(text).toMatch(/\u00a0:/);
});

describe('départ et galères engagées (#1563)', () => {
  it('une galère engagée n’est pas proposée en escorte, et l’étape la nomme', async () => {
    await mount(ship('c1', 'coaster'), [
      ship('g1', 'galley', 'k1'),
      ship('g2', 'galley', null),
      ship('g3', 'galley'),
    ]);
    fireEvent.click(screen.getByLabelText(/Elaia/));
    next(fr.departure.next);
    const offered = screen.getAllByRole('checkbox');
    expect(offered).toHaveLength(2);
    expect(screen.queryByRole('checkbox', { name: /Galère g1/ })).toBeNull();
    expect(screen.getByRole('checkbox', { name: /Galère g2/ })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: /Galère g3/ })).toBeTruthy();
    const note = screen.getByText(/^Engagée dans un conflit en cours/);
    expect(plain(note)).toBe(
      'Engagée dans un conflit en cours, elle ne part pas avec le navire : Galère g1.',
    );
  });

  it('toutes les galères engagées : aucune case, toutes nommées (en anglais)', async () => {
    await mount(
      ship('c1', 'coaster'),
      [ship('g1', 'galley', 'k1'), ship('g2', 'galley', 'k2')],
      'en',
    );
    fireEvent.click(screen.getByLabelText(/Elaia/));
    next(en.departure.next);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(plain(screen.getByText(/^Engaged in a conflict/))).toBe(
      'Engaged in a conflict in progress, they do not sail with the ship: Galère g1 and Galère g2.',
    );
  });

  it('aucune galère engagée : pas de mention', async () => {
    await mount(ship('c1', 'coaster'), [ship('g1', 'galley', null)]);
    fireEvent.click(screen.getByLabelText(/Elaia/));
    next(fr.departure.next);
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    expect(screen.queryByText(/Engagée dans un conflit/)).toBeNull();
  });

  it('le navire de tête engagé : aucun formulaire, l’écran le dit', async () => {
    await mount(ship('g1', 'galley', 'k1'), []);
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByRole('button', { name: fr.departure.next })).toBeNull();
    expect(plain(screen.getByRole('status'))).toBe(
      "Caboteur est engagée dans un conflit en cours : elle reste à quai jusqu'à sa fin et ne peut pas partir.",
    );
  });
});
