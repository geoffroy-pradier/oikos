// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from 'i18next';
import { initI18n } from './i18n';

// Refus du jeton par l'API (#565) : la session est d'abord renouvelée (jeton expiré au réveil de l'appareil) ;
// si Supabase Auth refuse (compte effacé par une remise à zéro de la base), retour à la connexion. L'appel part par
// le vrai `sendCommand`.
type Listener = (event: string, session: unknown) => void;
const auth = vi.hoisted(() => ({
  session: null as unknown,
  listener: null as Listener | null,
  signOuts: [] as unknown[],
  /** Réponse de Supabase Auth au renouvellement : refusé (compte effacé), accordé, ou injoignable. */
  refresh: 'refused' as 'refused' | 'renewed' | 'unreachable',
  refreshes: 0,
  /** Langue du compte, lue par `my_locale` (#756). */
  locale: 'fr',
  /** Lectures en échec (réseau coupé, #1479). */
  down: false,
}));
function emit(event: string, session: unknown) {
  auth.session = session;
  auth.listener?.(event, session);
}
/** Lecture de Supabase : aucune maison pour ce compte, le monde servi, une cité, et la langue du compte (#756). */
function rows(table: string) {
  const result = auth.down
    ? { data: null, error: { message: 'Failed to fetch' } }
    : table === 'worlds'
      ? { data: { id: 'w' }, error: null }
      : table === 'cities'
        ? { data: [{ id: 'k', worldId: 'w', slug: 'kalliste', name: 'Kallistè' }], error: null }
        : table === 'my_locale'
          ? { data: { locale: auth.locale }, error: null }
          : { data: null, error: null };
  const query = {
    select: () => query,
    eq: () => query,
    order: () => query,
    limit: () => query,
    maybeSingle: () => Promise.resolve(result),
    then: (...next: Parameters<Promise<typeof result>['then']>) =>
      Promise.resolve(result).then(...next),
  };
  return query;
}
vi.mock('./supabase', () => ({
  supabase: {
    auth: {
      getSession: () => Promise.resolve({ data: { session: auth.session } }),
      onAuthStateChange: (listener: Listener) => {
        auth.listener = listener;
        return { data: { subscription: { unsubscribe: () => undefined } } };
      },
      // Comme le client de Supabase Auth : un renouvellement refusé retire la session et l'annonce lui-même.
      refreshSession: () => {
        auth.refreshes += 1;
        if (auth.refresh === 'renewed') {
          const next = session(`renouvelé-${auth.refreshes}`);
          emit('TOKEN_REFRESHED', next);
          return Promise.resolve({ data: { session: next, user: next.user }, error: null });
        }
        if (auth.refresh === 'unreachable') {
          const error = new AuthRetryableFetchError('Failed to fetch', 0);
          return Promise.resolve({ data: { session: null, user: null }, error });
        }
        emit('SIGNED_OUT', null);
        const error = new AuthApiError('Invalid Refresh Token', 400, 'refresh_token_not_found');
        return Promise.resolve({ data: { session: null, user: null }, error });
      },
      signOut: (options?: unknown) => {
        auth.signOuts.push(options);
        emit('SIGNED_OUT', null);
        return Promise.resolve({ error: null });
      },
    },
    from: rows,
  },
}));
const navigate = vi.hoisted(() => vi.fn());
vi.mock('./router', () => ({ router: { navigate } }));
vi.mock('./data', () => ({
  useRows: () => ({ rows: null, failed: false, reload: () => undefined }),
  useSiteRules: () => ({ rules: null }),
}));
const { App } = await import('./App');
const { forgetRenewals } = await import('./session');

/** Session au format de Supabase Auth : le jeton porte son expiration (`exp`), une heure plus tard. */
const session = (id: string) => ({
  access_token: `${id}.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }))}.sig`,
  user: { id },
});
const tokenNow = () => (auth.session as { access_token: string }).access_token;
const sentTokens = (fetchImpl: ReturnType<typeof answers>) =>
  fetchImpl.mock.calls.map(([, init]) => new Headers(init?.headers).get('authorization'));
/** Réponses successives de l'API ; la dernière se répète. */
function answers(...replies: [status: number, body: unknown][]) {
  let call = 0;
  const fetchImpl = vi.fn<typeof fetch>(async () => {
    const [status, body] = replies[Math.min(call++, replies.length - 1)] ?? [500, null];
    return new Response(JSON.stringify(body), { status });
  });
  vi.stubGlobal('fetch', fetchImpl);
  return fetchImpl;
}
const REFUSED = [401, { ok: false, error: { code: 'UNAUTHENTICATED', message: '' } }] as const;
async function foundHouse() {
  fireEvent.change(await screen.findByLabelText('Nom de la maison'), {
    target: { value: 'Alcméonides' },
  });
  // Nom, âge, blason, cité, récapitulatif : le bouton Continuer mène d'une étape à la suivante.
  fireEvent.click(screen.getByRole('button', { name: 'Continuer' }));
  fireEvent.change(screen.getByLabelText('Mois de naissance'), { target: { value: '3' } });
  fireEvent.change(screen.getByLabelText('Année de naissance'), { target: { value: '2000' } });
  for (let step = 0; step < 2; step++) {
    fireEvent.click(screen.getByRole('button', { name: 'Continuer' }));
  }
  fireEvent.click(screen.getByRole('radio', { name: 'Kallistè' }));
  fireEvent.click(screen.getByRole('button', { name: 'Continuer' }));
  fireEvent.click(screen.getByRole('button', { name: 'Fonder la maison' }));
}
const ENDED =
  "Votre session a pris fin : ce compte n'est plus reconnu, ou sa connexion a expiré. " +
  'Reconnectez-vous pour continuer.';

