// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from './locales/en.json';
import fr from './locales/fr.json';

const state = vi.hoisted(() => ({
  rows: null as object[] | null,
  failed: false,
  reload: vi.fn(() => Promise.resolve(null)),
  sent: [] as unknown[],
  answers: [] as unknown[],
}));
vi.mock('./data', () => ({
  useRows: () => ({ rows: state.rows, failed: state.failed, reload: state.reload }),
}));
vi.mock('./api', () => ({
  correctBirth: (input: unknown, token: string) => {
    state.sent.push(['correct', input, token]);
    return Promise.resolve(state.answers.shift());
  },
  declareBirth: (input: unknown, token: string) => {
    state.sent.push(['declare', input, token]);
    return Promise.resolve(state.answers.shift());
  },
}));
const { BirthSettings } = await import('./BirthSettings');

async function mount(lng: 'fr' | 'en' = 'fr') {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr }, en: { translation: en } },
    lng,
    interpolation: { escapeValue: false },
  });
  render(
    <I18nextProvider i18n={instance}>
      <BirthSettings accessToken="jeton" />
    </I18nextProvider>,
  );
}
const declared = (year: number, month: number) => [{ birth_year: year, birth_month: month }];
const choose = (month: string, year: string) => {
  fireEvent.change(screen.getByLabelText('Mois de naissance'), { target: { value: month } });
  fireEvent.change(screen.getByLabelText('Année de naissance'), { target: { value: year } });
};
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Corriger ma naissance' }));
const declare = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Déclarer ma naissance' }));
const yearsOffered = () =>
  [...screen.getByLabelText<HTMLSelectElement>('Année de naissance').options]
    .slice(1)
    .map((option) => Number(option.value));
const errorOf = (part: 'month' | 'year') =>
  document.getElementById(`settings-birth-${part}-error`)?.textContent ?? '';

afterEach(() => {
  cleanup();
  Object.assign(state, { rows: null, failed: false, sent: [], answers: [] });
  state.reload.mockClear();
});

