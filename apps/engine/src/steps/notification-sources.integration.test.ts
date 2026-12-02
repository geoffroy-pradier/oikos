import { randomUUID } from 'node:crypto';
import type { GameConfig } from '@oikos/config';
import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import type { CloseStep } from '../close';
import { at, db, elections, newLeague, owner, TODAY } from './hegemon.integration-fixtures';
import { loanDueNotices, votingOpenings } from './notification-sources';

// Événements sources des notifications (#759), contre Supabase local : chaque test a son monde, et joue l'étape seule
// à la clôture d'un jour donné.
afterAll(() => Promise.all([db.destroy(), owner.destroy()]));

const run = (step: CloseStep, worldId: string, gameDay: number, config: GameConfig = elections) =>
  db
    .transaction()
    .execute((trx) => step.run({ trx, worldId, gameDay, closeAt: at(gameDay), config }));

/** Événements d'un type qui nomment ces identifiants, dans l'ordre d'émission : `identifiant:champ`. */
async function announced(type: string, key: string, ids: string[], field: string) {
  const { rows } = await sql<{ id: string; value: string }>`select payload ->> ${key} as id,
      payload ->> ${field} as value from game.domain_events
    where type = ${type} and payload ->> ${key} = any(${ids}::text[]) order by seq`.execute(db);
  return rows.map((row) => `${ids.indexOf(row.id)}:${row.value}`);
}

/** Un monde de quatre cités, chacune avec une élection de l'archonte aux jours de vote donnés (relatifs à TODAY). */
async function archonWorld(votes: { opens: number; closes: number; tallied?: boolean }[]) {
  const worldId = randomUUID();
  const ids = votes.map(() => randomUUID());
  await owner.transaction().execute(async (trx) => {
    await sql`alter table game.elections disable trigger elections_guard`.execute(trx);
    await sql`insert into game.worlds (id, slug, name) values (${worldId}, ${`n-${worldId.slice(0, 12)}`}, 'Test')`.execute(
      trx,
    );
    for (const [index, vote] of votes.entries()) {
      const cityId = randomUUID();
      await sql`insert into game.cities (id, world_id, slug, name) values (${cityId}, ${worldId}, ${`c${index}`}, 'C')`.execute(
        trx,
      );
      await sql`insert into game.elections (id, world_id, city_id, office, candidacy_opens_at, voting_opens_at,
          voting_closes_at, term_ends_at, tallied_at)
        values (${ids[index]}, ${worldId}, ${cityId}, 'archon', ${at(TODAY + vote.opens - 2)}, ${at(TODAY + vote.opens)},
          ${at(TODAY + vote.closes)}, ${at(TODAY + vote.closes + 28)}, ${vote.tallied ? sql`now()` : null})`.execute(
        trx,
      );
    }
    await sql`alter table game.elections enable trigger elections_guard`.execute(trx);
  });
  return { worldId, ids };
}

describe('annonce des votes ouverts (#759)', () => {
  it('un vote ouvert et pas clos est annoncé une fois, à la première clôture qui l’atteint', async () => {
    const { worldId, ids } = await archonWorld([
      { opens: -1, closes: 1 },
      { opens: 1, closes: 3 },
      { opens: -2, closes: 0 },
      { opens: -2, closes: 1, tallied: true },
    ]);
    expect(await run(votingOpenings, worldId, TODAY)).toEqual({ archon: 1, hegemon: 0 });
    // Rejouée, la même clôture n'annonce rien de plus.
    expect(await run(votingOpenings, worldId, TODAY)).toEqual({ archon: 0, hegemon: 0 });
    // Le lendemain, le vote qui s'ouvre est annoncé ; celui déjà annoncé ne l'est pas de nouveau.
    expect(await run(votingOpenings, worldId, TODAY + 1)).toEqual({ archon: 1, hegemon: 0 });
    expect(await announced('ElectionVotingOpened', 'electionId', ids, 'office')).toEqual([
      '0:archon',
      '1:archon',
    ]);
    const { rows } = await sql<{
      payload: Record<string, string>;
    }>`select payload from game.domain_events
      where type = 'ElectionVotingOpened' and payload ->> 'electionId' = ${ids[0]}`.execute(db);
    expect(Object.keys(rows[0]?.payload ?? {}).sort()).toEqual([
      'cityId',
      'electionId',
      'office',
      'votingClosesAt',
    ]);
    expect(rows[0]?.payload['votingClosesAt']).toBe(at(TODAY + 1).toISOString());
  });

  it('l’élection de l’hégémon est annoncée avec sa ligue, une fois', async () => {
    const league = await newLeague(2);
    // Le vote s'ouvre à la clôture de TODAY - 3 et se clôt à celle de TODAY.
    expect(await run(votingOpenings, league.worldId, TODAY - 4)).toEqual({ archon: 0, hegemon: 0 });
    expect(await run(votingOpenings, league.worldId, TODAY - 3)).toEqual({ archon: 0, hegemon: 1 });
    expect(await run(votingOpenings, league.worldId, TODAY - 1)).toEqual({ archon: 0, hegemon: 0 });
    expect(
      await announced('ElectionVotingOpened', 'electionId', [league.electionId], 'leagueId'),
    ).toEqual([`0:${league.leagueId}`]);
  });

  it('deux clôtures concurrentes n’annoncent le vote qu’une fois', async () => {
    const { worldId, ids } = await archonWorld([{ opens: 0, closes: 2 }]);
    const results = await Promise.allSettled([
      run(votingOpenings, worldId, TODAY),
      run(votingOpenings, worldId, TODAY),
    ]);
    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
    expect(await announced('ElectionVotingOpened', 'electionId', ids, 'office')).toEqual([
      '0:archon',
    ]);
  });
});

