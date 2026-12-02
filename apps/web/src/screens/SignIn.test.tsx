// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../locales/en.json';
import fr from '../locales/fr.json';

/** `failing` : statut HTTP du refus de Supabase Auth, ou `false` pour un envoi réussi. */
const auth = vi.hoisted(() => ({
  failing: false as number | false,
  sent: [] as string[],
  data: [] as unknown[],
}));
vi.mock('../supabase', () => ({
  supabase: {
    auth: {
      signInWithOtp: ({ email, options }: { email: string; options: { data: unknown } }) => {
        auth.sent.push(email);
        auth.data.push(options.data);
        const status = auth.failing;
        return Promise.resolve({
          error: status ? Object.assign(new Error('boom'), { status }) : null,
        });
      },
    },
  },
}));
const { SignIn } = await import('./SignIn');

async function mount(language: 'fr' | 'en' = 'fr') {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr }, en: { translation: en } },
    lng: language,
    interpolation: { escapeValue: false },
  });
  render(
    <I18nextProvider i18n={instance}>
      <SignIn />
    </I18nextProvider>,
  );
  const labels =
    language === 'en'
      ? ['Email address', 'Send me the link']
      : ['Adresse e-mail', 'Recevoir le lien'];
  fireEvent.change(screen.getByLabelText(labels[0] as string), {
    target: { value: 'a@example.test' },
  });
  fireEvent.click(screen.getByRole('button', { name: labels[1] as string }));
}
afterEach(() => {
  cleanup();
  auth.failing = false;
  auth.sent = [];
  auth.data = [];
});

describe('connexion', () => {
  it('le lien est demandé dans la langue de l’écran, que lit le gabarit du courriel (#757)', async () => {
    await mount('en');
    await waitFor(() => expect(auth.data).toEqual([{ locale: 'en' }]));
    auth.data = [];
    cleanup();
    await mount('fr');
    await waitFor(() => expect(auth.data).toEqual([{ locale: 'fr' }]));
  });

  it('lien envoyé : l’adresse est confirmée, sans erreur sur le champ', async () => {
    await mount();
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('a@example.test'));
    expect(auth.sent).toEqual(['a@example.test']);
    expect(screen.getByLabelText('Adresse e-mail').getAttribute('aria-invalid')).toBeNull();
  });

  it('échec d’envoi : le message est sous le champ, qu’il décrit et marque invalide', async () => {
    auth.failing = 500;
    await mount();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe("L'envoi a échoué. Réessayez dans un instant.");
    const field = screen.getByLabelText('Adresse e-mail');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field.getAttribute('aria-describedby')).toBe(alert.id);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('refus de débit (429) : l’écran le dit, sans promettre un nouvel essai « dans un instant »', async () => {
    auth.failing = 429;
    await mount();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(
      'Trop de demandes de lien en peu de temps. Réessayez dans quelques minutes.',
    );
    expect(screen.getByLabelText('Adresse e-mail').getAttribute('aria-describedby')).toBe(alert.id);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('l’illustration d’accueil est décorative : aucun nom accessible en plus du titre', async () => {
    await mount();
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe("Entrer dans l'Archipel");
  });
});
