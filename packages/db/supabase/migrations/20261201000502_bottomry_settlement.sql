-- Prêt maritime : perte et défaut (docs/specs/05-economie.md, 5.4 ; 12-modele-donnees.md ; ticket 731).
-- Si la cargaison d'un prêt maritime (migration 0501) est perdue en mer (#730), le prêt s'éteint sans paiement : une
-- annulation, en ajout seule, une par prêt, le solde en remettant tout son reste dû (`written_off`) ; la banque perd ce
-- qui restait. Sinon, ce qui manque après l'arrivée suit l'échéance et le défaut d'un prêt du temple (#725), sans saisie ;
-- tant que son voyage est en mer, il ne passe pas en défaut. La migration 0503 refuse sa saisie et son prélèvement en mer.
-- Rejouable (`if not exists`, contraintes conditionnelles, `create or replace`, déclencheurs, règles et droits recréés) ;
-- compatible avec le code précédent, qui ne fait naître aucun prêt maritime.

-- Reste dû remis : par la saisie d'un prêt de banque, ou par l'annulation d'un prêt maritime. La contrainte garde son
-- nom, que la migration 20261122000600_loan_seizures teste : rejouée, elle ne la recrée pas sous sa forme d'avant.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'loans_written_off_rule'
                   and pg_get_constraintdef(oid) like '%voyage_id%') then
    alter table game.loans drop constraint if exists loans_written_off_rule;
    alter table game.loans add constraint loans_written_off_rule check (
      written_off >= 0 and (written_off = 0 or (lender = 'bank' and status = 'repaid'
                                                and (defaulted_day is not null or voyage_id is not null))));
  end if;
end $$;

-- Annulation : le prêt maritime et son voyage, posé par la base, enregistrée dans la transaction de l'arrivée.
create table if not exists game.loan_cancellations (
  id uuid primary key default game.uuid_v7(),
  world_id uuid not null references game.worlds (id),
  loan_id uuid not null references game.loans (id),
  voyage_id uuid not null,
  created_at timestamptz not null default now(),
  constraint loan_cancellations_once unique (loan_id),
  constraint loan_cancellations_voyage_same_world foreign key (voyage_id, world_id) references game.voyages (id, world_id)
);

-- Une annulation naît maintenant, d'un prêt maritime en cours, dont le voyage est arrivé et a perdu sa cargaison en mer ;
-- la base y pose le voyage. Elle ne change ni ne se supprime ensuite.
create or replace function game.guard_loan_cancellation() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  lent game.loans;
begin
  if tg_op <> 'INSERT' then
    raise exception 'a loan cancellation does not change' using errcode = 'restrict_violation';
  end if;
  select * into lent from game.loans o where o.id = new.loan_id and o.world_id = new.world_id for update;
  if lent.voyage_id is null or lent.status <> 'active' then
    raise exception 'a cancellation settles an outstanding bottomry loan' using errcode = 'restrict_violation';
  end if;
  if not exists (select 1 from game.voyages v where v.id = lent.voyage_id and v.arrived_at is not null)
     or not exists (select 1 from game.stock_ledger s where s.voyage_id = lent.voyage_id and s.to_system = 'lost_at_sea') then
    raise exception 'a bottomry loan is cancelled once its cargo is lost at sea' using errcode = 'restrict_violation';
  end if;
  new.created_at := now();
  new.voyage_id := lent.voyage_id;
  return new;
end;
$$;

-- L'annulation, au nom du propriétaire : le prêt se solde, tout son reste dû remis, sans jour de défaut.
create or replace function game.apply_loan_cancellation() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_relid <> 'game.loan_cancellations'::regclass then
    raise exception '% only runs on game.loan_cancellations', tg_name using errcode = 'insufficient_privilege';
  end if;
  update game.loans o set status = 'repaid', written_off = o.outstanding, outstanding = 0
    where o.id = new.loan_id and o.status = 'active';
  return null;
end;
$$;

