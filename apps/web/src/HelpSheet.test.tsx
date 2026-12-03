// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';
import { HelpSheet } from './HelpSheet';
import { HELP_SCREENS } from './help';
import en from './locales/en.json';
import fr from './locales/fr.json';

async function show(lng: 'fr' | 'en') {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    lng,
    resources: { fr: { translation: fr }, en: { translation: en } },
    interpolation: { escapeValue: false },
  });
  return render(
    <I18nextProvider i18n={instance}>
      <HelpSheet screen="home" />
    </I18nextProvider>,
  );
}

afterEach(cleanup);

describe('HelpSheet', () => {
  it('ouvre au clavier une feuille qui nomme chaque terme, et rend le foyer au bouton', async () => {
    await show('fr');
    const button = screen.getByRole('button', { name: 'Aide sur cet écran' });
    expect(screen.queryByRole('dialog')).toBeNull();
    button.focus();
    fireEvent.click(button);
    const dialog = screen.getByRole('dialog', { name: 'Aide' });
    expect(within(dialog).getAllByRole('term')).toHaveLength(HELP_SCREENS.home.length);
    expect(within(dialog).getByText('Timè')).toBeTruthy();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it("dit l'Hybris comme une jauge cachée, sans chiffre et existe en anglais", async () => {
    await show('en');
    fireEvent.click(screen.getByRole('button', { name: 'Help on this screen' }));
    const dialog = screen.getByRole('dialog', { name: 'Help' });
    expect(within(dialog).getByText('Hubris')).toBeTruthy();
    expect(within(dialog).getByText(/hidden gauge/).textContent).not.toMatch(/\d/);
  });
});
