import { randomUUID } from 'node:crypto';
import { adminIndicatorsSchema, ADMIN_ROLES } from '@oikos/contracts';
import { createDb, serviceRoleUrl } from '@oikos/db';
import { sql } from 'kysely';
import { afterAll, expect, it } from 'vitest';
import { readIndicators } from './admin-indicators';
import { createApp } from './app';
import { unlimited } from './rate-limit';
import { createTelemetry } from './telemetry';
import { TEST_CONFIG, testVerifier } from './test-config';

// Indicateurs de réussite (#1488), contre Supabase local : la route, ses rôles et la forme de sa réponse. Les mesures
// elles-mêmes sont vérifiées en pgTAP (1488) sur un jeu construit à la main.
const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const db = createDb(serviceRoleUrl(DATABASE_URL));
const owner = createDb(DATABASE_URL);
const app = createApp({
  db,
  telemetry: createTelemetry(db),
  verifyToken: testVerifier,
  rateLimiter: unlimited,
  loadConfig: async () => TEST_CONFIG,
});
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

let root: string | null = null;
async function user(role?: string) {
  if (role && role !== 'super_admin') root ??= await user('super_admin');
  const id = randomUUID();
  await sql`insert into auth.users (id, email) values (${id}, ${`${id}@example.test`})`.execute(
    owner,
  );
  if (role)
    await sql`insert into admin.roles (user_id, role, granted_by) values (${id}, ${role}, ${root})`.execute(
      owner,
    );
  if (role === 'super_admin') root ??= id;
  return id;
}
const get = (id: string) =>
  app.request('/api/admin/indicators', { headers: { authorization: `Bearer aal2:${id}` } });

it('lit les huit indicateurs de la configuration, les sessions étant non mesurées', async () => {
  const res = await get(await user('observer'));
  expect(res.status).toBe(200);
  const body = (await res.json()) as { ok: true; data: unknown };
  const data = adminIndicatorsSchema.parse(body.data);
  const { indicators: cfg } = TEST_CONFIG.config;
  expect(data.indicators.map((row) => `${row.id}${row.days ?? ''}`)).toEqual([
    'retention1',
    'retention7',
    'retention30',
    'sessions',
    'votedOrWrote',
    'contract',
    'paying',
    'aiCost',
  ]);
  expect(data.indicators.find((row) => row.id === 'sessions')).toMatchObject({
    status: 'unmeasured',
    value: null,
    numerator: null,
    target: cfg.sessionsPerActivePlayerPerDayMin,
  });
  expect(data.indicators.find((row) => row.id === 'aiCost')?.target).toBe(cfg.aiCostMaxMicroEuros);
});

it('ouverte au super-administrateur, au concepteur et à l’observateur ; fermée aux autres rôles et aux joueurs', async () => {
  const allowed = new Set(['super_admin', 'game_designer', 'observer']);
  for (const role of ADMIN_ROLES)
    expect((await get(await user(role))).status, role).toBe(allowed.has(role) ? 200 : 403);
  expect((await get(await user())).status).toBe(403);
});

it('à une date sans aucune commande, tout est inconnu : aucun zéro inventé, aucune alerte', async () => {
  const data = await readIndicators(db, TEST_CONFIG.config, new Date('2001-01-01T00:00:00Z'));
  const measured = data.indicators.filter((row) => row.status !== 'unmeasured');
  expect(measured.map((row) => [row.status, row.value])).toEqual(
    measured.map(() => ['unknown', null]),
  );
  expect(data.indicators.some((row) => row.status === 'missed')).toBe(false);
});
