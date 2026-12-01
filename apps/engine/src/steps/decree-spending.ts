import {
  decreeAppliedSchema,
  decreeLapsedSchema,
  decreeProposalSchema,
  leagueTreasurySharedSchema,
  type DecreeProposal,
} from '@oikos/contracts';
import { lockLeagueTreasury, type Db } from '@oikos/db';
import {
  decreeSpendingDecision,
  leagueTreasuryShares,
  type DecreeSpendingDecision,
  type SystemAccountKey,
} from '@oikos/sim';
import { sql } from 'kysely';
import type { CloseStep } from '../close';
import { lockUpkeepSinks } from './site-upkeep';

/** Puits de chaque modèle de dépense (docs/specs/05-economie.md, 5.5), verrouillés dans cet ordre. */
const SINKS = {
  festival: 'sink_festivals',
  public_works: 'sink_public_works',
} as const satisfies Record<string, SystemAccountKey>;
const MODELS = ['public_works', 'festival', 'league_contribution'] as const;
type Spending = Extract<DecreeProposal, { model: (typeof MODELS)[number] }>;
/** Règlement d'une dépense ; une contribution devient aussi caduque hors de la ligue qu'elle vise (#738). */
type Decision = DecreeSpendingDecision | { applied: false; reason: 'not_in_league' };

/**
 * Règlement des décrets de dépense (5.5, 5.6, 6.3, 6.5, 7.5 ; #263, #738), juste après l'application des décrets de
 * taux. Chaque décret adopté de grands travaux, de fête ou de contribution à une ligue du monde est réglé une fois,
 * dans l'ordre de la fin de leur vote : sous le verrou du trésor de sa cité, `decreeSpendingDecision` le paie s'il
 * tient dans la part du trésor du moment (après les dépenses déjà réglées par cette clôture), sinon il devient caduc ;
 * une contribution devient aussi caduque si sa cité n'est plus membre de la ligue visée. Payé : une écriture
 * `city.<modèle>` du trésor au puits du modèle, ou au trésor de la ligue, l'état `applied` et l'événement
 * `DecreeApplied` avec le montant payé ; caduc : l'état `lapsed` et l'événement `DecreeLapsed`, qui dit pourquoi. Les
 * deux portent le jour de jeu de la clôture : la base les lie à la clôture qu'elle enregistre, si bien qu'une clôture
 * rejouée ne règle rien deux fois. Une fête relève la demande des PNJ à partir de ce jour.
 * Puis chaque ligue dissoute par cette clôture (étape `leagueDecrees`) verse son trésor (`leagueTreasuryShares`) par
 * une écriture `league.dissolution`, et l'événement `LeagueTreasuryShared` ; la base exige qu'elle le verse en entier.
 * Un décret adopté il y a longtemps est réglé de même, contre le trésor et la configuration de la clôture.
 * Ordre des verrous : l'agora du monde, les puits de l'entretien (que l'étape ne mouvemente pas), ceux des
 * dépenses, les trésors des cités par identifiant, puis ceux des ligues par identifiant, que la clôture seule
 * mouvemente ; un décret aux paramètres illisibles reste adopté, compté.
 */
