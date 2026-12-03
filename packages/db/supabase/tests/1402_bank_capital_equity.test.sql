begin;
select plan(25);

-- Un retrait de capital ne passe jamais les fonds propres d'une banque sous zéro (migration 6600 ; ticket 1402) : coffre
-- et principal encore dû des prêts en cours, moins les dépôts dus. Jeu d'essai : Alice (a) tient la banque, 1 000
-- oboles de capital ; Bob (b) dépose, Chloé (c) emprunte, Damon (d) tient une banque sans dépôt. Trésoreries : 50 000.
insert into game.worlds (id, slug, name) values ('01900000-0000-7000-8000-0000000014f2', 'fonds-1402', 'Fonds propres');
insert into game.cities (id, world_id, slug, name) values
  ('01900000-0000-7000-8000-0000000014c2', '01900000-0000-7000-8000-0000000014f2', 'f1402', 'Phlionte');
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000014b' || n)::uuid, 'equity-1402-' || n || '@example.test'
from unnest(array['a', 'b', 'c', 'd']) n;
insert into game.houses (id, world_id, user_id, name, blazon, kind)
select ('00000000-0000-7000-8000-0000000014' || n || '2')::uuid, '01900000-0000-7000-8000-0000000014f2',
       ('00000000-0000-4000-8000-0000000014b' || n)::uuid, name, '{}', 'player'
from (values ('a', 'Alcméonides'), ('b', 'Philaïdes'), ('c', 'Kerykes'), ('d', 'Eumolpides')) h (n, name);
insert into game.citizenships (house_id, city_id)
select id, '01900000-0000-7000-8000-0000000014c2' from game.houses where world_id = '01900000-0000-7000-8000-0000000014f2';
insert into game.accounts (world_id, kind, house_id)
select world_id, 'house', id from game.houses where world_id = '01900000-0000-7000-8000-0000000014f2';
do $$
declare entry uuid;
begin
  insert into game.ledger_entries (world_id, kind) values ('01900000-0000-7000-8000-0000000014f2', 'house.starting_grant')
  returning id into entry;
  insert into game.ledger_lines (entry_id, account_id, amount)
  select entry, id, case when kind = 'house' then 50000 else -200000 end from game.accounts
  where world_id = '01900000-0000-7000-8000-0000000014f2' and (kind = 'house' or system_key = 'faucet_starting_grant');
end $$;
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-00000000c142',
  '{"clock": {"tickMinutes": 10, "dailyCloseHour": 4, "timezone": "Europe/Paris", "seasonDays": 7}}');
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-00000000c142', now());
insert into game.banks (world_id, city_id, house_id, name, deposit_rate_bps, loan_rate_bps, charter_fee)
select '01900000-0000-7000-8000-0000000014f2', '01900000-0000-7000-8000-0000000014c2',
       ('00000000-0000-7000-8000-0000000014' || n || '2')::uuid, name, 100, 800, 0
from (values ('a', 'Trapeza Alkmaion'), ('d', 'Trapeza Eumolpou')) b (n, name);

-- Les logements naissent à leur maison, garde levée (les achats ont leurs propres tests).
alter table game.properties disable trigger properties_guard;
create function pg_temp.house(n text) returns uuid language sql as $$
  select ('00000000-0000-7000-8000-0000000014' || n || '2')::uuid
$$;
create function pg_temp.bank(n text = 'a') returns uuid language sql as $$
  select id from game.banks where house_id = pg_temp.house(n)
