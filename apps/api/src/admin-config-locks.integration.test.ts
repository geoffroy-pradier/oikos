import { randomUUID } from 'node:crypto';
import { ensureInitialConfig, INITIAL_CONFIG } from '@oikos/config';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { blockedBy, heldOpen, waitUntil } from './locks.integration-fixtures';
import { unlimited } from './rate-limit';
import { createTelemetry } from './telemetry';
import { farCloseClock, TEST_CONFIG, testConfigWithClock, testVerifier } from './test-config';

// Gardes de concurrence et de durée de la programmation et de l'annulation (#1110, point 2), contre Supabase local.
// Sans nouvel essai sur conflit : un interblocage rend une panne, au lieu d'être rejoué en silence.
const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const db = createDb(serviceRoleUrl(DATABASE_URL));
const owner = createDb(DATABASE_URL);
const clock = farCloseClock(new Date());
const SAME_CLOCK = { ...TEST_CONFIG.config, clock };
const app = createApp({
  db,
  telemetry: createTelemetry(db),
  verifyToken: testVerifier,
  rateLimiter: unlimited,
  loadConfig: testConfigWithClock(clock),
  settings: { allowSelfReview: false, retry: { maxAttempts: 1, delayMs: 0 } },
});
const send = async (user: string, command: string, body: unknown) => {
  const res = await app.request(`/api/commands/${command}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer aal2:${user}`,
      'Idempotency-Key': randomUUID(),
    },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as { data?: Record<string, unknown>; error?: { code: string } };
  return { status: res.status, body: json };
};
const newUser = async (role: 'super_admin' | 'game_designer', grantedBy?: string) => {
  const id = randomUUID();
  await sql`insert into auth.users (id, email) values (${id}, ${`${id}@example.test`})`.execute(
    owner,
  );
  await sql`insert into admin.roles (user_id, role, granted_by) values (${id}, ${role}, ${grantedBy ?? null})`.execute(
    owner,
  );
  return id;
};
/** Version publiée par le concepteur ; ses biens comprennent tous ceux que le monde porte : elle n'en retire aucun. */
const publish = async () => {
  const held = await sql<{ good_id: string }>`
    select good_id from game.inventories where quantity > 0 union select good_id from game.orders where status = 'open'
    union select c.good_id from game.voyage_cargo c join game.voyages v on v.id = c.voyage_id where v.arrived_at is null`.execute(
    db,
  );
  const known = new Set(SAME_CLOCK.goods.map((good) => good.id));
  const kept = held.rows
    .filter((row) => !known.has(row.good_id))
    .map((row) => ({ id: row.good_id, tier: 'raw', referencePriceOboles: 1, elasticity: 1 }));
  const config = { ...SAME_CLOCK, goods: [...SAME_CLOCK.goods, ...kept] };
  const published = await send(designer, 'admin.publishConfig', { config });
  return String(published.body.data?.['versionId']);
};
/** Programmation posée en base, loin de toute clôture ; annulée à la fin du fichier si elle ne l'est pas. */
const versions: string[] = [];
const activation = async (versionId: string, due: string) => {
  versions.push(versionId);
  const row = await sql<{ id: string }>`
    insert into config.activations (version_id, activate_at, created_by)
    values (${versionId}, ${due}::timestamptz, ${root}) returning id`.execute(owner);
  return row.rows[0]?.id ?? '';
};
const cancelled = async (ids: string[]) =>
  Number(
    (
      await sql<{ n: string }>`
        select count(*) as n from config.activation_cancellations
        where activation_id = any(${ids}::uuid[])`.execute(owner)
    ).rows[0]?.n,
  );

let root: string;
let designer: string;
beforeAll(async () => {
  await ensureInitialConfig(db, INITIAL_CONFIG);
  root = await newUser('super_admin');
  designer = await newUser('game_designer', root);
});
afterAll(async () => {
  // Rien de ce fichier ne reste programmé : la version en vigueur le reste.
  await sql`insert into config.activation_cancellations (activation_id, cancelled_by)
    select a.id, ${root}::uuid from config.activations a
    where a.version_id = any(${versions}::uuid[]) and a.activate_at > now() + interval '1 minute'
      and not exists (select 1 from config.activation_cancellations c where c.activation_id = a.id)`.execute(
    owner,
  );
  await Promise.all([db.destroy(), owner.destroy()]);
});

describe('programmation et annulation : verrou et durée (#1110)', () => {
  it('deux annulations de la même clôture ne s’interbloquent pas : la seconde attend la première', async () => {
    const versionId = await publish();
    const due = new Date(Date.now() + 7_200_000).toISOString();
    const [a1, a2, a3] = [
      await activation(versionId, due),
      await activation(versionId, due),
      await activation(versionId, due),
    ];
    // Une transaction tient une annulation de la troisième, sans la valider. Chaque annulation inscrit la sienne,
    // puis les autres de la clôture, la plus récente d'abord : sans verrou, la première tiendrait a1 et attendrait a3,
    // la seconde tiendrait a2 et attendrait a3 ; a3 libérée, chacune attendrait l'autre.
    const holder = await heldOpen(owner);
    await sql`insert into config.activation_cancellations (activation_id, cancelled_by)
      values (${a3}, ${root})`.execute(holder.trx);
    const first = send(root, 'admin.cancelActivation', { activationId: a1 });
    expect(await waitUntil(async () => (await blockedBy(owner, holder.pid)).length === 1)).toBe(
      true,
    );
    const [firstPid = 0] = await blockedBy(owner, holder.pid);
    const second = send(root, 'admin.cancelActivation', { activationId: a2 });
    const waiting = async () =>
      (await blockedBy(owner, holder.pid)).length + (await blockedBy(owner, firstPid)).length;
    expect(await waitUntil(async () => (await waiting()) === 2)).toBe(true);
    await holder.release(false);
    const outcomes = await Promise.all([first, second]);
    expect(outcomes.map((outcome) => outcome.status)).toEqual([200, 409]);
    expect(outcomes[1].body.error?.code).toBe('CONFIG_ACTIVATION_CANCELLED');
    expect(await cancelled([a1, a2, a3])).toBe(3);
  });

  it('une instruction bloquée est abandonnée au bout de dix secondes, à la programmation comme à l’annulation', async () => {
    const versionId = await publish();
    const pending = await activation(versionId, new Date(Date.now() + 7_200_000).toISOString());
    // Une transaction tient le verrou des annulations et la table des programmations.
    const holder = await heldOpen(owner);
    try {
      await sql`select pg_advisory_xact_lock(hashtext('config.activation_cancellations'))`.execute(
        holder.trx,
      );
      await sql`lock table config.activations in share mode`.execute(holder.trx);
      const both = Promise.all([
        send(root, 'admin.cancelActivation', { activationId: pending }),
        send(root, 'admin.scheduleConfig', { versionId, confirmRetiredInUse: true }),
      ]);
      expect(await waitUntil(async () => (await blockedBy(owner, holder.pid)).length === 2)).toBe(
        true,
      );
      const timeout = new Promise((resolve) => setTimeout(() => resolve('pending'), 15_000));
      const outcomes = await Promise.race([both, timeout]);
      expect(outcomes).toEqual([
        expect.objectContaining({ status: 500 }),
        expect.objectContaining({ status: 500 }),
      ]);
    } finally {
      await holder.release(false);
    }
    expect(await cancelled([pending])).toBe(0);
    // Rien n'est programmé de plus que la programmation posée par le test.
    const rows =
      await sql`select id from config.activations where version_id = ${versionId}`.execute(owner);
    expect(rows.rows).toEqual([{ id: pending }]);
  }, 40_000);
});