/**
 * Un monde à une maison par prêt du temple, emprunté aujourd'hui sans intérêt pour `term` jours (500 oboles dues), comme
 * l'écrit `loan.borrowFromTemple` ; `repaid` le solde ensuite, gardes levées.
 */
async function loanWorld(loans: { term: number; repaid?: boolean }[]) {
  const worldId = randomUUID();
  const houses = loans.map(() => randomUUID());
  const ids: string[] = [];
  await owner.transaction().execute(async (trx) => {
    await sql`insert into game.worlds (id, slug, name) values (${worldId}, ${`p-${worldId.slice(0, 12)}`}, 'Test')`.execute(
      trx,
    );
    for (const [index, { term }] of loans.entries()) {
      const [houseId, userId] = [houses[index], randomUUID()];
      await sql`insert into auth.users (id, email) values (${userId}, ${`${userId}@example.test`})`.execute(
        trx,
      );
      await sql`insert into game.houses (id, world_id, user_id, name, blazon) values (${houseId}, ${worldId}, ${userId},
        ${`Maison ${String.fromCharCode(97 + index)}`}, '{}')`.execute(trx);
      await sql`insert into game.accounts (world_id, kind, house_id) values (${worldId}, 'house', ${houseId})`.execute(
        trx,
      );
      const { rows } = await sql<{
        id: string;
      }>`with entry as (insert into game.ledger_entries (world_id, kind, meta)
          values (${worldId}, 'loan.temple_disburse', ${JSON.stringify({ houseId })}) returning id),
        lines as (insert into game.ledger_lines (entry_id, account_id, amount)
          select entry.id, a.id, case when a.kind = 'house' then 500 else -500 end
          from entry, game.accounts a where a.world_id = ${worldId}
            and ((a.kind = 'house' and a.house_id = ${houseId}) or a.system_key = 'faucet_temple_loans'))
        select id from entry`.execute(trx);
      const loan = await sql<{
        id: string;
      }>`insert into game.loans (world_id, lender, borrower_house_id, principal,
          rate_bps, term_days, interest, borrowed_day, due_day, due_at, disbursement_entry_id)
        values (${worldId}, 'temple', ${houseId}, 500, 0, ${term}, 0, ${TODAY}, ${TODAY + term},
          ${at(TODAY + term)}, ${rows[0]?.id}) returning id`.execute(trx);
      ids.push(loan.rows[0]?.id ?? '');
    }
  });
  const repaid = ids.filter((_, index) => loans[index]?.repaid);
  if (repaid.length > 0)
    await owner.transaction().execute(async (trx) => {
      await sql`alter table game.loans disable trigger loans_guard`.execute(trx);
      await sql`update game.loans set principal_repaid = principal, outstanding = 0, status = 'repaid'
        where id = any(${repaid}::uuid[])`.execute(trx);
      await sql`alter table game.loans enable trigger loans_guard`.execute(trx);
    });
  return { worldId, ids };
}

describe('annonce de l’échéance des prêts (#759)', () => {
  const within = (loanDueDays: number): GameConfig => ({
    ...elections,
    notifications: { ...elections.notifications, loanDueDays },
  });

  it('un prêt en cours qui échoit dans le délai de la configuration est annoncé une fois', async () => {
    const { worldId, ids } = await loanWorld([
      { term: 1 },
      { term: 3 },
      { term: 4 },
      { term: 2, repaid: true },
      { term: 30 },
    ]);
    // Délai d'un jour : seul le prêt d'un jour.
    expect(await run(loanDueNotices, worldId, TODAY, within(1))).toEqual({ announced: 1 });
    // Délai de trois jours : le prêt de trois jours s'ajoute, celui d'un jour n'est pas annoncé de nouveau.
    expect(await run(loanDueNotices, worldId, TODAY, within(3))).toEqual({ announced: 1 });
    expect(await run(loanDueNotices, worldId, TODAY, within(3))).toEqual({ announced: 0 });
    // Le lendemain, le prêt de quatre jours entre dans le délai ; celui qui échoit ce jour n'est plus annoncé.
    expect(await run(loanDueNotices, worldId, TODAY + 1, within(3))).toEqual({ announced: 1 });
    expect(await announced('LoanDueSoon', 'loanId', ids, 'dueDay')).toEqual([
      `0:${TODAY + 1}`,
      `1:${TODAY + 3}`,
      `2:${TODAY + 4}`,
    ]);
    const { rows } = await sql<{
      payload: Record<string, unknown>;
    }>`select payload from game.domain_events
      where type = 'LoanDueSoon' and payload ->> 'loanId' = ${ids[2]}`.execute(db);
    expect(rows[0]?.payload).toMatchObject({ outstanding: 500, gameDay: TODAY + 1 });
  });

  it('un prêt échu ce jour ou déjà passé n’est jamais annoncé', async () => {
    const { worldId, ids } = await loanWorld([{ term: 1 }]);
    expect(await run(loanDueNotices, worldId, TODAY + 1, within(3))).toEqual({ announced: 0 });
    expect(await run(loanDueNotices, worldId, TODAY + 2, within(3))).toEqual({ announced: 0 });
    expect(await announced('LoanDueSoon', 'loanId', ids, 'dueDay')).toEqual([]);
  });
});
