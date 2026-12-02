import { describe, expect, it } from 'vitest';
import { domainEventSchema } from './events';

const id = (n: number) => `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`;

describe('événements sources des notifications (#759)', () => {
  it('ElectionVotingOpened : l’archonte d’une cité ou l’hégémon d’une ligue, rien de plus', () => {
    const archon = {
      type: 'ElectionVotingOpened' as const,
      payload: {
        office: 'archon' as const,
        electionId: id(1),
        cityId: id(2),
        votingClosesAt: '2026-12-05T18:00:00.000Z',
      },
    };
    const hegemon = {
      type: 'ElectionVotingOpened' as const,
      payload: {
        office: 'hegemon' as const,
        electionId: id(3),
        leagueId: id(4),
        votingClosesAt: '2026-12-05T18:00:00.000Z',
      },
    };
    expect(domainEventSchema.parse(archon)).toEqual(archon);
    expect(domainEventSchema.parse(hegemon)).toEqual(hegemon);
    for (const payload of [
      { ...archon.payload, office: 'hegemon' },
      { ...hegemon.payload, office: 'archon' },
      { ...archon.payload, office: 'strategos' },
      { ...archon.payload, leagueId: id(4) },
      { ...archon.payload, votingClosesAt: 'demain' },
      { ...archon.payload, cityId: 'kalliste' },
    ])
      expect(domainEventSchema.safeParse({ ...archon, payload }).success).toBe(false);
  });

  it('LoanDueSoon : un reste dû positif, une échéance après la clôture qui l’annonce', () => {
    const due = {
      type: 'LoanDueSoon' as const,
      payload: {
        loanId: id(5),
        houseId: id(6),
        outstanding: 105,
        dueDay: 12,
        dueAt: '2026-12-12T18:00:00.000Z',
        gameDay: 9,
      },
    };
    expect(domainEventSchema.parse(due)).toEqual(due);
    for (const patch of [
      { outstanding: 0 },
      { outstanding: 1.5 },
      { dueDay: 9 },
      { gameDay: -1 },
      { dueAt: '12/12/2026' },
      { lender: 'temple' },
    ])
      expect(
        domainEventSchema.safeParse({ ...due, payload: { ...due.payload, ...patch } }).success,
      ).toBe(false);
  });
});
