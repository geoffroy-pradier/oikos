// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { initI18n } from '../i18n';
import { INDICATORS } from '../test/fakes';
import { Indicators } from './Indicators';

const adminGet = vi.hoisted(() => vi.fn());
vi.mock('../api', () => ({ adminGet }));

let i18n: Awaited<ReturnType<typeof initI18n>>;
beforeAll(async () => {
  i18n = await initI18n('fr');
});
beforeEach(() => adminGet.mockReset());
afterEach(async () => {
  cleanup();
  await i18n.changeLanguage('fr');
});

const text = (node: Element | null | undefined) => node?.textContent?.replace(/\s/g, ' ');
const show = async (data = INDICATORS) => {
  adminGet.mockResolvedValue({ ok: true, data });
  render(<Indicators accessToken="t" />);
  await screen.findByRole('heading', { name: 'Rétention à 1 jour' });
};
const card = (name: string) => screen.getByRole('heading', { name }).closest('li');

it('lit la route des indicateurs et montre valeur, cible, état et effectif de chacun', async () => {
  await show();
  expect(adminGet).toHaveBeenCalledWith('indicators', 't');
  expect(text(card('Rétention à 1 jour'))).toBe(
    'Rétention à 1 jour66,7 %Cible : 40 % ou plusCible tenue2 sur 3 joueurs',
  );
  expect(text(card('Joueurs actifs ayant voté ou écrit'))).toContain('Cible : 50 % ou plus');
  expect(text(card('Coût IA par joueur actif, sur 30 jours'))).toBe(
    'Coût IA par joueur actif, sur 30 jours0,0875 €Cible : moins de 0,10 €Cible tenue0,70 € pour 8 joueurs actifs',
  );
});

it('annonce par une alerte écrite la cible non tenue, avec un lien vers sa fiche', async () => {
  await show();
  const alert = screen.getByRole('alert');
  // Le titre est dans la région annoncée : la ligne seule ne dit pas que la cible n'est pas tenue.
  expect(text(within(alert).getByRole('heading'))).toBe("Alerte : 1 cible n'est pas tenue");
  expect(text(within(alert).getByRole('listitem'))).toBe(
    'Rétention à 7 jours : 10 %. Cible : 20 % ou plus.',
  );
  expect(within(alert).getByRole('link').getAttribute('href')).toBe('#indicator-retention7');
  expect(screen.getByText("Alerte : 1 cible n'est pas tenue")).toBeTruthy();
});

it('dit non mesuré, sans valeur ni zéro, un indicateur sans source en base, et inconnu un sans joueur', async () => {
  await show();
  expect(text(card('Sessions par joueur actif et par jour'))).toBe(
    "Sessions par joueur actif et par jourInconnuCible : 3 ou plusNon mesuréAucune source de sessions en base : rien n'est estimé.",
  );
  expect(text(card('Joueurs actifs engagés dans un contrat avec un autre joueur'))).toBe(
    'Joueurs actifs engagés dans un contrat avec un autre joueurInconnuCible : 30 % ou plusInconnu : aucun joueur à compter0 sur 0 joueur',
  );
});

it("sans cible manquée, aucune alerte n'est affichée", async () => {
  await show({
    ...INDICATORS,
    indicators: INDICATORS.indicators.filter((row) => row.status !== 'missed'),
  });
  expect(screen.queryByRole('alert')).toBeNull();
});

it('se lit en anglais, les pourcentages et les montants suivant la langue', async () => {
  await i18n.changeLanguage('en');
  adminGet.mockResolvedValue({ ok: true, data: INDICATORS });
  render(<Indicators accessToken="t" />);
  await screen.findByRole('heading', { name: 'Retention at 1 day' });
  expect(text(card('AI cost per active player, over 30 days'))).toContain(
    '€0.0875Target: less than €0.10',
  );
  expect(screen.getByText('Alert: 1 target is not met')).toBeTruthy();
  expect(text(card('Sessions per active player per day'))).toContain('Not measured');
});

it("montre l'échec de lecture et le rechargement, sans rien inventer", async () => {
  adminGet.mockResolvedValue({ ok: false, code: 'INTERNAL' });
  render(<Indicators accessToken="t" />);
  await waitFor(() => expect(screen.getByRole('button', { name: /Réessayer|Retry/ })).toBeTruthy());
  expect(screen.queryByRole('list')).toBeNull();
  adminGet.mockResolvedValue({ ok: true, data: INDICATORS });
  fireEvent.click(screen.getByRole('button', { name: /Réessayer|Retry/ }));
  expect(await screen.findByRole('heading', { name: 'Rétention à 1 jour' })).toBeTruthy();
});