$$;
-- Compte par nom : `vault` (coffre d'Alice), `vault:d` (coffre de Damon) ou la trésorerie d'une maison.
create function pg_temp.acc(name text) returns uuid language sql as $$
  select case when name like 'vault%' then (select id from game.accounts where bank_id = pg_temp.bank(coalesce(nullif(split_part(name, ':', 2), ''), 'a')))
    else (select id from game.accounts where kind = 'house' and house_id = pg_temp.house(name)) end
$$;
create function pg_temp.vault() returns bigint language sql as $$ select balance from game.accounts where id = pg_temp.acc('vault') $$;
create function pg_temp.today() returns int language sql as $$ select game.game_day_at(now()) $$;
-- Instant de la clôture qui ouvre le jour de jeu `d` : le premier quart d'heure de ce jour.
create function pg_temp.close_at(d int) returns timestamptz language sql as $$
  select min(t) from generate_series((date '1970-01-01' + d - 1)::timestamp at time zone 'UTC',
    (date '1970-01-01' + d + 2)::timestamp at time zone 'UTC', interval '15 minutes') t
  where game.game_day_at(t) >= d
$$;
-- Écriture `kind` de la banque de `bank_of`, au nom du service (du propriétaire si `owner`) : `amount` oboles de `src` à
-- `dst`, le crédit d'abord ; son mouvement de dépôt pour Bob si `movement` ; contrôles différés joués aussitôt si
-- `checked` (un décaissement attend son prêt, un remboursement sa ligne).
create function pg_temp.post(kind text, src text, dst text, amount bigint, movement text = null, loan uuid = null,
  owner boolean = false, bank_of text = 'a', checked boolean = true) returns uuid language plpgsql as $$
declare entry uuid; bank uuid := pg_temp.bank(bank_of); debited uuid := pg_temp.acc(src); credited uuid := pg_temp.acc(dst);
  depositor uuid := pg_temp.house('b');
begin
  if not owner then perform set_config('role', 'oikos_service', true); end if;
  insert into game.ledger_entries (world_id, kind, meta) values ('01900000-0000-7000-8000-0000000014f2', kind,
    jsonb_strip_nulls(jsonb_build_object('bankId', bank, 'loanId', loan))) returning id into entry;
  insert into game.ledger_lines (entry_id, account_id, amount) values (entry, credited, amount), (entry, debited, -amount);
  if movement is not null then
    insert into game.bank_deposits (world_id, bank_id, house_id)
    values ('01900000-0000-7000-8000-0000000014f2', bank, depositor) on conflict do nothing;
    insert into game.bank_deposit_movements (world_id, deposit_id, bank_id, house_id, kind, amount, ledger_entry_id)
    select '01900000-0000-7000-8000-0000000014f2', id, bank_id, house_id, movement, amount, entry
    from game.bank_deposits where bank_id = bank and house_id = depositor;
  end if;
  if checked then
    set constraints all immediate;
    set constraints all deferred;
  end if;
  perform set_config('role', 'none', true);
  return entry;
end $$;
-- Retrait de capital du coffre d'Alice au nom du service : `ok`, ou la contrainte qui le refuse.
create function pg_temp.capital_out(amount bigint, owner boolean = false) returns text language plpgsql as $$
declare refused text;
begin
  perform pg_temp.post('bank.capital_out', 'vault', 'a', amount, owner => owner);
  return 'ok';
exception when check_violation then
  get stacked diagnostics refused = constraint_name;
  perform set_config('role', 'none', true);
  return refused;
end $$;
-- Prêt de la banque d'Alice à Chloé, comme l'écrit la commande : `principal`, 12 % l'an, 30 jours, gagé sur un logement.
create function pg_temp.lend(principal bigint) returns uuid language plpgsql as $$
declare offer uuid; entry uuid; loan uuid; bank uuid := pg_temp.bank(); borrower uuid := pg_temp.house('c');
  today int := pg_temp.today(); due timestamptz := pg_temp.close_at(pg_temp.today() + 30);
begin
  insert into game.properties (world_id, city_id, size_id, lot, owner_house_id, acquired_at)
  values ('01900000-0000-7000-8000-0000000014f2', '01900000-0000-7000-8000-0000000014c2', 'townhouse',
    (select count(*) + 1 from game.properties where world_id = '01900000-0000-7000-8000-0000000014f2'), borrower, now());
  insert into game.bank_loan_offers (world_id, bank_id, borrower_house_id, principal, rate_bps, term_days, collateral_kind,
    collateral_property_id)
  select '01900000-0000-7000-8000-0000000014f2', bank, borrower, principal, 1200, 30, 'property', p.id
  from game.properties p where p.world_id = '01900000-0000-7000-8000-0000000014f2' order by p.lot desc limit 1
  returning id into offer;
  entry := pg_temp.post('bank.loan_disburse', 'vault', 'c', principal, checked => false);
  perform set_config('role', 'oikos_service', true);
  insert into game.loans (world_id, lender, borrower_house_id, principal, rate_bps, term_days, interest, borrowed_day,
    due_day, due_at, disbursement_entry_id, bank_id, offer_id)
  values ('01900000-0000-7000-8000-0000000014f2', 'bank', borrower, principal, 1200, 30,
    ceil(principal::numeric * 1200 * 30 / 3650000), today, today + 30, due, entry, bank, offer)
  returning id into loan;
  set constraints all immediate;
  set constraints all deferred;
  perform set_config('role', 'none', true);
  return loan;
end $$;
-- Remboursement de Chloé au coffre, comme l'écrit la commande : intérêts puis principal.
create function pg_temp.repay(loan uuid, interest bigint, principal bigint) returns void language plpgsql as $$
declare entry uuid := pg_temp.post('bank.loan_repay', 'c', 'vault', interest + principal, loan => loan, checked => false);
  borrower uuid := pg_temp.house('c'); today int := pg_temp.today();
begin
  perform set_config('role', 'oikos_service', true);
  insert into game.loan_repayments (world_id, loan_id, house_id, interest, principal, game_day, ledger_entry_id)
  values ('01900000-0000-7000-8000-0000000014f2', loan, borrower, interest, principal, today, entry);
  set constraints all immediate;
  set constraints all deferred;
  perform set_config('role', 'none', true);
end $$;

-- Au nom du service, dans une transaction (un bloc annulé au bout), Bob verse `deposit` oboles par une écriture insérée
-- avant son mouvement (`order` = 'deposit'), ou Chloé reçoit un prêt de `deposit` oboles inséré avant les lignes de son
-- décaissement (`order` = 'loan') ; entre les deux, Alice retire `amount` oboles de capital ; puis les contrôles différés
-- partent. Rend `ok` ou la contrainte qui refuse ; rien ne reste dans les deux cas.
create function pg_temp.sneak(sneaked text, deposit bigint, amount bigint) returns text language plpgsql as $$
declare refused text; bank uuid := pg_temp.bank(); vault uuid := pg_temp.acc('vault'); payer uuid := pg_temp.acc('b');
  borrower uuid := pg_temp.house('c'); treasury_c uuid := pg_temp.acc('c'); treasury_a uuid := pg_temp.acc('a');
  depositor uuid := pg_temp.house('b'); today int := pg_temp.today(); due timestamptz := pg_temp.close_at(pg_temp.today() + 30);
  entry uuid; offer uuid;
begin
  begin
    if sneaked = 'loan' then
      insert into game.properties (world_id, city_id, size_id, lot, owner_house_id, acquired_at)
      values ('01900000-0000-7000-8000-0000000014f2', '01900000-0000-7000-8000-0000000014c2', 'townhouse',
        (select count(*) + 1 from game.properties where world_id = '01900000-0000-7000-8000-0000000014f2'), borrower, now());
      insert into game.bank_loan_offers (world_id, bank_id, borrower_house_id, principal, rate_bps, term_days,
        collateral_kind, collateral_property_id)
      select '01900000-0000-7000-8000-0000000014f2', bank, borrower, deposit, 1200, 30, 'property', p.id
      from game.properties p where p.world_id = '01900000-0000-7000-8000-0000000014f2' order by p.lot desc limit 1
      returning id into offer;
    end if;
    perform set_config('role', 'oikos_service', true);
    insert into game.ledger_entries (world_id, kind, meta) values ('01900000-0000-7000-8000-0000000014f2',
      case sneaked when 'deposit' then 'bank.deposit' else 'bank.loan_disburse' end, jsonb_build_object('bankId', bank))
      returning id into entry;
    if sneaked = 'deposit' then
      insert into game.ledger_lines (entry_id, account_id, amount) values (entry, vault, deposit), (entry, payer, -deposit);
    else
      insert into game.loans (world_id, lender, borrower_house_id, principal, rate_bps, term_days, interest, borrowed_day,
        due_day, due_at, disbursement_entry_id, bank_id, offer_id)
      values ('01900000-0000-7000-8000-0000000014f2', 'bank', borrower, deposit, 1200, 30,
        ceil(deposit::numeric * 1200 * 30 / 3650000), today, today + 30, due, entry, bank, offer);
    end if;
    perform set_config('role', 'none', true);
    perform pg_temp.post('bank.capital_out', 'vault', 'a', amount, checked => false);
    perform set_config('role', 'oikos_service', true);
    if sneaked = 'deposit' then
      insert into game.bank_deposit_movements (world_id, deposit_id, bank_id, house_id, kind, amount, ledger_entry_id)
      select '01900000-0000-7000-8000-0000000014f2', id, bank_id, house_id, 'deposit', deposit, entry
      from game.bank_deposits where bank_id = bank and house_id = depositor;
    else
      insert into game.ledger_lines (entry_id, account_id, amount) values (entry, treasury_c, deposit), (entry, vault, -deposit);
    end if;
    set constraints all immediate;
    set constraints all deferred;
    raise exception 'admitted' using errcode = 'P1402';
  exception
    when sqlstate 'P1402' then perform set_config('role', 'none', true); return 'ok';
    when check_violation then
      get stacked diagnostics refused = constraint_name;
      perform set_config('role', 'none', true);
      return refused;
  end;
end $$;

-- La garde part après chaque insertion, sans report possible, après la mise à jour du solde qu'elle lit ; elle se
-- rejoue à la validation, sur l'état final de la transaction.
select results_eq(
  $$select tgname::text collate "default", tgdeferrable, tginitdeferred, (tgtype & 2) = 2, tgname > 'ledger_lines_apply'
    from pg_trigger where tgrelid = 'game.ledger_lines'::regclass and tgfoid = 'game.check_bank_capital_equity'::regproc
    order by tgname$$,
  $$values ('ledger_lines_bank_capital_equity', false, false, false, true),
           ('ledger_lines_bank_capital_equity_on_commit', true, true, false, true)$$,
  'la garde part après la mise à jour du solde, à chaque ligne, puis de nouveau à la validation');

-- 1. Dépôts seuls : le capital versé sort, la monnaie des déposants reste au coffre.
select pg_temp.post('bank.capital_in', 'a', 'vault', 1000);
select pg_temp.post('bank.deposit', 'b', 'vault', 10000, 'deposit');
select is(pg_temp.vault(), 11000::bigint, 'le coffre tient 1 000 de capital et 10 000 de dépôts');
select is(pg_temp.capital_out(1001), 'bank_capital_within_equity',
  'une obole au-delà des fonds propres : refusé par la base, par sa contrainte');
select is(pg_temp.vault(), 11000::bigint, 'le retrait refusé n''a rien écrit');
select is(pg_temp.capital_out(400), 'ok', 'un retrait dans les fonds propres passe');
-- L'ordre des insertions ne trompe pas la base : le contrôle à la validation lit l'état final (relecture de #1402).
select is(pg_temp.sneak('deposit', 10000, 601), 'bank_capital_within_equity',
  'un dépôt écrit avant son mouvement ne gonfle pas les fonds propres : refusé à la validation');
select is(pg_temp.sneak('deposit', 10000, 600), 'ok', 'les 600 de fonds propres sortent, dépôt ou non');
select is(pg_temp.sneak('loan', 2000, 601), 'bank_capital_within_equity',
  'un prêt écrit avant son décaissement ne gonfle pas les fonds propres : refusé à la validation');
select is(pg_temp.sneak('loan', 2000, 600), 'ok', 'les 600 de fonds propres sortent, prêt ou non');

-- 2. Prêts : leur principal compte, pas leurs intérêts, qui ne sont pas gagnés.
create temporary table loan as select pg_temp.lend(5000) as id;
select results_eq($$select pg_temp.vault(), outstanding::bigint from game.loans where id = (select id from loan)$$,
  $$values (5600::bigint, 5050::bigint)$$, 'le prêt sort 5 000 du coffre ; 5 050 sont dus, dont 50 d''intérêts');
select is(pg_temp.capital_out(601), 'bank_capital_within_equity',
  'les intérêts à venir ne comptent pas : 600 de fonds propres, pas 650');
select is(pg_temp.capital_out(600), 'ok', 'le coffre et le prêt couvrent les dépôts : 600 sortent');
select is(pg_temp.capital_out(1), 'bank_capital_within_equity', 'fonds propres nuls : plus une obole, même au-dessus de toute réserve');
select lives_ok($$select pg_temp.post('bank.withdraw', 'vault', 'b', 3000, 'withdraw')$$,
  'le déposant retire toujours, fonds propres nuls ou non : la garde ne borne que le capital');
select is(pg_temp.capital_out(1), 'bank_capital_within_equity', 'son retrait ne libère aucun capital');

-- 3. Remboursement : le principal rendu reste aux déposants, les intérêts payés sont des fonds propres.
select pg_temp.repay((select id from loan), 50, 1000);
select is(pg_temp.capital_out(51), 'bank_capital_within_equity', 'le principal remboursé ne se retire pas');
select is(pg_temp.capital_out(50), 'ok', 'les intérêts payés, oui');
select results_eq(
  $$select pg_temp.vault() + (select principal - principal_repaid from game.loans where id = (select id from loan))
     - (select balance from game.bank_deposits where bank_id = pg_temp.bank())$$,
  $$values (0::bigint)$$, 'coffre et principal dû couvrent exactement les dépôts');

-- 4. Le propriétaire de la table y échappe (jeux d'essai) ; aucune autre nature n'est tenue.
select is(pg_temp.capital_out(100, owner => true), 'ok', 'le propriétaire retire au-delà : la garde est celle du service');
select is(pg_temp.capital_out(1), 'bank_capital_within_equity', 'fonds propres négatifs : rien ne sort');
select lives_ok($$select pg_temp.post('bank.capital_in', 'a', 'vault', 100)$$, 'le capital se reverse toujours');

-- 5. Un prêt en défaut (maritime, #731 ; posé ici gardes levées, seule la clôture le fait) ne compte pas, bien que dû.
set local session_replication_role = replica;
update game.loans set status = 'defaulted', defaulted_day = due_day where id = (select id from loan);
set local session_replication_role = origin;
select pg_temp.post('bank.capital_in', 'a', 'vault', 1000);
select is(pg_temp.capital_out(1), 'bank_capital_within_equity',
  'coffre 4 000 pour 7 000 dus : les 1 000 versés ne sortent pas, comme ils sortiraient si le prêt de 4 000 comptait');
select lives_ok($$select pg_temp.post('bank.withdraw', 'vault', 'b', 1000, 'withdraw')$$,
  'fonds propres négatifs : le déposant retire toujours ce que le coffre couvre');

-- 6. Une banque sans dépôt ni prêt se vide jusqu'à zéro, pas au-delà.
select pg_temp.post('bank.capital_in', 'd', 'vault:d', 500, bank_of => 'd');
select lives_ok($$select pg_temp.post('bank.capital_out', 'vault:d', 'd', 500, bank_of => 'd')$$,
  'sans dépôt, le coffre se vide jusqu''à zéro');
select throws_ok($$select pg_temp.post('bank.capital_out', 'vault:d', 'd', 1, bank_of => 'd')$$, '23514', null,
  'pas au-delà : le coffre n''est jamais débiteur');

select * from finish();
rollback;
