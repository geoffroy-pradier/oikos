import { electionVotingOpenedSchema, loanDueSoonSchema, type DomainEvent } from '@oikos/contracts';
import type { Db } from '@oikos/db';
import { sql } from 'kysely';
import type { CloseStep } from '../close';

/**
 * Inscrit un événement source d'une notification (#759), une seule fois : rejoué, l'index unique de la migration
 * 20261201002710 l'écarte sans erreur. Rend vrai s'il est inscrit.
 */
async function recordOnce(trx: Db, event: DomainEvent): Promise<boolean> {
  const inserted = await trx
    .insertInto('game.domain_events')
    .values({ command_id: null, type: event.type, payload: JSON.stringify(event.payload) })
    .onConflict((conflict) => conflict.doNothing())
    .returning('id')
    .executeTakeFirst();
  return inserted !== undefined;
}

/** Aucun événement de ce type ne nomme encore cet identifiant (index unique de la migration 20261201002710). */
const notAnnounced = (type: string, key: string, id: ReturnType<typeof sql.ref>) =>
  sql<boolean>`not exists (select 1 from game.domain_events e where e.type = ${type}
    and e.payload ->> ${key} = ${id}::text)`;

/**
 * Ouverture du vote des élections (#759) : chaque élection de l'archonte d'une cité du monde, ou de l'hégémon d'une de
 * ses ligues, dont le vote est ouvert à l'instant de la clôture et pas encore clos, est annoncée une fois
 * (`ElectionVotingOpened`), à la première clôture qui l'atteint. Sans monnaie, stock ni verrou : elle n'écrit que ses
 * événements. Placée après l'ouverture des élections, elle annonce un vote qui s'ouvre à la clôture même.
 */
export const votingOpenings: CloseStep = {
  name: 'votingOpenings',
  async run({ trx, worldId, closeAt, at }) {
    const summary = { archon: 0, hegemon: 0 };
    const archon = await trx
      .selectFrom('game.elections')
      .select(['id', 'city_id', 'voting_closes_at'])
      .where('world_id', '=', worldId)
      .where('tallied_at', 'is', null)
      .where('voting_opens_at', '<=', closeAt)
      .where('voting_closes_at', '>', closeAt)
      .where(notAnnounced('ElectionVotingOpened', 'electionId', sql.ref('game.elections.id')))
      .orderBy('id')
      .execute();
    for (const election of archon) {
      at?.(`election ${election.id}`);
      const event = electionVotingOpenedSchema.parse({
        type: 'ElectionVotingOpened',
        payload: {
          office: 'archon',
          electionId: election.id,
          cityId: election.city_id,
          votingClosesAt: election.voting_closes_at.toISOString(),
        },
      });
      if (await recordOnce(trx, event)) summary.archon += 1;
    }
    const hegemon = await trx
      .selectFrom('game.hegemon_elections')
      .select(['id', 'league_id', 'voting_closes_at'])
      .where('world_id', '=', worldId)
      .where('tallied_at', 'is', null)
      .where('voting_opens_at', '<=', closeAt)
      .where('voting_closes_at', '>', closeAt)
      .where(
        notAnnounced('ElectionVotingOpened', 'electionId', sql.ref('game.hegemon_elections.id')),
      )
      .orderBy('id')
      .execute();
    for (const election of hegemon) {
      at?.(`hegemon election ${election.id}`);
      const event = electionVotingOpenedSchema.parse({
        type: 'ElectionVotingOpened',
        payload: {
          office: 'hegemon',
          electionId: election.id,
          leagueId: election.league_id,
          votingClosesAt: election.voting_closes_at.toISOString(),
        },
      });
      if (await recordOnce(trx, event)) summary.hegemon += 1;
    }
    return summary;
  },
};

/**
 * Échéance prochaine des prêts (#759) : chaque prêt du monde encore en cours (`active`), du temple ou d'une banque, qui
 * échoit dans `notifications.loanDueDays` jours de jeu au plus après celui que la clôture ouvre, est annoncé une fois
 * (`LoanDueSoon`). Un prêt plus court que ce délai l'est dès la première clôture qui suit l'emprunt ; un prêt échu ce
 * jour, soldé ou en défaut ne l'est pas. Sans monnaie, stock ni verrou : elle n'écrit que ses événements.
 */
export const loanDueNotices: CloseStep = {
  name: 'loanDueNotices',
  async run({ trx, worldId, gameDay, config, at }) {
    const summary = { announced: 0 };
    const loans = await trx
      .selectFrom('game.loans')
      .select(['id', 'borrower_house_id', 'outstanding', 'due_day', 'due_at'])
      .where('world_id', '=', worldId)
      .where('status', '=', 'active')
      .where('due_day', '>', gameDay)
      .where('due_day', '<=', gameDay + config.notifications.loanDueDays)
      .where(notAnnounced('LoanDueSoon', 'loanId', sql.ref('game.loans.id')))
      .orderBy('id')
      .execute();
    for (const loan of loans) {
      at?.(`loan ${loan.id}`);
      const event = loanDueSoonSchema.parse({
        type: 'LoanDueSoon',
        payload: {
          loanId: loan.id,
          houseId: loan.borrower_house_id,
          outstanding: Number(loan.outstanding),
          dueDay: loan.due_day,
          dueAt: loan.due_at.toISOString(),
          gameDay,
        },
      });
      if (await recordOnce(trx, event)) summary.announced += 1;
    }
    return summary;
  },
};
