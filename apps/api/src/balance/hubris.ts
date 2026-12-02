import { gameDayAt } from '@oikos/sim';
import { sql } from 'kysely';
import { cash, config, type City, type House } from './city';
import { reserveOf } from './liturgy';
import { assertAdmitted } from './strategy';

/*
 * Hybris et Némésis jouées par le banc (#765, docs/specs/07-dieux-faveur-evenements.md 7.2). La clôture tient la jauge
 * de chaque maison (`hubrisGauge`) et lui adresse ses présages (`nemesis`) ; le banc y joue deux choses.
 * Les dates d'abord : la jauge lit la part de chaque maison dans les échanges des derniers jours jusqu'à l'instant de la
 * clôture, quand le banc échange à l'instant réel de la base. Il ramène donc chaque échange à son jour de jeu
 * (`dateTrades`), comme il le fait des sites et des baux (`dates.ts`) ; les mesures du banc lisent les échanges par rang.
 * La stratégie ensuite : une maison qui reçoit un présage redistribue plutôt que de risquer (7.2) ; elle offre au dieu de
 * sa cité de quoi ramener sa jauge au seuil avant l'échéance (`answerOmen`), si sa trésorerie le permet au-delà de sa
 * réserve. Le banc ne joue pas les sanctions : un présage qui frappe le fait échouer (`balance-world.bench.ts`).
 */
/** Ce que le banc a vu de l'Hybris : présages reçus et réglés, oboles offertes pour les éviter (puits `sink_offerings`). */
export interface Hubris {
  answered: Set<string>;
  offerings: number;
  offeredOboles: number;
}
export const newHubris = (): Hubris => ({ answered: new Set(), offerings: 0, offeredOboles: 0 });

/**
 * Ramène les échanges du monde de rang supérieur à `afterSeq` à l'instant de jeu `at` (garde de la table coupée le temps
 * de l'écriture). Le jour suffit : la jauge compte les échanges entre deux instants de clôture. Deux parties jouées en
 * même temps sur une base (simulateur) se sérialisent par un verrou consultatif, comme les événements (`events.ts`).
 */
export async function dateTrades(world: City, afterSeq: number, at: Date) {
  await world.owner.connection().execute(async (conn) => {
    await sql`select pg_advisory_lock(hashtext('balance.trades_guard'))`.execute(conn);
    try {
      await conn.transaction().execute(async (trx) => {
        await sql`alter table game.trades disable trigger trades_immutable`.execute(trx);
        await sql`update game.trades set created_at = ${at}
          where world_id = ${world.worldId} and seq > ${afterSeq}`.execute(trx);
        await sql`alter table game.trades enable trigger trades_immutable`.execute(trx);
      });
    } finally {
      await sql`select pg_advisory_unlock(hashtext('balance.trades_guard'))`.execute(conn);
    }
  });
}

/**
 * Oboles d'une offrande qui ramène une jauge `gauge` sous le seuil à l'échéance, `days` clôtures plus tard, avec la marge
 * d'une liturgie prélevée d'office (`leviedLiturgyWeight`), que la maison ne prévoit pas : son excès sur le seuil moins
 * cette marge, plus ce que ses gains de chaque jour (`daily`, parts de marché et fortune) ajoutent au-delà du déclin,
 * plus un point, au taux de la configuration (`offeringReliefBps` dix-millièmes de point par obole), arrondi au-dessus.
 */
export function omenOffering(input: {
  gauge: number;
  daily: number;
  days: number;
  rules: {
    threshold: number;
    leviedLiturgyWeight: number;
    dailyDecay: number;
    offeringReliefBps: number;
  };
}) {
  const { threshold, leviedLiturgyWeight, dailyDecay, offeringReliefBps } = input.rules;
  const relief =
    Math.max(0, input.gauge - (threshold - leviedLiturgyWeight)) +
    input.days * Math.max(0, input.daily - dailyDecay) +
    1;
  return Math.ceil((relief * 10_000) / offeringReliefBps);
}

/**
 * Réponse d'une maison à un présage en attente : une offrande d'oboles au dieu de sa cité, de quoi retirer de sa jauge son
 * excès sur le seuil et ce que ses gains de chaque jour (parts de marché et fortune, moins le déclin) y ajouteront d'ici
 * l'échéance, datée de l'heure de jeu `now`. La clôture la compte avec une clôture de retard (7.2) : la maison répond le
 * matin du présage ou, faute de trésorerie au-delà de sa réserve, le lendemain ; plus tard, l'offrande viendrait trop tard.
 */
