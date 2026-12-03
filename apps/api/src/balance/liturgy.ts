import { MAX_ORDER_QUANTITY } from '@oikos/contracts';
import { sql } from 'kysely';
import { cash, config, recipeOf, wageOf, worstLodging, type City, type House } from './city';
import { place, upkeepOf } from './strategy';

/*
 * Liturgies de la stratégie scriptée (#721, docs/specs/06-cites-politique-communaute.md 6.4 et 5.5) : une maison que la
 * clôture a désignée accomplit sa liturgie (`liturgy.perform`) si sa trésorerie, hors séquestre, couvre le dû et garde
 * `RESERVE_DAYS` jours de ses dépenses courantes ; sinon, ou si la maison est de celles qui se dérobent toujours
 * (`EVADE_EVERY`), elle s'y dérobe, et la clôture de l'échéance prélève d'office ce que la trésorerie couvre
 * (`liturgy.levy`). Depuis #1029, une maison qui se dérobe dépense comme les autres jusqu'à l'échéance, puis cache la
 * veille ce qu'elle peut du dû en séquestre (`hideFromLevy`). Le seuil et la part des maisons qui se dérobent sont des
 * choix de stratégie, pas de l'équilibrage du jeu.
 */
/** Jours d'entretien, de salaires et d'hébergement (au pire prix) qu'une maison garde après avoir accompli une liturgie. */
const RESERVE_DAYS = 3;
/** Faste ajouté au dû : aucun, le banc ne joue pas la surenchère. */
const SPLENDOR = 0;
/** Une maison sur `EVADE_EVERY`, dans l'ordre des maisons du banc, s'est donné pour règle de se dérober toujours. */
export const EVADE_EVERY = 4;

/** Ce que les maisons du banc ont payé aux liturgies, par voie. */
export interface Liturgies {
  performed: number;
  /** Oboles payées par les liturgies accomplies (dû et faste). */
  performedOboles: number;
  /** Liturgies auxquelles une maison s'est dérobée, réglées par le prélèvement d'office de leur échéance. */
  evaded: number;
  /** Oboles que le prélèvement d'office a prises, d'après le résumé de l'étape de la clôture. */
  leviedOboles: number;
  /** Liturgies prélevées en partie seulement : la trésorerie ne couvrait pas le dû. */
  partial: number;
  /** Oboles que le prélèvement d'office a ramenées à la trésorerie, depuis le séquestre des ordres annulés (#1029). */
  drawnOboles: number;
  /**
   * Oboles que les maisons qui se dérobent ont mises en séquestre la veille de l'échéance (#1029), hors celles que la
   * clôture n'a pas eu à reprendre, la trésorerie couvrant le dû (`coveredOboles`).
   */
  hiddenOboles: number;
  /** Séquestres que la clôture n'a pas eu à reprendre, la trésorerie couvrant le dû, et leurs oboles (#1150). */
  covered: number;
  coveredOboles: number;
  /** Achats cachés encore ouverts après la clôture de leur échéance, que le prélèvement aurait dû annuler (#1029). */
  leftHidden: number;
  /** Oboles que les maisons qui esquivent par les stocks ont dépensées en marchandise avant l'échéance (#1150). */
  stockedOboles: number;
  /** Oboles que les maisons qui esquivent par le coffre ont versées au capital de leur banque la veille (#1150). */
  vaultedOboles: number;
  /** Prélèvements qui ont repris du capital au coffre de la banque de leur maison, et les oboles reprises (#1150). */
  vaultLevies: number;
  vaultDrawnOboles: number;
}
export const newLiturgies = (): Liturgies => ({
  performed: 0,
  performedOboles: 0,
  evaded: 0,
  leviedOboles: 0,
  partial: 0,
  drawnOboles: 0,
  hiddenOboles: 0,
  covered: 0,
  coveredOboles: 0,
  leftHidden: 0,
  stockedOboles: 0,
  vaultedOboles: 0,
  vaultLevies: 0,
  vaultDrawnOboles: 0,
});

/** Résumé de l'étape `liturgyLevy` d'une clôture jouée. */
export function countLevy(liturgies: Liturgies, summary: Record<string, unknown>) {
  const levy = summary['liturgyLevy'] as
    { leviedOboles?: number; partial?: number; drawnOboles?: number } | undefined;
  liturgies.leviedOboles += levy?.leviedOboles ?? 0;
  liturgies.partial += levy?.partial ?? 0;
  liturgies.drawnOboles += levy?.drawnOboles ?? 0;
}

/**
 * L'échéance d'une liturgie ramenée à l'instant réel, le temps de `body` : les commandes jugent l'échéance à l'heure de
 * la base, alors que la clôture désigne et prélève à l'heure de jeu (comme `atRealTime`). La garde de règlement est
 * levée pour cette seule écriture.
 */
async function atRealTime<T>(city: City, liturgyId: string, now: Date, body: () => Promise<T>) {
  const gap = Date.now() - now.getTime();
  const shift = (sign: 1 | -1) =>
    city.owner.transaction().execute(async (trx) => {
      await sql`alter table game.liturgies disable trigger liturgies_settle`.execute(trx);
      await sql`update game.liturgies set due_at = due_at + ${sign * gap}::float8 * interval '1 millisecond'
        where id = ${liturgyId}`.execute(trx);
      await sql`alter table game.liturgies enable trigger liturgies_settle`.execute(trx);
    });
  await shift(1);
  try {
    return await body();
  } finally {
    await shift(-1);
  }
}

