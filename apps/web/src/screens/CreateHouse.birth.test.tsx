// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../locales/en.json';
import fr from '../locales/fr.json';

const sent = vi.hoisted(() => ({ inputs: [] as unknown[], answers: [] as unknown[] }));
vi.mock('../api', () => ({
  createHouse: (input: unknown) => {
    sent.inputs.push(input);
    return Promise.resolve(sent.answers.shift());
  },
}));
vi.mock('../data', () => ({
  useRows: () => ({ rows: null, failed: false, reload: () => undefined }),
  useSiteRules: () => ({ rules: null }),
}));
const { CreateHouse } = await import('./CreateHouse');

async function mount(lng: 'fr' | 'en' = 'fr') {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr }, en: { translation: en } },
    lng,
    interpolation: { escapeValue: false },
  });
  const cities = [{ id: 'k', worldId: 'w', slug: 'kalliste', name: 'Kallistè' }];
  render(
    <I18nextProvider i18n={instance}>
      <CreateHouse cities={cities} accessToken="t" onCreated={() => Promise.resolve()} />
    </I18nextProvider>,
  );
  const name = screen.getByRole('textbox');
  fireEvent.change(name, { target: { value: 'Alcméonides' } });
  fireEvent.keyDown(name, { key: 'Enter' });
}
const next = () => fireEvent.click(screen.getByRole('button', { name: /^(Continuer|Continue)$/ }));
const month = () => screen.getByLabelText<HTMLSelectElement>('Mois de naissance');
/** Refus de l'étape, dit sous le champ à reprendre (région vivante du champ). */
const birthAlert = (field: 'month' | 'year' = 'month') =>
  document.getElementById(`birth-${field}-error`)?.textContent ?? '';
const year = () => screen.getByLabelText<HTMLSelectElement>('Année de naissance');
function choose(m: string, y: string) {
  fireEvent.change(month(), { target: { value: m } });
  fireEvent.change(year(), { target: { value: y } });
}
/** De l'étape de l'âge à la fondation : blason, cité, récapitulatif. */
function found() {
  next();
  next();
  fireEvent.click(screen.getByRole('radio', { name: 'Kallistè' }));
  next();
  fireEvent.click(screen.getByRole('button', { name: 'Fonder la maison' }));
}
afterEach(() => {
  cleanup();
  sent.inputs = [];
  sent.answers = [];
});

describe('fondation : mois et année de naissance (#750)', () => {
  it('l’étape dit pourquoi elle demande la naissance, et seulement le mois et l’année', async () => {
    await mount();
    expect(screen.getByRole('heading', { name: /Étape 2 sur 5/ }).textContent).toContain(
      'Votre âge',
    );
    const why = document.getElementById('birth-why')?.textContent;
    expect(why).toContain('dès 15 ans, âge du consentement numérique en France');
    expect(why).toContain('achats sont réservés aux majeurs');
    expect(month().getAttribute('aria-describedby')).toContain('birth-why');
    expect(screen.queryByLabelText(/jour/i)).toBeNull();
    // Douze mois nommés dans la langue de l'écran, des années de la plus récente à 1900.
    const months = [...month().options].slice(1).map((option) => option.textContent);
    expect(months).toHaveLength(12);
    expect(months[2]).toBe('mars');
    const years = [...year().options].slice(1).map((option) => Number(option.value));
    expect(years[0]).toBe(new Date().getFullYear());
    expect(years.at(-1)).toBe(1900);
  });

  it('sans choix, l’étape ne passe pas et le dit ; un choix complet efface l’erreur et avance', async () => {
    await mount();
    fireEvent.change(month(), { target: { value: '3' } });
    next();
    expect(birthAlert('year')).toBe('Choisissez votre mois et votre année de naissance.');
    expect(year().getAttribute('aria-invalid')).toBe('true');
    expect(month().getAttribute('aria-invalid')).toBeNull();
    expect(year().getAttribute('aria-describedby')).toBe('birth-why birth-year-error');
    fireEvent.change(year(), { target: { value: '2008' } });
    expect(birthAlert('year')).toBe('');
    expect(year().getAttribute('aria-invalid')).toBeNull();
    next();
    expect(screen.getByRole('heading', { name: /Étape 3 sur 5/ })).toBeTruthy();
  });

  it('un mois qui n’est pas encore venu ne part pas, et le dit sous le mois', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-15T12:00:00Z'));
    try {
      await mount();
      choose('4', '2026');
      next();
      expect(birthAlert()).toBe(
        "Ce mois n'est pas encore venu : choisissez votre mois et votre année de naissance.",
      );
      expect(month().getAttribute('aria-invalid')).toBe('true');
      choose('3', '2026');
      next();
      expect(screen.getByRole('heading', { name: /Étape 3 sur 5/ })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('envoie le mois et l’année en nombres, et le récapitulatif les reprend', async () => {
    sent.answers.push({ ok: true, data: {} });
    await mount();
    choose('3', '2008');
    next();
    next();
    fireEvent.click(screen.getByRole('radio', { name: 'Kallistè' }));
    next();
    expect(screen.getByText('Naissance').nextElementSibling?.textContent).toBe('mars 2008');
    fireEvent.click(screen.getByRole('button', { name: 'Fonder la maison' }));
    await waitFor(() => expect(sent.inputs).toHaveLength(1));
    expect(sent.inputs[0]).toMatchObject({ birth: { year: 2008, month: 3 } });
  });

  it('trop jeune : retour à l’étape de l’âge, avec la raison et le foyer sur le mois', async () => {
    sent.answers.push({ ok: false, error: { code: 'TOO_YOUNG', message: '' } });
    await mount();
    choose('12', String(new Date().getFullYear() - 15));
    found();
    await waitFor(() =>
      expect(birthAlert()).toBe(
        'Il faut avoir 15 ans révolus pour fonder une maison, le mois de naissance compté en entier : ' +
          "rien n'a été enregistré.",
      ),
    );
    expect(screen.getByRole('heading', { name: /Étape 2 sur 5/ })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(month()));
    expect(month().getAttribute('aria-invalid')).toBe('true');
    expect(month().getAttribute('aria-describedby')).toBe('birth-why birth-month-error');
    // Le choix est gardé : corrigé, il repart.
    expect(month().value).toBe('12');
  });

  it('en anglais : libellés, raison et mois traduits', async () => {
    await mount('en');
    expect(screen.getByLabelText('Birth month')).toBeTruthy();
    expect(screen.getByLabelText('Birth year')).toBeTruthy();
    expect(document.getElementById('birth-why')?.textContent).toContain(
      'from age 15, the age of digital consent in France',
    );
    const march = screen.getByLabelText<HTMLSelectElement>('Birth month').options[3];
    expect(march?.textContent).toBe('March');
  });
});
