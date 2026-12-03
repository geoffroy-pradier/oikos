// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IncomeRow } from '../accounts';
import en from '../locales/en.json';
import fr from '../locales/fr.json';
import { HomeFigures } from './HomeFigures';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a href="/agora">{children}</a>,
}));

// Une semaine : dotation il y a dix jours, +12 oboles hier ; aujourd'hui, 48 de ventes et 30 de charges.
const history = Array.from({ length: 14 }, (_, i) => ({
  day: 100 + i,
  balance: i < 12 ? 588 : 600,
  net: i === 12 ? 12 : 0,
}));
const today = { sales: 48, purchases: 0, taxes: 0, upkeep: -30, operating_result: 18 } as IncomeRow;
const sheet = { treasury: 600, escrow: 0, stockValue: 240, unpricedStocks: 2, total: 840 };

async function show(
  props: Partial<Parameters<typeof HomeFigures>[0]> = {},
  language: 'fr' | 'en' = 'fr',
) {
  const instance = i18next.createInstance();
  await instance
    .use(initReactI18next)
    .init({ resources: { fr: { translation: fr }, en: { translation: en } }, lng: language });
  render(
    <I18nextProvider i18n={instance}>
      <HomeFigures
        figures={{ history, today, sheet, failed: false, reload: vi.fn() }}
        balance={600}
        held={30}
        orders={{ buys: 1, sells: 0 }}
        sites={{ running: 1, total: 2, workers: 4, posted: 1 }}
        {...props}
      />
    </I18nextProvider>,
  );
}
afterEach(cleanup);

describe('chiffres clés du tableau de bord', () => {
  it('la courbe de trésorerie a une largeur relative : en rem seul, une police à 260 % ferait déborder la carte', async () => {
    await show();
    const chart = screen.getByText('+2 drachmes').closest('p')?.querySelector('svg');
    const classes = (chart?.getAttribute('class') ?? '').split(' ');
    expect(chart).toBeTruthy();
    expect(classes).toContain('w-[35%]');
    expect(classes).toContain('max-w-32');
    expect(classes).not.toContain('w-32');
  });

  it('trésorerie, sa variation sur 7 jours par la forme, le séquestre et l’agora ; trois autres cartes', async () => {
    await show();
    expect(screen.getByRole('region', { name: fr.home.figures.title })).toBeTruthy();
    expect(screen.getByText('100 drachmes')).toBeTruthy();
    expect(screen.getByText('+2 drachmes').parentElement?.textContent).toBe(
      '▲ +2 drachmes sur 7 jours',
    );
    expect(screen.getByText(/^plus 5 drachmes au séquestre/)).toBeTruthy();
    expect(screen.getByText(/^Ordres ouverts à l'agora : 1 achat, 0 vente\./)).toBeTruthy();
    const card = (label: string) => screen.getByText(label).closest('section')?.textContent;
    expect(card(fr.home.figures.today)).toContain(
      '+3 drachmesVentes 8 drachmes · charges 5 drachmes',
    );
    expect(card(fr.home.figures.stocks)).toContain('40 drachmes2 stocks sans prix observé');
    expect(card(fr.home.figures.sites)).toContain('1 sur 24 travailleurs · 1 intendant');
  });

  it('rien de lu : des tirets, jamais un zéro inventé ; aucun mouvement aujourd’hui : un résultat nul', async () => {
    await show({
      figures: {
        history: null,
        today: undefined,
        sheet: undefined,
        failed: false,
        reload: vi.fn(),
      },
      balance: undefined,
      orders: null,
      sites: null,
      held: 0,
    });
    expect(screen.getAllByText('—')).toHaveLength(4);
    // Ni séquestre ni ordres lus : pas de ligne de détail vide sous les cartes.
    expect(screen.queryByTestId('treasury-detail')).toBeNull();
    expect(screen.queryByText(/sur 7 jours/)).toBeNull();
    cleanup();
    await show({ figures: { history, today: null, sheet, failed: false, reload: vi.fn() } });
    expect(screen.getByText(fr.home.figures.today).closest('section')?.textContent).toContain(
      '0 obole',
    );
  });

  // Formats suivant la langue du compte (#757) : séparateur de milliers, pluriel et unité de la monnaie.
  it('en anglais : nombres et montants à l’anglaise, aucun mot français', async () => {
    await show({ balance: 1_234_567, held: 0, orders: null }, 'en');
    const text = document.body.textContent ?? '';
    expect(text).toContain('205,761 drachmas 1 obol');
    expect(text).not.toMatch(/drachmes|obole\b|\d\s\d{3}/);
  });
});