export async function answerOmen(city: City, house: House, now: Date, hubris: Hubris) {
  const rules = config.hubris;
  if (!rules?.nemesis || rules.offeringReliefBps === 0) return;
  const omen = await city.db
    .selectFrom('game.nemesis_omens')
    .select(['id', 'omen_day', 'due_day'])
    .where('house_id', '=', house.houseId)
    .where('outcome', 'is', null)
    .executeTakeFirst();
  if (!omen || hubris.answered.has(omen.id) || gameDayAt(now, config.clock) > omen.due_day - 2)
    return;
  const { rows } = await sql<{ gauge: string; daily: string }>`select h.gauge::text,
      coalesce((select sum(l.amount) from game.hubris_ledger l where l.house_id = h.house_id
        and l.cause in ('market_share', 'wealth') and l.game_day = ${omen.omen_day}), 0)::text as daily
    from game.hubris h where h.house_id = ${house.houseId}`.execute(city.db);
  const oboles = omenOffering({
    gauge: Number(rows[0]?.gauge ?? 0),
    daily: Number(rows[0]?.daily ?? 0),
    days: omen.due_day - omen.omen_day,
    rules: { ...rules, threshold: rules.nemesis.threshold },
  });
  if ((await cash(city, house.houseId)) - reserveOf(city, house) < oboles) return;
  hubris.answered.add(omen.id);
  const godId = config.cities.find((each) => each.id === city.slug)?.patronGodId;
  const charisPerObole = config.gods.find((god) => god.id === godId)?.charisPerObole ?? 0;
  if (!godId || charisPerObole === 0) return;
  const offered = await city.send(house.user, 'temple.makeOffering', {
    godId,
    oboles,
    goods: [],
    expectedCharis: oboles * charisPerObole,
  });
  assertAdmitted(offered, false, 'temple.makeOffering');
  await city.owner.transaction().execute(async (trx) => {
    await sql`alter table game.offerings disable trigger offerings_immutable`.execute(trx);
    await sql`update game.offerings set created_at = ${now} where id = ${offered.data.offeringId}`.execute(
      trx,
    );
    await sql`alter table game.offerings enable trigger offerings_immutable`.execute(trx);
  });
  hubris.offerings += 1;
  hubris.offeredOboles += oboles;
}

/**
 * Jauges, paliers et présages du monde à la fin du banc, lus dans la base.
 * Le pic est le plus haut solde de fin de jour de jeu (7.2) : la jauge ne se lit qu'après la variation d'une clôture, et les
 * lignes d'un même jour n'ont pas d'ordre (`id` est un UUID v7 aléatoire) ; on les somme donc avant de cumuler.
 */
export async function hubrisBalance(world: Pick<City, 'db' | 'worldId'>) {
  const tiers = config.hubris?.tiers ?? [];
  const { rows: gauges } = await sql<{
    house_id: string;
    peak: string;
    market: string;
    omens: number;
  }>`select d.house_id, max(d.running)::text as peak,
      coalesce(sum(d.market), 0)::text as market,
      (select count(*)::integer from game.nemesis_omens o where o.house_id = d.house_id) as omens
    from (select house_id, game_day, sum(sum(amount)) over (partition by house_id order by game_day) as running,
        sum(amount) filter (where cause = 'market_share') as market
      from game.hubris_ledger where world_id = ${world.worldId}
      group by house_id, game_day) d
    group by d.house_id`.execute(world.db);
  const { rows: omens } = await sql<{ outcome: string | null; n: string; oboles: string }>`
    select outcome, count(*)::text as n, coalesce(sum(oboles), 0)::text as oboles from game.nemesis_omens
    where world_id = ${world.worldId} group by outcome`.execute(world.db);
  const count = (outcome: string | null) =>
    Number(omens.find((row) => row.outcome === outcome)?.n ?? 0);
  const tierOf = (gauge: number) => tiers.filter((bound) => gauge >= bound).length;
  return {
    /** Palier le plus haut atteint par chaque maison qui a une jauge, et l'Hybris qu'elle doit à ses parts de marché. */
    houses: gauges.map((row) => ({
      houseId: row.house_id,
      peakTier: tierOf(Number(row.peak)),
      peak: Number(row.peak),
      market: Number(row.market),
      omens: row.omens,
    })),
    omens: count(null) + count('averted') + count('struck'),
    averted: count('averted'),
    struck: count('struck'),
    /** Amendes des procès, détruites au puits `sink_nemesis`. */
    fines: omens.reduce((sum, row) => sum + Number(row.oboles), 0),
  };
}