-- La migration 20261122000600_loan_seizures, plus le prêt maritime : son voyage fait partie de ses conditions ; il se
-- solde par son annulation, et passe en défaut comme un prêt du temple, sans saisie, une fois son voyage arrivé avec sa
-- cargaison.
create or replace function game.guard_loan() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.created_at is distinct from now() or new.status is distinct from 'active'
       or new.principal_repaid <> 0 or new.interest_repaid <> 0 or new.defaulted_day is not null or new.written_off <> 0 then
      raise exception 'a loan is disbursed now, with nothing repaid' using errcode = 'restrict_violation';
    end if;
    if not exists (select 1 from game.houses h where h.id = new.borrower_house_id and h.kind = 'player') then
      raise exception 'a loan goes to a player house' using errcode = 'check_violation', constraint = 'loans_borrower_player';
    end if;
    if new.borrowed_day is distinct from game.game_day_at(now()) then
      raise exception 'a loan is borrowed on the game day of now' using errcode = 'restrict_violation';
    end if;
    if extract(epoch from new.due_at) % 900 <> 0 or game.game_day_at(new.due_at) is distinct from new.due_day
       or game.game_day_at(new.due_at - interval '15 minutes') >= new.due_day then
      raise exception 'a loan falls due at the close of its due day' using errcode = 'restrict_violation';
    end if;
    new.outstanding := new.principal + new.interest;
    return new;
  end if;
  if (new.id, new.world_id, new.lender, new.borrower_house_id, new.principal, new.rate_bps, new.term_days, new.interest,
      new.borrowed_day, new.due_day, new.due_at, new.disbursement_entry_id, new.created_at, new.bank_id, new.offer_id,
      new.voyage_id)
     is distinct from (old.id, old.world_id, old.lender, old.borrower_house_id, old.principal, old.rate_bps, old.term_days,
      old.interest, old.borrowed_day, old.due_day, old.due_at, old.disbursement_entry_id, old.created_at, old.bank_id,
      old.offer_id, old.voyage_id) then
    raise exception 'a loan keeps its terms' using errcode = 'restrict_violation';
  end if;
  if game.written_by_owner_trigger(tg_relid) then
    if (new.defaulted_day, new.written_off) is not distinct from (old.defaulted_day, old.written_off) then
      return new;
    end if;
    -- Remboursements inchangés et prêt soldé : le reste dû entier est remis (`loans_outstanding_rule`), par sa saisie
    -- le jour de son défaut, ou par l'annulation d'un prêt maritime, sans jour de défaut.
    if old.status <> 'active' or new.status <> 'repaid'
       or (new.principal_repaid, new.interest_repaid) is distinct from (old.principal_repaid, old.interest_repaid)
       or not (exists (select 1 from game.loan_seizures z
                       where z.loan_id = new.id and z.game_day = new.defaulted_day and z.created_at = now())
               or (new.defaulted_day is null and exists (select 1 from game.loan_cancellations c
                                                         where c.loan_id = new.id and c.created_at = now()))) then
      raise exception 'a loan defaults with its seizure, or keeps the day of its default' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  if old.status <> 'active' or new.status <> 'defaulted' or new.defaulted_day is null
     or (new.principal_repaid, new.interest_repaid, new.outstanding, new.written_off)
        is distinct from (old.principal_repaid, old.interest_repaid, old.outstanding, old.written_off) then
    raise exception 'a loan changes only through its repayments' using errcode = 'restrict_violation';
  end if;
  if old.lender <> 'temple' and old.voyage_id is null then
    raise exception 'a bank loan defaults only with its seizure' using errcode = 'restrict_violation';
  end if;
  if old.voyage_id is not null
     and not exists (select 1 from game.voyages v where v.id = old.voyage_id and v.arrived_at is not null) then
    raise exception 'a bottomry loan defaults once its voyage has arrived' using errcode = 'restrict_violation';
  end if;
  -- Sa cargaison perdue en mer, il ne se règle que par son annulation, même si l'arrivée ne l'a pas encore faite.
  if exists (select 1 from game.stock_ledger s where s.voyage_id = old.voyage_id and s.to_system = 'lost_at_sea') then
    raise exception 'a bottomry loan whose cargo was lost at sea does not default' using errcode = 'restrict_violation';
  end if;
  if now() < old.due_at or new.defaulted_day < old.due_day then
    raise exception 'a loan defaults once due' using errcode = 'restrict_violation';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('close:' || new.world_id::text, 0));
  if exists (select 1 from game.daily_closes c where c.world_id = new.world_id and c.game_day >= new.defaulted_day) then
    raise exception 'a loan defaults before its close is recorded' using errcode = 'restrict_violation';
  end if;
  if exists (select 1 from game.accounts a where a.kind = 'house' and a.house_id = new.borrower_house_id and a.balance <> 0) then
    raise exception 'a loan defaults once the collection has emptied the treasury' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

revoke execute on function game.guard_loan_cancellation(), game.apply_loan_cancellation(), game.guard_loan()
  from public, anon, authenticated, oikos_service;
drop trigger if exists loan_cancellations_guard on game.loan_cancellations;
create trigger loan_cancellations_guard before insert or update on game.loan_cancellations
  for each row execute function game.guard_loan_cancellation();
drop trigger if exists loan_cancellations_apply on game.loan_cancellations;
create trigger loan_cancellations_apply after insert on game.loan_cancellations
  for each row execute function game.apply_loan_cancellation();
drop trigger if exists loan_cancellations_no_delete on game.loan_cancellations;
create trigger loan_cancellations_no_delete before delete on game.loan_cancellations
  for each row execute function game.forbid_change();
drop trigger if exists loan_cancellations_no_truncate on game.loan_cancellations;
create trigger loan_cancellations_no_truncate before truncate on game.loan_cancellations
  for each statement execute function game.forbid_change();

-- Le service annule sans choisir ni identifiant, ni date, ni voyage ; aucun joueur ne lit ni n'écrit les annulations
-- (l'emprunteur lit le reste dû remis dans `my_loans`).
alter table game.loan_cancellations enable row level security;
revoke all on game.loan_cancellations from public, anon, authenticated, oikos_service;
grant select on game.loan_cancellations to oikos_service;
grant insert (world_id, loan_id) on game.loan_cancellations to oikos_service;
drop policy if exists service_all on game.loan_cancellations;
create policy service_all on game.loan_cancellations for all to oikos_service using (true) with check (true);
