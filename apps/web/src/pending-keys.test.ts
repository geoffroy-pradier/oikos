// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  acquireIntent,
  acquireIntentBelow,
  countedIntent,
  countedIntentBelow,
  keepsKey,
  outcomeKnown,
  pendingKeys,
  restartIntent,
  sendUnderKey,
  type KeyStorage,
} from './pending-keys';

function memoryStorage(): KeyStorage & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    get length() {
      return store.size;
    },
    key: (index) => [...store.keys()][index] ?? null,
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => void store.set(key, value),
    removeItem: (key) => void store.delete(key),
  };
}
const counter = () => {
  let n = 0;
  return () => `key-${++n}`;
};

describe('clés des commandes restées sans réponse', () => {
  it('une intention en attente garde sa clé ; réglée, elle en prend une neuve', () => {
    const fresh = counter();
    const keys = pendingKeys('first', memoryStorage);
    expect(keys.keyFor('a', fresh)).toBe('key-1');
    expect(keys.keyFor('a', fresh)).toBe('key-1');
    expect(keys.keyFor('b', fresh)).toBe('key-2');
    keys.settle('a');
    expect(keys.keyFor('a', fresh)).toBe('key-3');
  });

  it('la clé est rangée dans le stockage et survit au rechargement de la page, par maison', () => {
    const storage = memoryStorage();
    const fresh = counter();
    pendingKeys('kept', () => storage).keyFor('a', fresh);
    expect(pendingKeys('kept', () => storage).keyFor('a', fresh)).toBe('key-1');
    // Page rechargée : la mémoire du module est vide, la clé vient du stockage seul.
    storage.setItem('oikos.pending.reloaded.a', 'stored');
    expect(pendingKeys('reloaded', () => storage).keyFor('a', fresh)).toBe('stored');
    // Une autre maison n'en hérite pas.
    expect(pendingKeys('other', () => storage).keyFor('a', fresh)).toBe('key-2');
    pendingKeys('kept', () => storage).settle('a');
    expect([...storage.store.keys()]).toEqual([
      'oikos.pending.reloaded.a',
      'oikos.pending.other.a',
    ]);
  });

  it('sans stockage utilisable, les clés restent en mémoire et survivent au remontage de l’écran', () => {
    const fresh = counter();
    const broken = pendingKeys('private', () => {
      throw new Error('storage disabled');
    });
    expect(broken.keyFor('a', fresh)).toBe('key-1');
    // Écran remonté, toujours sans stockage : même clé. Une autre maison n'en hérite pas.
    expect(pendingKeys('private', () => undefined).keyFor('a', fresh)).toBe('key-1');
    expect(pendingKeys('private-2', () => undefined).keyFor('a', fresh)).toBe('key-2');
    pendingKeys('private', () => undefined).settle('a');
    expect(broken.keyFor('a', fresh)).toBe('key-3');
  });

  it('sans réponse ou écartée avant le registre de l’API, l’issue reste inconnue : la clé est gardée', () => {
    const refused = (code: string) => outcomeKnown({ ok: false, error: { code } });
    // Hors ligne (#1479), rien n'est parti : un essai précédent resté sans réponse a pu aboutir.
    for (const code of ['INTERNAL', 'UNAUTHENTICATED', 'RATE_LIMITED', 'OFFLINE']) {
      expect(refused(code)).toBe(false);
      expect(keepsKey(code)).toBe(true);
    }
    // Un refus du registre ou de la commande est attaché à sa clé, comme un succès. Une clé absente ou
    // mal formée n'a jamais pu être consommée : la rendre ne paie rien deux fois.
    const known = ['INSUFFICIENT_FUNDS', 'SITE_LIMIT_REACHED', 'IDEMPOTENCY_KEY_REUSED'];
    for (const code of [...known, 'IDEMPOTENCY_KEY_REQUIRED']) {
      expect(refused(code)).toBe(true);
      expect(keepsKey(code)).toBe(false);
    }
    expect(outcomeKnown({ ok: true })).toBe(true);
  });

  it('aucun écran ne décide seul quel refus garde une clé : tous passent par `outcomeKnown`', () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
    const sources = readdirSync(new URL('.', import.meta.url), {
      recursive: true,
      encoding: 'utf8',
    })
      .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$|^pending-keys\.ts$/.test(path))
      .map((path) => [path, read(path)] as const);
    // Le test ne passe pas à vide : les écrans connus sont bien lus.
    expect(sources.map(([path]) => path)).toEqual(
      expect.arrayContaining(['command-run.ts', 'screens/Agora.tsx', 'screens/Sites.tsx']),
    );
    // Aucun code qui garde une clé n'est écrit à la main, en comparaison, en `case` ou dans une liste.
    const handWritten =
      /code [!=]== '(INTERNAL|OFFLINE)'|case '(INTERNAL|OFFLINE)'|\[[^\]]*'(INTERNAL|OFFLINE)'[^\]]*\]\.includes/;
    expect(sources.filter(([, text]) => handWritten.test(text)).map(([path]) => path)).toEqual([]);
    // Toute suppression d'une clé en mémoire passe par `outcomeKnown`, importé de `pending-keys`.
    const deletes = sources.filter(([, text]) => /(keys|pending)\.current\.delete\(/.test(text));
    expect(deletes.length).toBeGreaterThan(10);
    const imports = /import \{[^}]*\boutcomeKnown\b[^}]*\} from '\.\.?\/pending-keys'/;
    expect(deletes.filter(([, text]) => !imports.test(text)).map(([path]) => path)).toEqual([]);
  });

  it('sites non encore lus : pas d’intention, donc pas de clé ; aucun site lu en est une', () => {
    expect(acquireIntent('grow_wheat', null)).toBeNull();
    expect(acquireIntent('grow_wheat', 0)).toBe('acquire:grow_wheat:0');
  });

  it('une lecture qui montre N sites rend les clés des acquisitions demandées avec moins, et elles seules', () => {
    const storage = memoryStorage();
    const fresh = counter();
    const keys = pendingKeys('house-1', () => storage);
    const other = pendingKeys('house-2', () => storage);
    const [early, current] = ['acquire:grow_wheat:1', 'acquire:grow_wheat:2'];
    expect([acquireIntent('grow_wheat', 1), acquireIntent('grow_wheat', 2)]).toEqual([
      early,
      current,
    ]);
    for (const intent of [early, current, 'restart:site-1:null', 'restart:acquire:0'])
      keys.keyFor(intent, fresh);
    other.keyFor(early, fresh);
    // Clé rangée avant un remontage : connue du stockage seul, rendue elle aussi.
    storage.setItem('oikos.pending.house-1.acquire:a:b:0', 'stored');
    expect(pendingKeys('house-1', () => storage).settleWhere(acquireIntentBelow(2))).toBe(2);
    expect([...storage.store.keys()].sort()).toEqual([
      'oikos.pending.house-1.acquire:grow_wheat:2',
      'oikos.pending.house-1.restart:acquire:0',
      'oikos.pending.house-1.restart:site-1:null',
      'oikos.pending.house-2.acquire:grow_wheat:1',
    ]);
    // Solde nul et nombre égal : rien n'est rendu. Sans stockage, la mémoire est réglée de même.
    expect(keys.settleWhere(acquireIntentBelow(0))).toBe(0);
    expect(keys.keyFor(current, fresh)).toBe('key-2');
    const memoryOnly = pendingKeys('house-1', () => undefined);
    memoryOnly.keyFor(early, fresh);
    memoryOnly.settleWhere(acquireIntentBelow(2));
    expect(memoryOnly.keyFor(early, fresh)).toBe('key-7');
  });

  type Reply = { ok: true } | { ok: false; error: { code: string } };
  const LOST: Reply = { ok: false, error: { code: 'INTERNAL' } };
  /** Envois enregistrés : clé et prix de chacun ; `answers` dit la réponse de chaque envoi. */
  function recorder(...answers: Reply[]) {
    const sent: { key: string; price: number | undefined }[] = [];
    const send = async (key: string, price: number | undefined) => {
      sent.push({ key, price });
      return answers[sent.length - 1] ?? LOST;
    };
    return { sent, send };
  }

  it('sans réponse, la clé repart avec le prix envoyé alors, même relu différent ; un refus ou un succès règle l’intention', async () => {
    const storage = memoryStorage();
    const fresh = counter();
    const keys = pendingKeys('house-r', () => storage);
    const intent = restartIntent('site-1', '2026-11-15T03:00:00Z');
    const { sent, send } = recorder(LOST, LOST, LOST, {
      ok: false,
      error: { code: 'PRICE_CHANGED' },
    });
    // Envoyé à 30, resté sans réponse ; le tarif relu passe à 35 : la même clé repart à 30, y compris
    // après un remontage de l'écran (stockage de session). Une clé neuve à 35 pourrait payer deux fois.
    await sendUnderKey(keys, intent, fresh, 30, send);
    await sendUnderKey(keys, intent, fresh, 35, send);
    await sendUnderKey(
      pendingKeys('house-r', () => storage),
      intent,
      fresh,
      35,
      send,
    );
    // L'API refuse ce prix (« le prix a changé ») : l'intention est réglée, le joueur confirme 35.
    await sendUnderKey(keys, intent, fresh, 35, send);
    await sendUnderKey(keys, intent, fresh, 35, send);
    expect(sent).toEqual([
      { key: 'key-1', price: 30 },
      { key: 'key-1', price: 30 },
      { key: 'key-1', price: 30 },
      { key: 'key-1', price: 30 },
      { key: 'key-2', price: 35 },
    ]);
    // La dernière, restée sans réponse, attend avec son prix : c'est lui que l'écran affiche (#1113).
    expect([...storage.store.values()]).toEqual([JSON.stringify({ key: 'key-2', input: 35 })]);
    expect(pendingKeys('house-r', () => storage).inputOf(intent)).toBe(35);
    // Lire le prix retenu ne crée aucune clé.
    expect(keys.inputOf(restartIntent('site-2', '2026-11-15T03:00:00Z'))).toBeUndefined();
    expect(storage.store.size).toBe(1);
  });

  it('hors ligne sans essai en attente, rien n’est gardé : ni clé, ni prix, ni avertissement (#1479)', async () => {
    const storage = memoryStorage();
    const keys = pendingKeys('house-n', () => storage);
    const fresh = counter();
    const intent = acquireIntent('grow_wheat', 1) ?? '';
    const { sent, send } = recorder({ ok: false, error: { code: 'OFFLINE' } }, LOST);
    await sendUnderKey(keys, intent, fresh, 30, send, true);
    expect(storage.store.size).toBe(0);
    expect(keys.settleWhere(acquireIntentBelow(2))).toBe(0);
    // Au retour du réseau, le prix relu part, sous une clé neuve : le premier essai n'était jamais parti.
    await sendUnderKey(keys, intent, fresh, 35, send, true);
    expect(sent).toEqual([
      { key: 'key-1', price: 30 },
      { key: 'key-2', price: 35 },
    ]);
  });

  it('sans réponse puis hors ligne, la clé reste : au retour du réseau, le même achat repart sous elle (#1479)', async () => {
    const keys = pendingKeys('house-o', () => memoryStorage());
    const fresh = counter();
    const intent = acquireIntent('grow_wheat', 1) ?? '';
    const { sent, send } = recorder(LOST, { ok: false, error: { code: 'OFFLINE' } }, { ok: true });
    for (let attempt = 0; attempt < 4; attempt++) await sendUnderKey(keys, intent, fresh, 30, send);
    // Une clé neuve au troisième essai paierait une seconde fois l'achat peut-être abouti au premier.
    expect(sent.map(({ key }) => key)).toEqual(['key-1', 'key-1', 'key-1', 'key-2']);
  });

  it('un succès règle l’intention ; un nouvel arrêt est une autre intention', async () => {
    const keys = pendingKeys('house-s', () => memoryStorage());
    const fresh = counter();
    const intent = restartIntent('site-1', '2026-11-15T03:00:00Z');
    const { sent, send } = recorder({ ok: true }, LOST);
    await sendUnderKey(keys, intent, fresh, 30, send);
    await sendUnderKey(keys, intent, fresh, 30, send);
    expect(sent.map((entry) => entry.key)).toEqual(['key-1', 'key-2']);
    expect(restartIntent('site-1', '2026-11-16T03:00:00Z')).not.toBe(intent);
    expect(restartIntent('site-2', '2026-11-15T03:00:00Z')).not.toBe(intent);
  });

  it('succès rendu à la relecture : la clé reste tant que N sites sont lus, puis part sans avertir', async () => {
    const storage = memoryStorage();
    const fresh = counter();
    const keys = pendingKeys('house-a', () => storage);
    const [won, lost] = [acquireIntent('grow_wheat', 1), acquireIntent('grow_olives', 1)];
    if (!won || !lost) throw new Error('intentions attendues');
    const { sent, send } = recorder({ ok: true }, LOST, { ok: true }, { ok: true });
    // Un écran resté à 1 site renvoie la même intention : même clé, même prix, rejouée par l'API. Un
    // écran remonté (page rechargée) la lit dans le stockage, marquée aboutie.
    await sendUnderKey(keys, won, fresh, 100, send, true);
    await sendUnderKey(keys, lost, fresh, 150, send, true);
    await sendUnderKey(
      pendingKeys('house-a', () => storage),
      won,
      fresh,
      120,
      send,
      true,
    );
    expect(sent).toEqual([
      { key: 'key-1', price: 100 },
      { key: 'key-2', price: 150 },
      { key: 'key-1', price: 100 },
    ]);
    // Relecture à 1 site : rien n'est rendu. À 2 sites : les deux, et seule celle restée sans réponse
    // est comptée (avertissement). Sans `untilRead`, un succès règle aussitôt l'intention.
    expect(keys.settleWhere(acquireIntentBelow(1))).toBe(0);
    expect(keys.settleWhere(acquireIntentBelow(2))).toBe(1);
    expect(storage.store.size).toBe(0);
    await sendUnderKey(keys, won, fresh, 100, send);
    expect(storage.store.size).toBe(0);
  });

  it('avertissement rappelé jusqu’à ce qu’il soit levé, par maison, même sans stockage', () => {
    const storage = memoryStorage();
    const [first, again] = [pendingKeys('warn', () => storage), pendingKeys('warn', () => storage)];
    expect(first.warning.get()).toBe(false);
    first.warning.set(true);
    expect(again.warning.get()).toBe(true);
    expect(pendingKeys('warn-2', () => storage).warning.get()).toBe(false);
    // Il ne passe pas pour une clé en attente.
    expect(first.settleWhere(() => true)).toBe(0);
    again.warning.set(false);
    expect(first.warning.get()).toBe(false);
    const broken = () => {
      throw new Error('storage disabled');
    };
    pendingKeys('warn-p', broken).warning.set(true);
    expect(pendingKeys('warn-p', () => undefined).warning.get()).toBe(true);
    pendingKeys('warn-p', broken).warning.set(false);
    expect(pendingKeys('warn-p', () => undefined).warning.get()).toBe(false);
  });

  it('clé rangée seule par une version antérieure de l’écran : renvoyée telle quelle, sans prix', async () => {
    const storage = memoryStorage();
    const intent = acquireIntent('grow_wheat', 1);
    if (!intent) throw new Error('intention attendue');
    storage.setItem(`oikos.pending.house-l.${intent}`, 'old-key');
    const { sent, send } = recorder(LOST);
    await sendUnderKey(
      pendingKeys('house-l', () => storage),
      intent,
      counter(),
      600,
      send,
    );
    expect(sent).toEqual([{ key: 'old-key', price: undefined }]);
    // `keyFor` lit l'une et l'autre formes.
    expect(pendingKeys('house-l', () => storage).keyFor(intent, counter())).toBe('old-key');
  });
});

describe('intentions comptées (navires et voyages)', () => {
  it('rien à envoyer tant que le compte n’est pas lu ; sinon le sujet et le compte', () => {
    expect(countedIntent('ship', 'coaster', null)).toBeNull();
    expect(countedIntent('ship', 'coaster', 0)).toBe('ship:coaster:0');
  });

  it('caduque dès que la relecture compte plus, pour ce sujet et ce genre seulement', () => {
    const counts = new Map([['s1', 2]]);
    const obsolete = countedIntentBelow('depart', (subject) => counts.get(subject));
    expect(obsolete('depart:s1:1')).toBe(true);
    expect(obsolete('depart:s1:2')).toBe(false);
    // Sujet inconnu de la relecture : l'issue reste inconnue, la clé est gardée.
    expect(obsolete('depart:s2:0')).toBe(false);
    expect(obsolete('ship:s1:0')).toBe(false);
    expect(obsolete('acquire:grow_wheat:0')).toBe(false);
  });
});
