import { sql } from 'kysely';
import { shipUpkeepDue, type Carrier } from './carrier';
import {
  cash,
  recipeOf,
  setCashGoal,
  setOwedToLevy,
  wageOf,
  worstLodging,
  type City,
  type House,
} from './city';
import { upkeepOf } from './strategy';

/*
 * Liturgies de la stratégie scriptée (#721, #1093, docs/specs/06-cites-politique-communaute.md 6.4 et 5.5), en joueur
 * rationnel : dès sa désignation, une maison qui doit garder son dû et ses dépenses jusqu'à la clôture suivante vend du
 * stock pour les couvrir (`liquidate`), le bien le moins utile à son activité d'abord ; un armateur vend son stock de
 * port. Elle accomplit sa liturgie (`liturgy.perform`) le premier matin où sa trésorerie couvre le dû et ces dépenses ;
 * au matin de l'échéance, elle y renonce, et la clôture prélève d'office ce que la trésorerie couvre (`liturgy.levy`).
 * Une maison sur `EVADE_EVERY` s'est donné pour règle de se dérober toujours : elle vend aussi de quoi laisser au
 * prélèvement son dû et garder ses dépenses. Ce sont des choix de stratégie, pas de l'équilibrage du jeu.
 */
/** Faste ajouté au dû : aucun, le banc ne joue pas la surenchère. */
const SPLENDOR = 0;
/** Une maison sur `EVADE_EVERY`, dans l'ordre des maisons du banc, s'est donné pour règle de se dérober toujours. */
export const EVADE_EVERY = 4;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Trésorerie d'un armateur à sa désignation, par liturgie : son fonds de roulement, qu'il garde tant qu'il peut. */
const workingCapital = new Map<string, number>();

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
}
export const newLiturgies = (): Liturgies => ({
  performed: 0,
  performedOboles: 0,
  evaded: 0,
  leviedOboles: 0,
  partial: 0,
});

/** Résumé de l'étape `liturgyLevy` d'une clôture jouée. */
export function countLevy(liturgies: Liturgies, summary: Record<string, unknown>) {
  const levy = summary['liturgyLevy'] as { leviedOboles?: number; partial?: number } | undefined;
  liturgies.leviedOboles += levy?.leviedOboles ?? 0;
  liturgies.partial += levy?.partial ?? 0;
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

/** Dépenses de la maison jusqu'à la clôture suivante : entretien, salaires, hébergement au pire prix, navire. */
const expensesOf = (city: City, house: House, now: Date) =>
  house.sites.reduce(
    (sum, site) =>
      sum +
      upkeepOf(site.recipeId) +
      recipeOf(site.recipeId).workers * (wageOf(city) + worstLodging(city)),
    'home' in house ? shipUpkeepDue(house as Carrier, now) : 0,
  );

/**
 * Matinée d'une maison : ses liturgies désignées, accomplies dès que sa trésorerie couvre le dû et ses dépenses
 * jusqu'à la clôture suivante, ou laissées au prélèvement d'office ; tant qu'il en reste, le but de trésorerie de la
 * maison (`setCashGoal`) lui fait vendre du stock.
 */
export async function liturgyMorning(
  city: City,
  house: House,
  now: Date,
  liturgies: Liturgies,
  known: Set<string>,
  evades: boolean,
) {
  setOwedToLevy(house.houseId, 0);
  const open = await city.db
    .selectFrom('game.liturgies')
    .select(['id', 'due', 'due_at'])
    .where('house_id', '=', house.houseId)
    .where('status', '=', 'assigned')
    .orderBy('due_at')
    .execute();
  const expenses = expensesOf(city, house, now);
  let [owed, goal] = [0, 0];
  for (const liturgy of open) {
    const due = Number(liturgy.due);
    const first = !known.has(liturgy.id);
    known.add(liturgy.id);
    const treasury = (await cash(city, house.houseId)) - owed;
    // Un armateur lève tout son dû sur son stock de port et garde son fonds de roulement, sauf au matin de l'échéance.
    const last = liturgy.due_at.getTime() - now.getTime() < DAY_MS;
    if (first && 'home' in house) workingCapital.set(liturgy.id, treasury);
    const kept = last ? expenses : Math.max(expenses, workingCapital.get(liturgy.id) ?? 0);
    if (!evades && treasury >= due + SPLENDOR + kept) {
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
      continue;
    }
    // Éludée : à la désignation pour qui se dérobe toujours, au matin de l'échéance pour qui n'a pas pu lever son dû.
    if (evades ? first : last) liturgies.evaded += 1;
    owed += due;
    goal = Math.max(goal, kept);
  }
  // Le dû qui reste n'est pas dépensé ; la maison garde, en plus, ses dépenses jusqu'à la clôture suivante.
  setOwedToLevy(house.houseId, owed);
  setCashGoal(house.houseId, owed > 0 ? goal : 0);
}