export const decreeSpending: CloseStep = {
  name: 'decreeSpending',
  async run({ trx, worldId, gameDay, config, at }) {
    const summary = {
      applied: 0,
      spentOboles: 0,
      bounded: 0,
      lapsed: 0,
      unreadable: 0,
      leaguesShared: 0,
    };
    const due = await trx
      .selectFrom('game.decrees')
      .select(['id', 'city_id', 'model', 'params'])
      .where('world_id', '=', worldId)
      .where('status', '=', 'adopted')
      .where('model', 'in', MODELS)
      .orderBy('voting_closes_at')
      .orderBy('id')
      .execute();
    // Ligues dissoutes par la transaction de cette clôture : seules à pouvoir garder un trésor (migration 602).
    const dissolved = await trx
      .selectFrom('game.leagues')
      .select(['id', 'name', 'hegemon_city_id'])
      .where('world_id', '=', worldId)
      .where('dissolved_at', '=', sql<Date>`now()`)
      .orderBy('id')
      .execute();
    if (due.length === 0 && dissolved.length === 0) return summary;
    await sql`select pg_advisory_xact_lock(hashtextextended(${`market:${worldId}`}, 0))`.execute(
      trx,
    );
    await lockUpkeepSinks(trx, worldId);
    const sinks = await trx
      .selectFrom('game.accounts')
      .select(['id', 'system_key'])
      .where('world_id', '=', worldId)
      .where('system_key', 'in', Object.values(SINKS))
      .orderBy('system_key')
      .forUpdate()
      .execute();
    const sinkOf = new Map(sinks.map((sink) => [sink.system_key, sink.id]));
    const parsed = new Map(
      due.map((row) => {
        const result = decreeProposalSchema.safeParse({ model: row.model, params: row.params });
        const decree = result.success ? result.data : null;
        return [row.id, decree && isSpending(decree) ? decree : null];
      }),
    );
    const lastCities =
      dissolved.length === 0
        ? []
        : await trx
            .selectFrom('game.league_members')
            .select(['league_id', 'city_id'])
            .where(
              'league_id',
              'in',
              dissolved.map((league) => league.id),
            )
            .where('exit_reason', '=', 'dissolved')
            .orderBy('id')
            .execute();
    const cityIds = [
      ...due.map((row) => row.city_id),
      ...dissolved.map((league) => league.hegemon_city_id),
      ...lastCities.map((member) => member.city_id),
    ];
    const treasuries = await trx
      .selectFrom('game.accounts')
      .select(['id', 'city_id', 'balance'])
      .where('kind', '=', 'treasury')
      .where('npc_purse', '=', false)
      .where('bank_id', 'is', null)
      .where('league_id', 'is', null)
      .where('city_id', 'in', [...new Set(cityIds)])
      .orderBy('id')
      .forUpdate()
      .execute();
    const treasuryOf = new Map(
      treasuries.map((row) => [row.city_id, { id: row.id, balance: BigInt(row.balance) }]),
    );
    // Trésors des ligues visées par les contributions et des ligues dissoutes, après ceux des cités.
    const leagueIds = [
      ...new Set([
        ...[...parsed.values()].flatMap((decree) =>
          decree?.model === 'league_contribution' ? [decree.params.leagueId] : [],
        ),
        ...dissolved.map((league) => league.id),
      ]),
    ].sort();
    const vaultOf = new Map<string, { accountId: string; balance: bigint }>();
    for (const leagueId of leagueIds) {
      const vault = await lockLeagueTreasury(trx, leagueId);
      if (vault) vaultOf.set(leagueId, vault);
    }
    const membership = await membershipOf(trx, [...new Set(due.map((row) => row.city_id))]);

    for (const row of due) {
      at?.(`decree ${row.id}`);
      // Encore adopté sous le verrou : un décret déjà réglé est sauté, sans faire échouer la clôture.
      const locked = await trx
        .selectFrom('game.decrees')
        .select('id')
        .where('id', '=', row.id)
        .where('status', '=', 'adopted')
        .forUpdate()
        .executeTakeFirst();
      if (!locked) continue;
      const decree = parsed.get(row.id);
      if (!decree) {
        console.error(`Decree ${row.id} has unreadable parameters: left adopted`);
        summary.unreadable += 1;
        continue;
      }
      const treasury = treasuryOf.get(row.city_id);
      const contribution = decree.model === 'league_contribution';
      const vault = contribution ? vaultOf.get(decree.params.leagueId) : undefined;
      const credited = contribution ? vault?.accountId : sinkOf.get(SINKS[decree.model]);
      if (!treasury || (!contribution && !credited))
        throw new Error(`World ${worldId} lacks a spending account`);
      const spending = decreeSpendingDecision({
        treasury: treasury.balance,
        amountOboles: decree.params.amountOboles,
        maxOboles: config.decrees?.models[decree.model]?.maxOboles,
        spendingCapShareBps: config.decrees?.spendingCapShareBps,
      });
      // Modèle fermé d'abord, puis la ligue, puis le trésor de la cité.
      const closed = !spending.applied && spending.reason === 'model_closed';
      const decision: Decision =
        contribution &&
        !closed &&
        (!vault || membership.get(row.city_id) !== decree.params.leagueId)
          ? { applied: false, reason: 'not_in_league' }
          : spending;
      const base = { decreeId: row.id, cityId: row.city_id, decree };
      if (decision.applied && credited) {
        const league = contribution ? { leagueId: decree.params.leagueId } : {};
        const entry = await trx
          .insertInto('game.ledger_entries')
          .values({
            world_id: worldId,
            kind: `city.${decree.model}`,
            meta: JSON.stringify({ decreeId: row.id, cityId: row.city_id, ...league, gameDay }),
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await trx
          .insertInto('game.ledger_lines')
          .values([
            { entry_id: entry.id, account_id: credited, amount: decision.spentOboles },
            { entry_id: entry.id, account_id: treasury.id, amount: -decision.spentOboles },
          ])
          .execute();
        treasury.balance -= BigInt(decision.spentOboles);
        if (vault) vault.balance += BigInt(decision.spentOboles);
        summary.applied += 1;
        summary.spentOboles += decision.spentOboles;
        if (decision.bounded) summary.bounded += 1;
      } else summary.lapsed += 1;
      await trx
        .updateTable('game.decrees')
        .set(
          decision.applied
            ? { status: 'applied', applied_at: sql<Date>`now()`, settled_day: gameDay }
            : { status: 'lapsed', settled_day: gameDay },
        )
        .where('id', '=', row.id)
        .execute();
      const event = decision.applied
        ? decreeAppliedSchema.parse({
            type: 'DecreeApplied',
            payload: { ...base, spentOboles: decision.spentOboles },
          })
        : decreeLapsedSchema.parse({
            type: 'DecreeLapsed',
            payload: {
              ...base,
              reason: decision.reason,
              ...(decision.reason === 'uncovered' ? { capOboles: decision.capOboles } : {}),
            },
          });
      await trx
        .insertInto('game.domain_events')
        .values({ command_id: null, type: event.type, payload: JSON.stringify(event.payload) })
        .execute();
    }

    for (const league of dissolved) {
      at?.(`league ${league.id}`);
      const vault = vaultOf.get(league.id);
      if (!vault || vault.balance === 0n) continue;
      const shares = leagueTreasuryShares({
        totalOboles: vault.balance,
        lastCityIds: lastCities
          .filter((member) => member.league_id === league.id)
          .map((member) => member.city_id),
        hegemonCityId: league.hegemon_city_id,
      });
      const credits = shares.map((share) => {
        const treasury = treasuryOf.get(share.cityId);
        if (!treasury) throw new Error(`City ${share.cityId} has no treasury`);
        return { account_id: treasury.id, amount: share.oboles };
      });
      const entry = await trx
        .insertInto('game.ledger_entries')
        .values({
          world_id: worldId,
          kind: 'league.dissolution',
          meta: JSON.stringify({ leagueId: league.id, gameDay }),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await trx
        .insertInto('game.ledger_lines')
        .values(
          [{ account_id: vault.accountId, amount: -Number(vault.balance) }, ...credits].map(
            (line) => ({ ...line, entry_id: entry.id }),
          ),
        )
        .execute();
      const event = leagueTreasurySharedSchema.parse({
        type: 'LeagueTreasuryShared',
        payload: {
          leagueId: league.id,
          name: league.name,
          totalOboles: Number(vault.balance),
          shares,
        },
      });
      await trx
        .insertInto('game.domain_events')
        .values({ command_id: null, type: event.type, payload: JSON.stringify(event.payload) })
        .execute();
      vault.balance = 0n;
      summary.leaguesShared += 1;
    }
    return summary;
  },
};

const isSpending = (decree: DecreeProposal): decree is Spending =>
  (MODELS as readonly string[]).includes(decree.model);

/** Ligue en activité de chaque cité, telle que les décrets de ligue de cette clôture l'ont laissée. */
async function membershipOf(trx: Db, cityIds: string[]) {
  if (cityIds.length === 0) return new Map<string, string>();
  const rows = await trx
    .selectFrom('game.league_members')
    .select(['city_id', 'league_id'])
    .where('city_id', 'in', cityIds)
    .where('left_at', 'is', null)
    .execute();
  return new Map(rows.map((row) => [row.city_id, row.league_id]));
}
