-- Événements sources des notifications (docs/specs/10-ux-ui.md, Exigences ; ticket 759) que la clôture émet : le vote
-- d'une élection ouvert (`ElectionVotingOpened`, archonte ou hégémon) et l'échéance prochaine d'un prêt (`LoanDueSoon`).
-- Chacun une fois par élection ou par prêt, même si la clôture est rejouée ou si l'étape le retente le lendemain.
-- Rejouable (`if not exists`) ; le code précédent n'émet ni ne lit ces événements.
create unique index if not exists domain_events_election_voting_opened_once on game.domain_events ((payload ->> 'electionId'))
  where type = 'ElectionVotingOpened';
create unique index if not exists domain_events_loan_due_soon_once on game.domain_events ((payload ->> 'loanId'))
  where type = 'LoanDueSoon';
