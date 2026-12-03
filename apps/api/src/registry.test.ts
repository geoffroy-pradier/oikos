import { expect, it } from 'vitest';
import {
  canonicalJson,
  DEFAULT_RETRY,
  errorWithoutData,
  journalInput,
  retryFromEnv,
  storableInput,
  storableJson,
  withoutPath,
} from './registry';

it('ne dépend pas de l’ordre des clés, à tous les niveaux', () => {
  const a = { name: 'Abc', blazon: { shape: 'hoplon', emblem: 'owl' }, tags: [{ y: 1, x: 2 }] };
  const b = { tags: [{ x: 2, y: 1 }], blazon: { emblem: 'owl', shape: 'hoplon' }, name: 'Abc' };
  expect(canonicalJson(a)).toBe(canonicalJson(b));
});

it('distingue des valeurs différentes, l’ordre des tableaux et les types', () => {
  expect(canonicalJson({ a: [1, 2] })).not.toBe(canonicalJson({ a: [2, 1] }));
  expect(canonicalJson({ a: 1 })).not.toBe(canonicalJson({ a: '1' }));
  expect(canonicalJson({ a: null })).not.toBe(canonicalJson({}));
  expect(canonicalJson(null)).toBe('null');
  expect(canonicalJson(undefined)).toBe('null');
});

it('storableJson refuse ce que Postgres ne peut pas stocker en jsonb', () => {
  expect(storableJson({ name: 'Alcméonides', n: 1 })).toBe('{"name":"Alcméonides","n":1}');
  expect(storableJson(undefined)).toBe('null');
  // Une paire de substitution complète (émoji) est valide.
  expect(storableJson({ name: 'a\u{1F3DB}b' })).not.toBeNull();
  expect(storableJson({ name: 'ab\u0000cd' })).toBeNull();
  expect(storableJson({ 'x\u0000': 1 })).toBeNull();
  expect(storableJson('\ud800')).toBeNull();
  const cyclic: Record<string, unknown> = {};
  cyclic['self'] = cyclic;
  expect(storableJson(cyclic)).toBeNull();
});

it('storableInput rend le texte et la forme canonique, ou null plutôt que de lever', () => {
  expect(storableInput({ b: 1, a: [2] })).toEqual({
    text: '{"b":1,"a":[2]}',
    canonical: '{"a":[2],"b":1}',
  });
  // La profondeur où la forme canonique dépasse la pile dépend de Node : jamais d'exception, à aucune.
  for (const depth of [3_500, 6_000, 100_000]) {
    const deep = JSON.parse(`${'['.repeat(depth)}${']'.repeat(depth)}`) as unknown;
    expect(() => storableInput(deep)).not.toThrow();
  }
  const deepest = JSON.parse(`${'['.repeat(100_000)}${']'.repeat(100_000)}`) as unknown;
  expect([storableInput(deepest), storableJson(deepest)]).toEqual([null, null]);
});

it('réglages du nouvel essai : valeurs par défaut, lues dans l’environnement, refusées si invalides', () => {
  expect(retryFromEnv({})).toEqual(DEFAULT_RETRY);
  expect(retryFromEnv({ API_COMMAND_MAX_ATTEMPTS: '1', API_COMMAND_RETRY_DELAY_MS: '0' })).toEqual({
    maxAttempts: 1,
    delayMs: 0,
  });
  for (const [name, raw] of [
    ['API_COMMAND_MAX_ATTEMPTS', '0'],
    ['API_COMMAND_MAX_ATTEMPTS', '-1'],
    ['API_COMMAND_MAX_ATTEMPTS', ''],
    ['API_COMMAND_RETRY_DELAY_MS', '2.5'],
    ['API_COMMAND_RETRY_DELAY_MS', '1e3'],
  ] as const)
    expect(() => retryFromEnv({ [name]: raw })).toThrow(name);
});

it('journalInput retire du journal les données personnelles d’un objet, et seulement elles (#750)', () => {
  const input = { name: 'Abc', birth: { year: 2008, month: 3 }, cityId: 'x' };
  expect(journalInput(input, ['birth'])).toEqual({ name: 'Abc', cityId: 'x' });
  expect(input.birth).toEqual({ year: 2008, month: 3 });
  expect(journalInput(input)).toBe(input);
  expect(journalInput(input, [])).toBe(input);
  // Une entrée qui n'est pas un objet est journalisée telle quelle : le schéma de la commande la refusera.
  for (const other of [null, 'birth', 3, [{ birth: 1 }]])
    expect(journalInput(other, ['birth'])).toBe(other);
  expect(canonicalJson(journalInput({ birth: 1, a: 2 }, ['birth']))).toBe(
    canonicalJson(journalInput({ a: 2, birth: 9 }, ['birth'])),
  );
});

it('withoutPath retire le seul champ du chemin, sans toucher à l’entrée (#1419)', () => {
  const input = { name: 'Abc', capital: 1_500, params: { name: 'Ligue', other: 1 } };
  expect(withoutPath(input, ['name'])).toEqual({ capital: 1_500, params: input.params });
  expect(withoutPath(input, ['params', 'name'])).toEqual({
    name: 'Abc',
    capital: 1_500,
    params: { other: 1 },
  });
  expect(input.params.name).toBe('Ligue');
  // Chemin absent, ou entrée qui n'est pas un objet : rien à retirer.
  expect(withoutPath(input, ['params', 'x'])).toEqual(input);
  expect(withoutPath(input, ['x', 'y'])).toBe(input);
  for (const other of [null, 'name', 3, [{ name: 1 }]])
    expect(withoutPath(other, ['name'])).toBe(other);
});

it('ne garde d’une erreur de base que ses noms et son code, jamais les valeurs de la ligne (#1295)', () => {
  const error = Object.assign(new Error('violates check constraint "push_subscriptions_device"'), {
    name: 'error',
    severity: 'ERROR',
    code: '23514',
    detail: 'Failing row contains (https://fcm.googleapis.com/x, BAAA, AAAA).',
    where: 'SQL statement',
    schema: 'game',
    table: 'push_subscriptions',
    constraint: 'push_subscriptions_device',
    column: undefined,
    routine: 'ExecConstraints',
    hint: 'Check the device name.',
    position: '12',
    file: 'execMain.c',
  });
  expect(errorWithoutData(error)).toEqual({
    name: 'error',
    severity: 'ERROR',
    code: '23514',
    schema: 'game',
    table: 'push_subscriptions',
    constraint: 'push_subscriptions_device',
    routine: 'ExecConstraints',
    hint: 'Check the device name.',
    position: '12',
  });
  const other = new TypeError('x is undefined');
  expect(errorWithoutData(other)).toBe(other);
  expect(errorWithoutData('texte')).toBe('texte');
});
