-- Prêt maritime : ni saisie, ni prélèvement en mer (docs/specs/05-economie.md, 5.4 ; 12-modele-donnees.md ; ticket 731).
-- La base refuse la saisie d'un prêt maritime (0501), qui n'a rien à saisir, et son prélèvement tant qu'il est en mer.
-- Rejouable (`create or replace`) ; compatible avec le code précédent, qui ne fait naître aucun prêt maritime.

-- La migration 20261122000600_loan_seizures, plus le prêt maritime, qui n'a pas de garantie à saisir.
create or replace function game.guard_loan_seizure() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  lent game.loans;
begin
  if tg_op <> 'INSERT' then
    raise exception 'a seizure does not change' using errcode = 'restrict_violation';
  end if;
  select * into lent from game.loans o where o.id = new.loan_id for update;
  -- En cours, il est encore dû (`loans_status_rule`) ; son monde est celui de ses maisons (clés étrangères).
  if lent.lender is distinct from 'bank' or lent.status <> 'active' then
    raise exception 'a seizure settles an outstanding bank loan' using errcode = 'restrict_violation';
  end if;
  if lent.voyage_id is not null then
    raise exception 'a bottomry loan has no collateral to seize' using errcode = 'restrict_violation';
  end if;
  if now() < lent.due_at or new.game_day < lent.due_day then
    raise exception 'a bank loan is seized once due' using errcode = 'restrict_violation';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('close:' || new.world_id::text, 0));
  if exists (select 1 from game.daily_closes c where c.world_id = new.world_id and c.game_day >= new.game_day) then
    raise exception 'a bank loan is seized before its close is recorded' using errcode = 'restrict_violation';
  end if;
  if exists (select 1 from game.accounts a where a.kind = 'house' and a.house_id = lent.borrower_house_id and a.balance <> 0) then
    raise exception 'a bank loan is seized once the collection has emptied the treasury' using errcode = 'restrict_violation';
  end if;
  new.created_at := now();
  new.borrower_house_id := lent.borrower_house_id;
  new.bank_house_id := (select b.house_id from game.banks b where b.id = lent.bank_id);
  return new;
end;
$$;

-- La migration 9921, plus le prêt maritime : la clôture ne le prélève qu'une fois son voyage arrivé.
create or replace function game.guard_loan_repayment() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.created_at is distinct from now() then
    raise exception 'a loan repayment is written now' using errcode = 'restrict_violation';
  end if;
  if new.kind = 'repay' then
    if new.game_day is distinct from game.game_day_at(now()) then
      raise exception 'a loan repayment is made on the game day of now' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  perform 1 from game.loans o where o.id = new.loan_id and o.due_day <= new.game_day and o.due_at <= now();
  if not found then
    raise exception 'a loan is collected once due' using errcode = 'restrict_violation';
  end if;
  if exists (select 1 from game.loans o join game.voyages v on v.id = o.voyage_id
             where o.id = new.loan_id and v.arrived_at is null) then
    raise exception 'a bottomry loan is collected once its voyage has arrived' using errcode = 'restrict_violation';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('close:' || new.world_id::text, 0));
  if exists (select 1 from game.daily_closes c where c.world_id = new.world_id and c.game_day >= new.game_day) then
    raise exception 'a loan is collected before its close is recorded' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

revoke execute on function game.guard_loan_seizure(), game.guard_loan_repayment()
  from public, anon, authenticated, oikos_service;