beforeAll(async () => {
  await initI18n('fr');
});
beforeEach(() => {
  forgetRenewals();
  Object.assign(auth, {
    session: session('effacé'),
    listener: null,
    signOuts: [],
    refresh: 'refused',
    refreshes: 0,
    locale: 'fr',
    down: false,
  });
  window.localStorage.clear();
  navigate.mockReset();
});
afterEach(async () => {
  cleanup();
  await i18n.changeLanguage('fr');
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('session refusée par l’API', () => {
  it('compte effacé : renouvellement refusé, la session se ferme, la connexion dit pourquoi et prend le foyer', async () => {
    const fetchImpl = answers([...REFUSED]);
    render(<App />);
    await foundHouse();

    expect(await screen.findByRole('heading', { name: "Entrer dans l'Archipel" })).toBeTruthy();
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(auth.refreshes).toBe(1);
    // Fermée sur cet appareil seulement : le serveur d'authentification ne connaît plus le compte.
    expect(auth.signOuts).toEqual([{ scope: 'local' }]);
    // L'adresse revient à l'accueil : le compte suivant n'hérite pas de l'écran en cours.
    expect(navigate).toHaveBeenCalledWith({ to: '/' });
    // Le bandeau hors ligne est une région vivante toujours montée, vide en ligne (#1479).
    const notice = screen.getAllByRole('status').find((region) => region.textContent) ?? null;
    expect(notice?.textContent).toBe(ENDED);
    const email = screen.getByLabelText('Adresse e-mail');
    expect(document.activeElement).toBe(email);
    expect(email.getAttribute('aria-describedby')).toBe(notice?.id);
    expect(screen.queryByRole('button', { name: 'Se déconnecter' })).toBeNull();
  });

  it('la connexion suivante efface l’avis : une déconnexion ordinaire n’en montre aucun', async () => {
    answers([...REFUSED]);
    render(<App />);
    await foundHouse();
    await screen.findByText(ENDED);

    emit('SIGNED_IN', session('nouveau'));
    fireEvent.click(await screen.findByRole('button', { name: 'Se déconnecter' }));
    expect(await screen.findByRole('heading', { name: "Entrer dans l'Archipel" })).toBeTruthy();
    expect(screen.queryByText(ENDED)).toBeNull();
    expect(screen.queryAllByRole('status').filter((region) => region.textContent)).toEqual([]);
    expect(document.activeElement).not.toBe(screen.getByLabelText('Adresse e-mail'));
  });

  it('jeton expiré mais renouvelable : la session reste, la commande renvoyée part avec le jeton neuf', async () => {
    auth.refresh = 'renewed';
    const taken = { ok: false, error: { code: 'HOUSE_NAME_TAKEN', message: '' } };
    const fetchImpl = answers([...REFUSED], [409, taken]);
    const first = tokenNow();
    render(<App />);
    await foundHouse();
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain(
        'Votre session doit être renouvelée : réessayez dans un instant.',
      ),
    );
    expect(auth.refreshes).toBe(1);
    expect(auth.signOuts).toEqual([]);
    expect(navigate).not.toHaveBeenCalled();
    expect(screen.queryByText(ENDED)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Fonder la maison' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('Ce nom est déjà porté'),
    );
    expect(sentTokens(fetchImpl)).toEqual([`Bearer ${first}`, `Bearer ${tokenNow()}`]);
    expect(auth.refreshes).toBe(1);
    expect(auth.signOuts).toEqual([]);
  });

  it('l’API refuse aussi le jeton neuf : un seul renouvellement, puis déconnexion avec l’avis', async () => {
    auth.refresh = 'renewed';
    const fetchImpl = answers([...REFUSED]);
    render(<App />);
    await foundHouse();
    await waitFor(() => expect(auth.refreshes).toBe(1));
    await screen.findByRole('alert');
    expect(auth.signOuts).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: 'Fonder la maison' }));
    expect(await screen.findByText(ENDED)).toBeTruthy();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(auth.refreshes).toBe(1);
    expect(auth.signOuts).toEqual([{ scope: 'local' }]);
    expect(navigate).toHaveBeenCalledWith({ to: '/' });
  });

  it('jeton renouvelé refusé après son expiration : nouveau renouvellement, sans déconnexion', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-19T08:00:00Z'));
    auth.refresh = 'renewed';
    const fetchImpl = answers([...REFUSED]);
    render(<App />);
    await foundHouse();
    await waitFor(() => expect(auth.refreshes).toBe(1));
    await screen.findByRole('alert');
    const renewed = tokenNow();

    // Appareil endormi deux heures : le jeton issu du renouvellement a expiré, il se renouvelle à son tour.
    vi.setSystemTime(new Date('2026-11-19T10:00:00Z'));
    fireEvent.click(screen.getByRole('button', { name: 'Fonder la maison' }));
    await waitFor(() => expect(auth.refreshes).toBe(2));
    expect(sentTokens(fetchImpl)[1]).toBe(`Bearer ${renewed}`);
    expect(tokenNow()).not.toBe(renewed);
    expect(auth.signOuts).toEqual([]);
    expect(navigate).not.toHaveBeenCalled();

    // Le jeton neuf, valide, refusé à son tour : la session se ferme, sans troisième renouvellement.
    fireEvent.click(screen.getByRole('button', { name: 'Fonder la maison' }));
    expect(await screen.findByText(ENDED)).toBeTruthy();
    expect(auth.refreshes).toBe(2);
    expect(auth.signOuts).toEqual([{ scope: 'local' }]);
  });

  it('Supabase Auth injoignable : la session et son jeton de renouvellement restent', async () => {
    auth.refresh = 'unreachable';
    answers([...REFUSED]);
    render(<App />);
    await foundHouse();
    await waitFor(() => expect(auth.refreshes).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(auth.signOuts).toEqual([]);
    expect(navigate).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Se déconnecter' })).toBeTruthy();
  });

  it('un refus métier laisse la session ouverte, avec son message', async () => {
    answers([409, { ok: false, error: { code: 'HOUSE_NAME_TAKEN', message: 'taken' } }]);
    render(<App />);
    await foundHouse();
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain(
        'Ce nom est déjà porté par une autre maison.',
      ),
    );
    expect(auth.signOuts).toEqual([]);
    expect(auth.refreshes).toBe(0);
    expect(navigate).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Se déconnecter' })).toBeTruthy();
  });
});