describe('Réglages : naissance déclarée (#1227)', () => {
  it('montre le mois et l’année déclarés, et dit que vieillir passe par l’équipe', async () => {
    state.rows = declared(2000, 3);
    await mount();
    expect(screen.getByText('Déclarée : mars 2000.')).toBeTruthy();
    expect(document.getElementById('settings-birth-why')?.textContent).toContain(
      "la vieillir passe par l'équipe",
    );
    // Les années offertes vont de la plus récente à celle déclarée : on ne propose pas de vieillir.
    const years = [...screen.getByLabelText<HTMLSelectElement>('Année de naissance').options]
      .slice(1)
      .map((option) => Number(option.value));
    expect(years[0]).toBe(new Date().getFullYear());
    expect(years.at(-1)).toBe(2000);
  });

  it('dit les mois dans la langue de l’écran', async () => {
    state.rows = declared(2000, 3);
    await mount('en');
    expect(screen.getByText('Declared: March 2000.')).toBeTruthy();
    expect(screen.getByLabelText('Birth month')).toBeTruthy();
  });

  it('envoie la correction à account.correctBirth avec le jeton, puis relit la déclaration', async () => {
    state.rows = declared(2000, 3);
    state.answers = [
      { ok: true, data: { correctedAt: '2026-12-02T10:00:00.000Z' }, replayed: false },
    ];
    await mount();
    choose('5', '2005');
    submit();
    await waitFor(() => expect(state.reload).toHaveBeenCalled());
    expect(state.sent).toEqual([['correct', { birth: { year: 2005, month: 5 } }, 'jeton']]);
    expect(screen.getByText('Votre déclaration est corrigée.')).toBeTruthy();
  });

  it('refuse sans envoi une naissance qui ne rajeunit pas, ou incomplète', async () => {
    state.rows = declared(2000, 3);
    await mount();
    submit();
    expect(errorOf('month')).toContain('Choisissez votre mois et votre année');
    choose('3', '2000');
    submit();
    expect(errorOf('month')).toContain("Seule l'équipe vieillit une déclaration");
    choose('2', '2000');
    submit();
    expect(errorOf('month')).toContain("Seule l'équipe vieillit une déclaration");
    expect(state.sent).toEqual([]);
  });

  it('refuse sans envoi un mois qui n’est pas encore venu', async () => {
    // Seule la date est figée : les minuteries de l'attente asynchrone restent réelles.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
    try {
      state.rows = declared(2000, 3);
      await mount();
      choose('8', '2026');
      submit();
      expect(errorOf('month')).toContain("Ce mois n'est pas encore venu");
      expect(state.sent).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('dit chaque refus sous un seul champ, une seule fois', async () => {
    state.rows = declared(2000, 3);
    await mount();
    const count = (text: string) =>
      screen.queryAllByText((_, node) => node?.textContent === text && node.children.length === 0)
        .length;
    // Année manquante : sous l'année seule.
    fireEvent.change(screen.getByLabelText('Mois de naissance'), { target: { value: '5' } });
    submit();
    expect(errorOf('month')).toBe('');
    expect(errorOf('year')).toContain('Choisissez votre mois et votre année');
    // Date égale à la déclarée : sous le mois seul.
    choose('3', '2000');
    submit();
    expect(errorOf('year')).toBe('');
    const refused = errorOf('month');
    expect(refused).toContain("Seule l'équipe vieillit une déclaration");
    expect(count(refused)).toBe(1);
    expect(state.sent).toEqual([]);
  });

  it('dit le refus de l’API et garde la déclaration affichée', async () => {
    state.rows = declared(2000, 3);
    state.answers = [{ ok: false, error: { code: 'BIRTH_NOT_YOUNGER', message: '-' } }];
    await mount();
    choose('4', '2001');
    submit();
    await waitFor(() => expect(errorOf('month')).toContain('écrivez au support'));
    expect(state.reload).not.toHaveBeenCalled();
    expect(screen.getByText('Déclarée : mars 2000.')).toBeTruthy();
  });

  it('une panne se dit sans code technique', async () => {
    state.rows = declared(2000, 3);
    state.answers = [{ ok: false, error: { code: 'INTERNAL', message: '-' } }];
    await mount();
    choose('4', '2001');
    submit();
    await waitFor(() => expect(errorOf('month')).toContain('Réessayez'));
  });

  it('un compte sans déclaration le lit, et peut en faire une : toutes les années depuis 1900', async () => {
    state.rows = [];
    await mount();
    expect(screen.getByText(/Aucune naissance n'est déclarée/)).toBeTruthy();
    expect(document.getElementById('settings-birth-why')?.textContent).toContain('dès 15 ans');
    expect(screen.queryByRole('button', { name: 'Corriger ma naissance' })).toBeNull();
    const years = yearsOffered();
    expect([years[0], years.at(-1)]).toEqual([new Date().getFullYear(), 1900]);
  });

  it('envoie la déclaration à account.declareBirth avec le jeton, puis relit la déclaration', async () => {
    state.rows = [];
    state.answers = [
      { ok: true, data: { declaredAt: '2026-12-03T10:00:00.000Z' }, replayed: false },
    ];
    state.reload.mockImplementationOnce(() => {
      state.rows = declared(1990, 7);
      return Promise.resolve(null);
    });
    await mount();
    choose('7', '1990');
    declare();
    await waitFor(() => expect(state.reload).toHaveBeenCalled());
    expect(state.sent).toEqual([['declare', { birth: { year: 1990, month: 7 } }, 'jeton']]);
    expect(await screen.findByText('Votre naissance est déclarée.')).toBeTruthy();
  });

  it('refuse sans envoi une déclaration incomplète, ou d’un mois qui n’est pas encore venu', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
    try {
      state.rows = [];
      await mount();
      declare();
      expect(errorOf('month')).toContain('Choisissez votre mois et votre année');
      fireEvent.change(screen.getByLabelText('Mois de naissance'), { target: { value: '8' } });
      declare();
      expect(errorOf('year')).toContain('Choisissez votre mois et votre année');
      choose('8', '2026');
      declare();
      expect(errorOf('month')).toContain("Ce mois n'est pas encore venu");
      expect(state.sent).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('dit le refus d’âge de l’API avec l’âge minimal, sans relire', async () => {
    state.rows = [];
    state.answers = [{ ok: false, error: { code: 'TOO_YOUNG', message: '-' } }];
    await mount();
    choose('1', '2020');
    declare();
    await waitFor(() => expect(errorOf('month')).toContain('Il faut avoir 15 ans révolus'));
    expect(state.reload).not.toHaveBeenCalled();
    expect(screen.getByText(/Aucune naissance n'est déclarée/)).toBeTruthy();
  });

  it('une déclaration faite entre-temps, d’un autre appareil, est relue et se corrige ensuite', async () => {
    state.rows = [];
    state.answers = [{ ok: false, error: { code: 'BIRTH_ALREADY_DECLARED', message: '-' } }];
    state.reload.mockImplementationOnce(() => {
      state.rows = declared(1995, 2);
      return Promise.resolve(null);
    });
    await mount();
    choose('7', '1990');
    declare();
    await waitFor(() => expect(state.reload).toHaveBeenCalled());
    expect(await screen.findByText('Déclarée : février 1995.')).toBeTruthy();
    expect(errorOf('month')).toContain('Une naissance est déjà déclarée');
    expect(screen.getByRole('button', { name: 'Corriger ma naissance' })).toBeTruthy();
    expect(screen.getByLabelText<HTMLSelectElement>('Année de naissance').value).toBe('');
  });

  it('dit la déclaration en anglais', async () => {
    state.rows = [];
    await mount('en');
    expect(screen.getByText(/No birth is declared/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Declare my birth' })).toBeTruthy();
    expect(document.getElementById('settings-birth-why')?.textContent).toContain('from age 15');
  });

  it('dit le chargement et la lecture en échec', async () => {
    await mount();
    expect(screen.getByRole('status').textContent).toBe('Chargement…');
    cleanup();
    state.failed = true;
    await mount();
    expect(screen.getByRole('alert').textContent).toContain('Impossible de lire votre déclaration');
  });
});
