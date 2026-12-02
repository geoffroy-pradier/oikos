// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  chooseLanguage,
  forgetPendingLanguage,
  syncAccountLanguage,
  type LanguageTarget,
} from './account-locale';
import { pendingLanguage, storedLanguage, storePendingLanguage } from './preferences';

// Langue du compte (#756) : le client envoie `account.setLocale` au premier choix et à chaque changement, et applique
// celle du compte à l'ouverture d'une session. Supabase est remplacé ; l'appel part par le vrai `sendCommand`.
const reads = vi.hoisted(() => ({
  result: { data: null, error: null } as unknown,
  /** Lecture en attente : le test la libère quand il veut. */
  gate: null as Promise<void> | null,
  count: 0,
  /** Métadonnées envoyées à Supabase Auth (`locale`, lue par le gabarit du courriel de connexion, #757). */
  mirrored: [] as unknown[],
  mirrorFails: false,
}));
vi.mock('./supabase', () => ({
  supabase: {
    auth: {
      updateUser: async (attributes: unknown) => {
        reads.mirrored.push(attributes);
        if (reads.mirrorFails) throw new Error('offline');
        return { data: {}, error: null };
      },
    },
    from: (table: string) => {
      if (table !== 'my_locale') throw new Error(`unexpected read of ${table}`);
      const query = {
        select: () => query,
        maybeSingle: async () => {
          reads.count += 1;
          await reads.gate;
          if (reads.result instanceof Error) throw reads.result;
          return reads.result;
        },
      };
      return query;
    },
  },
}));

/** Réponses de l'API ; chaque appel garde la langue envoyée. `gate` retient chaque réponse jusqu'à sa libération. */
function api(status = 200, gate?: Promise<void>) {
  const sent: unknown[] = [];
  const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
    expect(String(url)).toBe('/api/commands/account.setLocale');
    const input = JSON.parse(String(init?.body)) as { locale: string };
    sent.push(input.locale);
    await gate;
    const body =
      status === 200
        ? { ok: true, data: { locale: input.locale } }
        : { ok: false, error: { code: 'INTERNAL', message: '' } };
    return new Response(JSON.stringify(body), { status });
  });
  vi.stubGlobal('fetch', fetchImpl);
  return sent;
}
function device(language: string): LanguageTarget & { changes: string[] } {
  const target = {
    language,
    changes: [] as string[],
    changeLanguage(next: string) {
      target.language = next;
      target.changes.push(next);
    },
  };
  return target;
}

