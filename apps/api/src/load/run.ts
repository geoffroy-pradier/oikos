import { randomUUID } from 'node:crypto';
import type { Db } from '@oikos/db';
import { createRng } from '@oikos/sim';
import { sql } from 'kysely';
import type { createApp } from '../app';
import { auditLedger, ledgerBreaches } from './ledger';
import { lettersOf, play, type Send, type SimulatedPlayer } from './player';
import type { LoadReport } from './report';
import { breaches, summarize, summarizeByCommand, type Sample } from './stats';
import type { LoadProfile, LoadThresholds } from './thresholds';

/** Blé donné à chaque joueur pour ses ventes, par le journal des stocks. */
const WHEAT_PER_PLAYER = 200;
/** Les quatre cités de la configuration initiale. */
const CITIES = 4;

export function sendThrough(app: ReturnType<typeof createApp>): Send {
  return async (user, command, body, key) => {
    const res = await app.request(`/api/commands/${command}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${user}`,
        'Idempotency-Key': key,
      },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as never };
  };
}

/** Un monde, quelques cités, une élection au dépôt dans chacune : tout ce que les commandes jouées supposent. */
async function openWorld(owner: Db) {
  const worldId = randomUUID();
  await sql`insert into game.worlds (id, slug, name) values (${worldId}, ${`l-${worldId.slice(0, 12)}`}, 'Banc de charge')`.execute(
    owner,
  );
  const cities: { cityId: string; electionId: string }[] = [];
  for (let index = 0; index < CITIES; index += 1) {
    const [cityId, electionId] = [randomUUID(), randomUUID()];
    await sql`insert into game.cities (id, world_id, slug, name) values (${cityId}, ${worldId}, ${`c${index}-${cityId.slice(0, 8)}`}, 'Cité de charge')`.execute(
      owner,
    );
    await sql`insert into game.elections (id, world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at)
      values (${electionId}, ${worldId}, ${cityId}, 'archon', now() - interval '1 hour', now() + interval '1 day',
        now() + interval '2 days', now() + interval '30 days')`.execute(owner);
    cities.push({ cityId, electionId });
  }
  return { worldId, cities };
}

/** Fonde la maison d'un joueur par la commande réelle, la fait citoyenne et lui donne du blé. */
async function enroll(
  db: Db,
  owner: Db,
  send: Send,
  world: { worldId: string; cities: { cityId: string; electionId: string }[] },
  index: number,
  seed: string,
): Promise<SimulatedPlayer> {
  const user = randomUUID();
  const target = world.cities[index % world.cities.length];
  if (!target) throw new Error('Aucune cité dans le monde du banc');
  const { cityId, electionId } = target;
  await sql`insert into auth.users (id, email) values (${user}, ${`${user}@example.test`})`.execute(
    owner,
  );
  const founded = await send(
    user,
    'house.create',
    {
      cityId,
      name: `Charge ${lettersOf(user.slice(0, 12))}`,
      blazon: { shape: 'hoplon', tincture: 'aegean', emblem: 'owl' },
      birth: { year: 1990, month: 1 },
    },
    randomUUID(),
  );
  const houseId = (founded.body.data as { houseId?: string } | undefined)?.houseId;
  if (!houseId)
    throw new Error(`La maison du joueur ${index} n'a pas été fondée (${founded.status})`);
  await sql`update game.citizenships set status = 'citizen', since = now() where house_id = ${houseId}`.execute(
    owner,
  );
  const inventory = await db
    .insertInto('game.inventories')
    .values({ world_id: world.worldId, house_id: houseId, city_id: cityId, good_id: 'wheat' })
    .returning('id')
    .executeTakeFirstOrThrow();
  await db
    .insertInto('game.stock_ledger')
    .values({
      world_id: world.worldId,
      good_id: 'wheat',
      quantity: WHEAT_PER_PLAYER,
      from_system: 'production',
      to_inventory_id: inventory.id,
      kind: 'load.seed',
    })
    .execute();
  return { user, houseId, cityId, electionId, rng: createRng(`${seed}:${index}`), openOrders: [] };
}

export interface LoadRun {
  profile: LoadProfile;
  thresholds: LoadThresholds;
  seed: string;
}

/** Joue le banc : inscrit les joueurs, les lance tous en même temps, puis contrôle le grand livre. */
export async function runLoad(
  deps: { app: ReturnType<typeof createApp>; db: Db; owner: Db },
  run: LoadRun,
): Promise<LoadReport> {
  const { app, db, owner } = deps;
  const send = sendThrough(app);
  const world = await openWorld(owner);
  const players: SimulatedPlayer[] = [];
  // L'inscription n'est pas mesurée : elle prépare le monde, par petits lots pour ne pas saturer la base.
  for (let from = 0; from < run.profile.players; from += 10) {
    const batch = Array.from({ length: Math.min(10, run.profile.players - from) }, (_, offset) =>
      enroll(db, owner, send, world, from + offset, run.seed),
    );
    players.push(...(await Promise.all(batch)));
  }
  const startedAt = new Date();
  const started = performance.now();
  const played = await Promise.all(
    players.map((player) => play(player, run.profile.rounds, send, run.profile.thinkMs)),
  );
  const durationMs = performance.now() - started;
  const samples: Sample[] = played.flat();
  const overall = summarize(samples);
  const ledger = await auditLedger(db, [world.worldId]);
  return {
    startedAt: startedAt.toISOString(),
    profile: run.profile,
    durationMs: Math.round(durationMs),
    throughput: Math.round((samples.length / (durationMs / 1000)) * 10) / 10,
    overall,
    byCommand: summarizeByCommand(samples),
    ledger,
    thresholds: run.thresholds,
    breaches: [...breaches(overall, run.thresholds), ...ledgerBreaches(ledger)],
  };
}
