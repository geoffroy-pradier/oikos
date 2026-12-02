import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { readMyHouse } from './my-house';

// Maison du compte (#1102), sur une lecture simulée qui suit PostgREST : tris dans l'ordre donné, limite, et
// `maybeSingle` en erreur sur plus d'une ligne (PGRST116).
type Row = Record<string, string | boolean>;
function client(table: Row[]) {
  const from = (name: string) => {
    let rows = table.filter(() => name === 'houses');
    const orders: string[] = [];
    const sorted = () =>
      [...rows].sort((a, b) => {
        for (const column of orders) {
          const [x, y] = [String(a[column]), String(b[column])];
          if (x !== y) return x < y ? -1 : 1;
        }
        return 0;
      });
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => {
        rows = rows.filter((row) => row[column] === value);
        return query;
      },
      order: (column: string) => {
        orders.push(column);
        return query;
      },
      limit: (count: number) => {
        rows = sorted().slice(0, count);
        return query;
      },
      maybeSingle: () =>
        Promise.resolve(
          rows.length > 1
            ? { data: null, error: { code: 'PGRST116', message: 'multiple rows' } }
            : { data: sorted()[0] ?? null, error: null },
        ),
    };
    return query;
  };
  return { from } as unknown as Pick<SupabaseClient, 'from'>;
}
const house = (id: string, created_at: string, is_mine = true): Row => ({
  id,
  name: `Maison ${id}`,
  created_at,
  is_mine,
});

describe('readMyHouse', () => {
  it('compte hérité de deux maisons (avant #604) : la plus ancienne, celle de l’API, sans erreur', async () => {
    const read = await readMyHouse(
      // La plus ancienne a le plus grand identifiant : un tri sur l'identifiant seul prendrait l'autre.
      client([house('a', '2026-06-02T00:00:00Z'), house('b', '2026-06-01T00:00:00Z')]),
    );
    expect(read.error).toBeNull();
    expect(read.data).toMatchObject({ id: 'b' });
  });

  it('à la même date, le plus petit identifiant, comme accountHouseId', async () => {
    const at = '2026-06-01T00:00:00Z';
    const read = await readMyHouse(client([house('d', at), house('c', at)]));
    expect(read.data).toMatchObject({ id: 'c' });
  });

  it('une seule maison du compte parmi d’autres, ou aucune', async () => {
    const others = [house('x', '2026-01-01T00:00:00Z', false)];
    const one = await readMyHouse(client([...others, house('m', '2026-06-01T00:00:00Z')]));
    expect([one.error, one.data?.id]).toEqual([null, 'm']);
    expect(await readMyHouse(client(others))).toEqual({ data: null, error: null });
  });
});