beforeEach(() => {
  window.localStorage.clear();
  Object.assign(reads, {
    result: { data: null, error: null },
    gate: null,
    count: 0,
    mirrored: [],
    mirrorFails: false,
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('ouverture de session', () => {
  it('la langue du compte s’applique sur l’appareil, sans rien envoyer', async () => {
    const sent = api();
    reads.result = { data: { locale: 'en' }, error: null };
    const target = device('fr');
    await syncAccountLanguage('jeton', target);
    expect(target.changes).toEqual(['en']);
    expect(storedLanguage()).toBe('en');
    expect(sent).toEqual([]);
  });

  it('un compte sans langue reçoit celle de l’appareil : c’est le premier choix', async () => {
    const sent = api();
    const target = device('en');
    await syncAccountLanguage('jeton', target);
    expect(sent).toEqual(['en']);
    expect(target.changes).toEqual([]);
  });

  it('la même langue des deux côtés : rien ne change, rien ne part', async () => {
    const sent = api();
    reads.result = { data: { locale: 'fr' }, error: null };
    const target = device('fr');
    await syncAccountLanguage('jeton', target);
    expect([sent, target.changes]).toEqual([[], []]);
  });

  it('une lecture en échec, ou une langue inconnue, ne change rien et n’envoie rien', async () => {
    const sent = api();
    const target = device('fr');
    for (const result of [
      { data: null, error: { message: 'down' } },
      new Error('offline'),
      { data: { locale: 'de' }, error: null },
    ]) {
      reads.result = result;
      await syncAccountLanguage('jeton', target);
    }
    expect([sent, target.changes, storedLanguage()]).toEqual([[], [], null]);
  });

  it('un choix de l’appareil pas encore pris par le compte part d’abord, et l’emporte', async () => {
    const sent = api();
    storePendingLanguage('en');
    reads.result = { data: { locale: 'fr' }, error: null };
    const target = device('en');
    await syncAccountLanguage('jeton', target);
    expect(sent).toEqual(['en']);
    expect(reads.count).toBe(0);
    expect(target.changes).toEqual([]);
    expect(pendingLanguage()).toBeNull();
  });

  it('un choix fait pendant la lecture n’est pas défait par elle', async () => {
    const sent = api();
    let release: () => void = () => undefined;
    reads.gate = new Promise<void>((resolve) => (release = resolve));
    reads.result = { data: { locale: 'fr' }, error: null };
    const target = device('fr');
    const sync = syncAccountLanguage('jeton', target);
    await chooseLanguage('en', 'jeton', target);
    release();
    await sync;
    expect(target.language).toBe('en');
    expect(sent).toEqual(['en']);
  });
});

describe('langue des courriels de connexion (#757)', () => {
  it('la langue du compte est recopiée dans ses métadonnées de Supabase Auth', async () => {
    api();
    reads.result = { data: { locale: 'en' }, error: null };
    await syncAccountLanguage('jeton', device('fr'));
    expect(reads.mirrored).toEqual([{ data: { locale: 'en' } }]);
  });

  it('un choix reçu par le compte l’est aussi ; un envoi refusé ne recopie rien', async () => {
    api();
    await chooseLanguage('en', 'jeton', device('fr'));
    expect(reads.mirrored).toEqual([{ data: { locale: 'en' } }]);
    reads.mirrored = [];
    api(500);
    await chooseLanguage('fr', 'jeton', device('en'));
    expect(reads.mirrored).toEqual([]);
  });

  it('une recopie en échec ne défait rien', async () => {
    api();
    reads.mirrorFails = true;
    reads.result = { data: { locale: 'en' }, error: null };
    const target = device('fr');
    await syncAccountLanguage('jeton', target);
    expect(target.changes).toEqual(['en']);
  });
});

describe('choix du joueur', () => {
  it('session ouverte : appliqué, mémorisé et envoyé ; rien ne reste à envoyer', async () => {
    const sent = api();
    const target = device('fr');
    await chooseLanguage('en', 'jeton', target);
    expect([target.changes, storedLanguage(), sent, pendingLanguage()]).toEqual([
      ['en'],
      'en',
      ['en'],
      null,
    ]);
  });

  it('refusé ou injoignable : il reste à envoyer à la prochaine session', async () => {
    api(500);
    await chooseLanguage('en', 'jeton', device('fr'));
    expect(pendingLanguage()).toBe('en');
  });

  it('avant la connexion : rien ne part, le choix attend la session', async () => {
    const sent = api();
    await chooseLanguage('en', undefined, device('fr'));
    expect([sent, pendingLanguage()]).toEqual([[], 'en']);
  });

  it('les envois partent l’un après l’autre, dans l’ordre des choix', async () => {
    let release: () => void = () => undefined;
    const sent = api(200, new Promise<void>((resolve) => (release = resolve)));
    const target = device('fr');
    const all = Promise.all(
      (['en', 'fr', 'en'] as const).map((language) => chooseLanguage(language, 'jeton', target)),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    // Le premier attend sa réponse : les suivants ne sont pas encore partis.
    expect(sent).toEqual(['en']);
    release();
    await all;
    expect(sent).toEqual(['en', 'fr', 'en']);
    expect(pendingLanguage()).toBeNull();
  });

  it('« en, fr, en », le dernier envoi en échec : l’anglais reste à envoyer et l’emporte à la session suivante', async () => {
    const account = { locale: null as string | null };
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (_url, init) => {
        calls += 1;
        const { locale } = JSON.parse(String(init?.body)) as { locale: string };
        if (calls === 3) throw new TypeError('network');
        account.locale = locale;
        return new Response(JSON.stringify({ ok: true, data: { locale } }));
      }),
    );
    const target = device('fr');
    await Promise.all(
      (['en', 'fr', 'en'] as const).map((language) => chooseLanguage(language, 'jeton', target)),
    );
    expect([account.locale, pendingLanguage()]).toEqual(['fr', 'en']);
    // Session suivante : le choix en attente part avant toute lecture, et le compte le prend.
    reads.result = { data: { locale: account.locale }, error: null };
    const reloaded = device('en');
    await syncAccountLanguage('jeton', reloaded);
    expect([reloaded.language, account.locale, pendingLanguage(), reads.count]).toEqual([
      'en',
      'en',
      null,
      0,
    ]);
  });

  it('la réponse d’un choix ne retire pas des choix à envoyer celui fait depuis', async () => {
    let release: () => void = () => undefined;
    api(200, new Promise<void>((resolve) => (release = resolve)));
    const target = device('fr');
    const first = chooseLanguage('en', 'jeton', target);
    // Session fermée entre-temps : le second choix attend la prochaine.
    await chooseLanguage('fr', undefined, target);
    release();
    await first;
    expect(pendingLanguage()).toBe('fr');
  });
});

describe('fermeture de session', () => {
  it('le choix en attente est oublié : il ne part pas au compte suivant', async () => {
    const sent = api();
    await chooseLanguage('en', undefined, device('fr'));
    expect(pendingLanguage()).toBe('en');
    forgetPendingLanguage();
    expect(pendingLanguage()).toBeNull();
    await syncAccountLanguage('jeton', device('fr'));
    expect([sent, reads.count]).toEqual([['fr'], 1]);
  });

  it('une lecture encore en cours ne s’applique plus', async () => {
    api();
    let release: () => void = () => undefined;
    reads.gate = new Promise<void>((resolve) => (release = resolve));
    reads.result = { data: { locale: 'en' }, error: null };
    const target = device('fr');
    const sync = syncAccountLanguage('jeton', target);
    forgetPendingLanguage();
    release();
    await sync;
    expect(target.changes).toEqual([]);
  });
});
