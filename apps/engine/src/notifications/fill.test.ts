import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { advanceCursor, groupExecutions, type CursorState } from './fill';

const NOW = new Date('2026-12-02T12:00:00Z');
const GAP = 900_000;
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const seqs = (...values: number[]) => values.map(BigInt);
const at = (seq: bigint, stuck: CursorState['stuck'] = null): CursorState => ({ seq, stuck });
const advance = (state: CursorState, read: bigint[], now = NOW) =>
  advanceCursor(state, read, now, GAP);

describe('curseur des notifications sur les événements (#759)', () => {
  it('avance jusqu’au dernier rang suivi sans trou', () => {
    expect(advance(at(10n), seqs(11, 12, 13))).toEqual({ cursor: at(13n), passed: 0n });
    expect(advance(at(10n), [])).toEqual({ cursor: at(10n), passed: 0n });
  });

  it('bute sur un rang manquant : l’attente prend maintenant et le plus haut rang lu, et les garde', () => {
    const first = advance(at(10n), seqs(11, 13, 14));
    expect(first).toEqual({ cursor: at(11n, { since: NOW, seq: 14n }), passed: 0n });
    const later = new Date(NOW.getTime() + GAP - 1);
    expect(advance(first.cursor, seqs(13, 14, 16), later)).toEqual(first);
  });

  it('le rang validé ensuite est lu, et le curseur repart', () => {
    const stuck = at(11n, { since: ago(60_000), seq: 14n });
    expect(advance(stuck, seqs(12, 13, 14))).toEqual({ cursor: at(14n), passed: 0n });
  });

  it('l’attente écoulée passe d’un coup tous les trous déjà là à son début, pas ceux d’après', () => {
    const stuck = at(11n, { since: ago(GAP), seq: 20n });
    expect(advance(stuck, seqs(13, 15, 16, 18, 20, 22))).toEqual({
      cursor: at(20n, { since: NOW, seq: 22n }),
      passed: 4n,
    });
    expect(advance(stuck, seqs(13, 15, 20))).toEqual({ cursor: at(20n), passed: 6n });
  });

  it('un trou nouveau, après une avance, attend depuis maintenant même si le précédent était ancien', () => {
    const stuck = at(11n, { since: ago(60_000), seq: 14n });
    expect(advance(stuck, seqs(12, 14))).toEqual({
      cursor: at(12n, { since: NOW, seq: 14n }),
      passed: 0n,
    });
  });

  const sorted = (cursor: bigint, offsets: number[]) =>
    offsets.map((offset) => cursor + BigInt(offset)).sort((a, b) => (a < b ? -1 : 1));

  it('propriété : sans attente écoulée, le curseur ne passe jamais un rang qu’il n’a pas lu', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 1_000n }),
        fc.uniqueArray(fc.integer({ min: 1, max: 60 }), { maxLength: 40 }),
        fc.option(fc.integer({ min: 0, max: GAP - 1 }), { nil: null }),
        (cursor, offsets, waited) => {
          const read = sorted(cursor, offsets);
          const stuck = waited === null ? null : { since: ago(waited), seq: cursor + 61n };
          const { cursor: next, passed } = advance(at(cursor, stuck), read);
          const seen = new Set(read);
          expect(passed).toBe(0n);
          expect(next.seq >= cursor).toBe(true);
          for (let seq = cursor + 1n; seq <= next.seq; seq += 1n) expect(seen.has(seq)).toBe(true);
          // Il s'arrête au premier trou, et n'attend que s'il reste un rang lu au-delà.
          const beyond = read.some((seq) => seq > next.seq);
          if (beyond) expect(seen.has(next.seq + 1n)).toBe(false);
          expect(next.stuck !== null).toBe(beyond);
        },
      ),
    );
  });

  it('propriété : l’attente écoulée passe tout rang manquant sous son plus haut rang lu, et aucun au-delà', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 1_000n }),
        fc.uniqueArray(fc.integer({ min: 2, max: 60 }), { minLength: 1, maxLength: 40 }),
        fc.integer({ min: 1, max: 61 }),
        (cursor, offsets, horizon) => {
          const read = sorted(cursor, offsets);
          const limit = cursor + BigInt(horizon);
          const { cursor: next, passed } = advance(
            at(cursor, { since: ago(GAP), seq: limit }),
            read,
          );
          const seen = new Set(read);
          // Tout rang lu jusqu'au plus haut rang lu au début de l'attente est atteint.
          const reached = read.filter((seq) => seq <= limit).at(-1) ?? cursor;
          expect(next.seq >= reached).toBe(true);
          // Au-delà, aucun rang manquant n'est passé.
          for (let seq = reached + 1n; seq <= next.seq; seq += 1n) expect(seen.has(seq)).toBe(true);
          // Les rangs passés sont exactement les rangs manquants jusqu'au curseur.
          const lower = read.filter((seq) => seq <= next.seq).length;
          expect(passed).toBe(next.seq - cursor - BigInt(lower));
        },
      ),
    );
  });
});

describe('groupExecutions (#1325)', () => {
  // L'instant d'une transaction tel que la base l'écrit en texte, à la microseconde.
  const at = '2026-12-01 10:00:00.000001+00';
  const exec = (eventId: string, order: string, price: number, quantity: number, when = at) => ({
    eventId,
    at: when,
    recipient: { userId: 'u1', order, params: { good: 'wheat', side: 'sell', price, quantity } },
  });

  it('somme les quantités, moyenne les prix à l’unité et garde le premier événement', () => {
    const out = groupExecutions([exec('e1', 'o1', 10, 1), exec('e2', 'o1', 20, 3)]);
    expect(out).toHaveLength(1);
    expect(out[0]?.eventId).toBe('e1');
    // (10 + 60) / 4 = 17,5, arrondi à 18.
    expect(out[0]?.recipient.params).toMatchObject({ quantity: 4, price: 18 });
  });

  it('sépare les ordres et les transactions', () => {
    // Une microseconde plus tard : une autre transaction, même dans la même milliseconde.
    const later = '2026-12-01 10:00:00.000002+00';
    expect(
      groupExecutions([
        exec('e1', 'o1', 5, 1),
        exec('e2', 'o2', 5, 1),
        exec('e3', 'o1', 5, 1, later),
      ]),
    ).toHaveLength(3);
  });
});