describe('langue du compte (#756)', () => {
  it('s’applique à l’ouverture de session ; un choix dans l’en-tête part au compte', async () => {
    auth.locale = 'en';
    const fetchImpl = answers([200, { ok: true, data: { locale: 'fr' } }]);
    render(<App />);
    expect(await screen.findByLabelText('House name')).toBeTruthy();
    expect(fetchImpl).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'fr' } });
    expect(await screen.findByLabelText('Nom de la maison')).toBeTruthy();
    await waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce());
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect([url, init?.body]).toEqual(['/api/commands/account.setLocale', '{"locale":"fr"}']);
    expect(sentTokens(fetchImpl)).toEqual([`Bearer ${tokenNow()}`]);
  });

  it('la déconnexion oublie le choix de langue en attente : le compte suivant ne le reçoit pas', async () => {
    answers([200, { ok: true, data: { locale: 'fr' } }]);
    render(<App />);
    await screen.findByLabelText('Nom de la maison');
    window.localStorage.setItem('oikos.language.pending', 'en');
    fireEvent.click(screen.getByRole('button', { name: 'Se déconnecter' }));
    expect(await screen.findByRole('heading', { name: "Entrer dans l'Archipel" })).toBeTruthy();
    expect(window.localStorage.getItem('oikos.language.pending')).toBeNull();
  });
});

describe('ouverture hors ligne et changement de compte (#1479)', () => {
  it('rend la dernière ouverture lue sur cet appareil ; en ligne, un échec reste un échec', async () => {
    render(<App />);
    await screen.findByLabelText('Nom de la maison');
    cleanup();
    auth.down = true;
    render(<App />);
    expect(await screen.findByText('Impossible de lire vos données pour le moment.')).toBeTruthy();
    cleanup();
    const offline = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    render(<App />);
    expect(await screen.findByLabelText('Nom de la maison')).toBeTruthy();
    expect(screen.getByText('Vous êtes hors ligne.')).toBeTruthy();
    // La déconnexion efface les lectures gardées : le compte suivant n'en hérite pas.
    emit('SIGNED_OUT', null);
    expect(Object.keys(window.localStorage).filter((key) => key.startsWith('oikos.read.'))).toEqual(
      [],
    );
    offline.mockRestore();
  });

  it('le compte B qui se connecte efface les lectures gardées du compte A', async () => {
    auth.session = session('A');
    render(<App />);
    emit('SIGNED_IN', session('A'));
    await waitFor(() => expect(window.localStorage.getItem('oikos.read.opening.A')).not.toBeNull());
    emit('SIGNED_IN', session('B'));
    await waitFor(() => expect(window.localStorage.getItem('oikos.read.opening.B')).not.toBeNull());
    expect(window.localStorage.getItem('oikos.read.opening.A')).toBeNull();
    expect(window.localStorage.getItem('oikos.read-owner')).toBe('B');
  });
});