/** Matinée d'une maison : ses liturgies désignées, accomplies ou laissées au prélèvement d'office. */
export async function liturgyMorning(
  city: City,
  house: House,
  now: Date,
  liturgies: Liturgies,
  known: Set<string>,
  evades: boolean,
) {
  const open = await city.db
    .selectFrom('game.liturgies')
    .select(['id', 'due'])
    .where('house_id', '=', house.houseId)
    .where('status', '=', 'assigned')
    .orderBy('due_at')
    .execute();
  for (const liturgy of open) {
    if (known.has(liturgy.id)) continue;
    known.add(liturgy.id);
    const due = Number(liturgy.due);
    if (evades || (await cash(city, house.houseId)) < due + SPLENDOR + reserveOf(city, house)) {
      liturgies.evaded += 1;
      continue;
    }
    const done = await atRealTime(city, liturgy.id, now, () =>
      city.send(house.user, 'liturgy.perform', {
        liturgyId: liturgy.id,
        expectedDue: due,
        splendor: SPLENDOR,
      }),
    );
    if (!done.ok) throw new Error(`liturgy.perform: ${done.error?.code}`);
    liturgies.performed += 1;
    liturgies.performedOboles += due + SPLENDOR;
  }
}

/** `RESERVE_DAYS` jours d'entretien, de salaires et d'hébergement (au pire prix) des sites de la maison. */
export function reserveOf(city: City, house: House) {
  const perWorker = wageOf(city) + worstLodging(city);
  return (
    RESERVE_DAYS *
    house.sites.reduce(
      (sum, site) => sum + upkeepOf(site.recipeId) + recipeOf(site.recipeId).workers * perWorker,
      0,
    )
  );
}

/** Dû des liturgies encore désignées de la maison, échues au plus tard à `by` (toutes, sans `by`). */
export async function assignedDue(city: City, house: House, by?: Date) {
  let query = city.db
    .selectFrom('game.liturgies')
    .select(sql<string>`coalesce(sum(due), 0)::text`.as('total'))
    .where('house_id', '=', house.houseId)
    .where('status', '=', 'assigned');
  if (by) query = query.where('due_at', '<=', by);
  return Number((await query.executeTakeFirstOrThrow()).total);
}

/** Le bien le plus cher du catalogue : un achat à une obole n'en trouve aucun vendeur. */
const HIDING_GOOD = [...config.goods].sort(
  (a, b) => b.referencePriceOboles - a.referencePriceOboles || a.id.localeCompare(b.id),
)[0]?.id;

/**
 * Esquive par le séquestre (#1029), jouée après les matinées : une maison qui élude des liturgies échues à la clôture
 * `nextClose` y met, la veille, toute sa trésorerie au-delà de sa réserve, par un achat à une obole du bien
 * le plus cher, que personne ne lui vend. Le prélèvement d'office annule l'ordre et prend le séquestre ; un ordre qui
 * reste est annulé le lendemain matin avec les autres (`cancelOpen`). Rend les oboles mises en séquestre.
 */
export async function hideFromLevy(city: City, house: House, nextClose: Date) {
  if ((await assignedDue(city, house, nextClose)) === 0) return 0;
  // Tout au-delà de sa réserve, même au-delà du dû : ce qui resterait en trésorerie serait prélevé d'abord.
  const hidden = Math.min(
    MAX_ORDER_QUANTITY,
    (await cash(city, house.houseId)) - reserveOf(city, house),
  );
  if (!HIDING_GOOD || hidden <= 0) return 0;
  return (await place(city, house, HIDING_GOOD, 'buy', 1, hidden)) ? hidden : 0;
}

/**
 * Achats cachés (`hideFromLevy`) encore ouverts dans le monde, lus juste après la clôture `close` (la précédente à
 * `since`) : chacun a été posé la veille, pour des liturgies de sa maison échues à cette clôture. Le prélèvement d'office
 * ne reprend le séquestre que pour ce que la trésorerie ne couvre pas (6.4) : un achat qui reste alors que la trésorerie
 * a couvert tous ces dus n'a rien caché (`covered`, ses oboles dans `coveredOboles`) ; tout autre achat qui reste est
 * une faute (`left`). Le matin suivant les annule.
 */
export async function openHidden(city: City, since: Date, close: Date) {
  const { rows } = await sql<{ covered: boolean; remaining: string }>`select
      exists (select 1 from game.liturgies l where l.house_id = o.house_id and l.due_at > ${since}
          and l.due_at <= ${close} and l.status = 'levied')
        and not exists (select 1 from game.liturgies l where l.house_id = o.house_id and l.due_at > ${since}
          and l.due_at <= ${close} and (l.status <> 'levied' or l.paid < l.due)) as covered,
      o.remaining::text as remaining
    from game.orders o
    where o.world_id = ${city.worldId} and o.good_id = ${HIDING_GOOD ?? ''} and o.side = 'buy' and o.price = 1
      and o.status = 'open'`.execute(city.db);
  const covered = rows.filter((row) => row.covered);
  return {
    left: rows.length - covered.length,
    covered: covered.length,
    coveredOboles: covered.reduce((sum, row) => sum + Number(row.remaining), 0),
  };
}
