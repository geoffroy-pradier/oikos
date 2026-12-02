// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';
import en from '../locales/en.json';
import fr from '../locales/fr.json';
import { AtSea } from './AtSea';

afterEach(cleanup);

const voyage = {
  id: 'v1',
  ship_id: 's1',
  name: 'Naïs',
  from_city_id: 'k',
  to_city_id: 'e',
  departed_at: '2026-11-17T08:00:00.000Z',
  arrives_at: '2026-11-17T16:30:00.000Z',
  arrived_at: null,
  cargo: [{ goodId: 'wheat', quantity: 12_345 }],
  cargo_lost: null,
};

async function show(language: 'fr' | 'en') {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr }, en: { translation: en } },
    lng: language,
    interpolation: { escapeValue: false },
  });
  render(
    <I18nextProvider i18n={instance}>
      <AtSea
        voyages={[voyage]}
        cityName={(id) => (id === 'k' ? 'Kallistè' : 'Elaia')}
        now={new Date('2026-11-17T12:00:00.000Z')}
      />
    </I18nextProvider>,
  );
}

// Onglet Carte, formats suivant la langue du compte (#757) : quantité, pourcentage d'avancement et heure d'arrivée.
describe('navires en mer, selon la langue', () => {
  it('en anglais : milliers à la virgule, pourcentage et date à l’anglaise', async () => {
    await show('en');
    const text = document.body.textContent ?? '';
    expect(text).toContain('12,345');
    expect(text).toContain('arriving');
    expect(text).toContain(
      new Intl.DateTimeFormat('en', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(voyage.arrives_at)),
    );
    expect(text).not.toMatch(/arrivée|Blé|\d\s\d{3}/);
  });

  it('en français : le même écran garde ses formats français', async () => {
    await show('fr');
    expect(document.body.textContent).toMatch(/12\s345/);
  });
});
