begin;
select plan(24);

-- Gardes des prêts qu'une autre garde masquait (#1100) : chacune est jouée seule (`set constraints <elle> immediate`), et
-- son message exact est attendu, si bien que retirer l'une de ses clauses fait échouer son test. Jeu d'essai : un monde à
-- lui, une cité. Alice (a) et Chloé (c) tiennent chacune une banque, 5 000 oboles au coffre, et Alice 1 000 en trésorerie ;
-- Bob (b) emprunte, 30 olives en stock. Configuration en vigueur : l'horloge, et un temple qui prête à taux nul pour 30
-- jours.
insert into game.worlds (id, slug, name) values ('01900000-0000-7000-8000-0000000110f1', 'gardes-1100', 'Gardes');
insert into game.cities (id, world_id, slug, name) values
  ('01900000-0000-7000-8000-0000000110c2', '01900000-0000-7000-8000-0000000110f1', 'g1100', 'Gortyne');
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000110b' || n)::uuid, 'guards-1100-' || n || '@example.test' from unnest(array['a', 'b', 'c']) n;
insert into game.houses (id, world_id, user_id, name, blazon, kind)
select ('00000000-0000-7000-8000-0000000110' || n || '2')::uuid, '01900000-0000-7000-8000-0000000110f1',
       ('00000000-0000-4000-8000-0000000110b' || n)::uuid, name, '{}', 'player'
from (values ('a', 'Alcméonides'), ('b', 'Philaïdes'), ('c', 'Kerykes')) h (n, name);
insert into game.citizenships (house_id, city_id)
select id, '01900000-0000-7000-8000-0000000110c2' from game.houses where world_id = '01900000-0000-7000-8000-0000000110f1';
insert into game.accounts (world_id, kind, house_id)
select world_id, 'house', id from game.houses where world_id = '01900000-0000-7000-8000-0000000110f1';
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-00000000c110',
  '{"clock": {"tickMinutes": 10, "dailyCloseHour": 4, "timezone": "Europe/Paris", "seasonDays": 7},
    "templeTreasury": {"policyRateBps": 0, "termDays": [30], "principalCaps": [{"minHonor": 0, "maxPrincipal": 9000}]}}');
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-00000000c110', now());
insert into game.banks (world_id, city_id, house_id, name, deposit_rate_bps, loan_rate_bps, charter_fee)
select '01900000-0000-7000-8000-0000000110f1', '01900000-0000-7000-8000-0000000110c2',
  ('00000000-0000-7000-8000-0000000110' || n || '2')::uuid, name, 100, 800, 0
from (values ('a', 'Trapeza Alkmaion'), ('c', 'Trapeza Kerykon')) b (n, name);

create function pg_temp.house(n text) returns uuid language sql as $$
  select ('00000000-0000-7000-8000-0000000110' || n || '2')::uuid
$$;
create function pg_temp.bank(n text) returns uuid language sql as $$ select id from game.banks where house_id = pg_temp.house(n) $$;
create function pg_temp.vault(n text) returns uuid language sql as $$ select id from game.accounts where bank_id = pg_temp.bank(n) $$;
create function pg_temp.treasury(n text) returns uuid language sql as $$
  select id from game.accounts where kind = 'house' and house_id = pg_temp.house(n)
$$;
create function pg_temp.system(k text) returns uuid language sql as $$
  select id from game.accounts where world_id = '01900000-0000-7000-8000-0000000110f1' and system_key = k
$$;
create function pg_temp.today() returns int language sql as $$ select game.game_day_at(now()) $$;
create function pg_temp.close_at(d int) returns timestamptz language sql as $$
  select min(t) from generate_series((date '1970-01-01' + d - 1)::timestamp at time zone 'UTC',
    (date '1970-01-01' + d + 2)::timestamp at time zone 'UTC', interval '15 minutes') t
  where game.game_day_at(t) >= d
$$;
-- Écriture `kind` (méta `meta`), datée `at`, de lignes `amounts` sur les comptes `accounts` ; rend son identifiant.
create function pg_temp.entry(kind text, meta jsonb, accounts uuid[], amounts bigint[], at timestamptz = now()) returns uuid
language plpgsql as $$
declare entry uuid;
begin
  insert into game.ledger_entries (world_id, kind, meta, created_at)
  values ('01900000-0000-7000-8000-0000000110f1', kind, coalesce(meta, '{}'), at) returning id into entry;
  insert into game.ledger_lines (entry_id, account_id, amount) select entry, a, m from unnest(accounts, amounts) v (a, m);
  return entry;
end $$;
-- Prêt de `p` oboles à `n` (`lender`, banque `bank` et offre `offer` pour un prêt de banque), au taux `rate` sur `term`
-- jours, décaissé par l'écriture `entry`.
create function pg_temp.lend(n text, p bigint, entry uuid, lender text = 'temple', bank uuid = null, offer uuid = null,
  rate int = 0, term int = 30) returns uuid language sql as $$
  insert into game.loans (world_id, lender, borrower_house_id, principal, rate_bps, term_days, interest, borrowed_day,
    due_day, due_at, disbursement_entry_id, bank_id, offer_id)
  values ('01900000-0000-7000-8000-0000000110f1', lender, pg_temp.house(n), p, rate, term,
    ceil(p::numeric * rate * term / 3650000), pg_temp.today(), pg_temp.today() + term,
    pg_temp.close_at(pg_temp.today() + term), entry, bank, offer) returning id
$$;
-- Remboursement de `amount` oboles de principal du prêt du temple de Bob, payé par l'écriture `entry`.
create function pg_temp.repay(entry uuid, amount bigint) returns void language sql as $$
  insert into game.loan_repayments (world_id, loan_id, house_id, interest, principal, game_day, ledger_entry_id)
  select '01900000-0000-7000-8000-0000000110f1', id, pg_temp.house('b'), 0, amount, pg_temp.today(), entry
  from game.loans where borrower_house_id = pg_temp.house('b') and lender = 'temple'
$$;

do $$
declare entry uuid;
begin
  entry := pg_temp.entry('house.starting_grant', null, array[pg_temp.treasury('a'), pg_temp.treasury('c'),
    pg_temp.system('faucet_starting_grant')], array[6000, 5000, -11000]::bigint[]);
  perform pg_temp.entry('bank.capital_in', jsonb_build_object('bankId', pg_temp.bank(n)), array[pg_temp.treasury(n),
    pg_temp.vault(n)], array[-5000, 5000]::bigint[]) from unnest(array['a', 'c']) n;
  -- Bob emprunte 1 000 oboles au temple, comme l'écrit `loan.borrowFromTemple`.
  perform pg_temp.lend('b', 1000, pg_temp.entry('loan.temple_disburse', jsonb_build_object('houseId', pg_temp.house('b')),
    array[pg_temp.system('faucet_temple_loans'), pg_temp.treasury('b')], array[-1000, 1000]::bigint[]));
end $$;
insert into game.inventories (world_id, house_id, city_id, good_id)
values ('01900000-0000-7000-8000-0000000110f1', pg_temp.house('b'), '01900000-0000-7000-8000-0000000110c2', 'olives');
insert into game.stock_ledger (world_id, good_id, quantity, from_system, to_inventory_id, kind)
select '01900000-0000-7000-8000-0000000110f1', 'olives', 30, 'production', id, 'test' from game.inventories
where house_id = pg_temp.house('b');
-- Offres de la banque d'Alice et de celle de Chloé à Bob : 600 oboles à 12 % pour 30 jours, gagées sur 10 olives.
create temporary table offer as
with o as (insert into game.bank_loan_offers (world_id, bank_id, borrower_house_id, principal, rate_bps, term_days,
    collateral_kind, collateral_city_id, collateral_good_id, collateral_quantity)
  select '01900000-0000-7000-8000-0000000110f1', pg_temp.bank(n), pg_temp.house('b'), 600, 1200, 30, 'stock',
    '01900000-0000-7000-8000-0000000110c2', 'olives', 10 from unnest(array['a', 'c']) n returning id, bank_id)
select b.house_id, o.id from o join game.banks b on b.id = o.bank_id;
set constraints all immediate;
set constraints all deferred;

-- 1. Une écriture `loan.repay` règle un remboursement (`check_loan_entry`).
select throws_ok($$select pg_temp.entry('loan.repay', null, array[pg_temp.treasury('b'), pg_temp.system('faucet_temple_loans')],
  array[-100, 100]::bigint[]); set constraints game.ledger_entries_loan immediate; set constraints all deferred$$, '23001',
  'a loan entry settles a loan',
  'une écriture de remboursement du temple sans remboursement est refusée');

-- 2. Un remboursement du temple est payé par sa propre écriture (`check_loan_repayment`), de sa nature, datée de lui, de
-- ses lignes et de la trésorerie de l'emprunteur.
create function pg_temp.temple_repayment(kind text, accounts uuid[], amounts bigint[], at timestamptz = now()) returns text
language sql as $$
  select format('select pg_temp.repay(pg_temp.entry(%L, %L, %L, %L, %L), 100);
    set constraints game.loan_repayments_settled immediate; set constraints all deferred', kind,
    jsonb_build_object('loanId', (select id from game.loans where borrower_house_id = pg_temp.house('b'))), accounts, amounts, at)
$$;
select lives_ok(pg_temp.temple_repayment('loan.repay', array[pg_temp.treasury('b'), pg_temp.system('faucet_temple_loans')],
  array[-100, 100]::bigint[]), 'Bob rembourse 100 oboles au temple');
select throws_ok(pg_temp.temple_repayment('loan.collect', array[pg_temp.treasury('b'), pg_temp.system('faucet_temple_loans')],
  array[-100, 100]::bigint[]), '23001',
  'a loan repayment is paid by its own entry, interest to sink_temple_interest, principal to faucet_temple_loans',
  'pas par une écriture d''une autre nature');
select throws_ok(pg_temp.temple_repayment('loan.repay', array[pg_temp.treasury('b'), pg_temp.system('faucet_temple_loans')],
  array[-100, 100]::bigint[], now() - interval '1 hour'), '23001',
  'a loan repayment is paid by its own entry, interest to sink_temple_interest, principal to faucet_temple_loans',
  'ni par une écriture d''un autre instant');
select throws_ok(pg_temp.temple_repayment('loan.repay', array[pg_temp.treasury('b'), pg_temp.system('faucet_temple_loans'),
  pg_temp.treasury('a'), pg_temp.system('faucet_starting_grant')], array[-100, 100, 1, -1]::bigint[]), '23001',
  'a loan repayment is paid by its own entry, interest to sink_temple_interest, principal to faucet_temple_loans',
  'ni par une écriture qui a d''autres lignes');
select throws_ok(pg_temp.temple_repayment('loan.repay', array[pg_temp.treasury('b'), pg_temp.system('faucet_temple_loans')],
  array[-99, 100]::bigint[]), '23001',
  'a loan repayment is paid by its own entry, interest to sink_temple_interest, principal to faucet_temple_loans',
  'ni par une écriture qui ne prend pas toute la somme à l''emprunteur');

-- 3. Un prêt est décaissé par sa propre écriture (`check_loan_disbursed`), datée de lui, de deux lignes, du principal.
create function pg_temp.temple_loan(accounts uuid[], amounts bigint[], at timestamptz = now()) returns text language sql as $$
  select format('select pg_temp.lend(%L, 500, pg_temp.entry(%L, %L, %L, %L, %L));
    set constraints game.loans_disbursed immediate; set constraints all deferred',
    'c', 'loan.temple_disburse', jsonb_build_object('houseId', pg_temp.house('c')), accounts, amounts, at)
$$;
select throws_ok(pg_temp.temple_loan(array[pg_temp.system('faucet_temple_loans'), pg_temp.treasury('c')],
  array[-500, 500]::bigint[], now() - interval '1 hour'), '23001',
  'a temple loan is disbursed by its own entry, from faucet_temple_loans to its borrower', 'pas par une écriture d''un autre instant');
select throws_ok(pg_temp.temple_loan(array[pg_temp.system('faucet_temple_loans'), pg_temp.treasury('c'), pg_temp.treasury('a'),
  pg_temp.treasury('b')], array[-500, 500, 1, -1]::bigint[]), '23001',
  'a temple loan is disbursed by its own entry, from faucet_temple_loans to its borrower', 'ni par une écriture qui a d''autres lignes');
select throws_ok(pg_temp.temple_loan(array[pg_temp.system('faucet_temple_loans'), pg_temp.treasury('c')],
  array[-500, 499]::bigint[]), '23001',
  'a temple loan is disbursed by its own entry, from faucet_temple_loans to its borrower',
  'ni par une écriture qui ne verse pas tout le principal à l''emprunteur');
select lives_ok(pg_temp.temple_loan(array[pg_temp.system('faucet_temple_loans'), pg_temp.treasury('c')],
  array[-500, 500]::bigint[]), 'décaissé par son écriture, le prêt du temple naît');

-- 4. Une écriture de banque a deux lignes, dont une seule sur la trésorerie de la maison qui paie ; celle d'un droit de
-- fondation va tout entière au puits des droits, celle d'un prêt du coffre de sa banque à l'emprunteur, du principal, et
-- celle d'un dépôt de la trésorerie du déposant au coffre (`check_bank_entry`).
create function pg_temp.bank_entry(kind text, accounts uuid[], amounts bigint[]) returns text language sql as $$
  select format('select pg_temp.entry(%L, %L, %L, %L);
    set constraints game.ledger_entries_bank immediate; set constraints all deferred', kind,
    jsonb_build_object('bankId', pg_temp.bank('a')), accounts, amounts)
$$;
select throws_ok(pg_temp.bank_entry('bank.capital_in', array[pg_temp.treasury('a'), pg_temp.vault('a'), pg_temp.treasury('b'),
  pg_temp.system('faucet_starting_grant')], array[-10, 10, 1, -1]::bigint[]), '23001',
  'a bank entry moves money between its house treasury and its vault, or pays its charter fee',
  'un versement de capital n''a pas d''autres lignes');
-- La banque d'Alice n'a pas payé de droit de fondation : deux lignes sur sa trésorerie ne paient rien, et sont refusées.
select throws_ok(pg_temp.bank_entry('bank.charter', array[pg_temp.treasury('a'), pg_temp.treasury('a')],
  array[5, -5]::bigint[]), '23001', 'a bank entry moves money between its house treasury and its vault, or pays its charter fee',
  'une écriture de banque n''a qu''une ligne sur la trésorerie de la maison');
-- Bob fonde une banque au droit de 100 oboles, payé par une écriture de `paid` oboles de sa trésorerie au compte `k`.
create function pg_temp.charter(k text, paid bigint, received bigint) returns text language sql as $$
  select format('insert into game.banks (world_id, city_id, house_id, name, deposit_rate_bps, loan_rate_bps, charter_fee)
      values (%L, %L, %L, %L, 100, 800, 100);
    select pg_temp.entry(%L, jsonb_build_object(%L, pg_temp.bank(%L)), %L, %L);
    set constraints game.ledger_entries_bank immediate; set constraints all deferred', '01900000-0000-7000-8000-0000000110f1',
    '01900000-0000-7000-8000-0000000110c2', pg_temp.house('b'), 'Trapeza Philaidon', 'bank.charter', 'bankId', 'b',
    array[pg_temp.treasury('b'), pg_temp.system(k)], array[-paid, received])
$$;
select throws_ok(pg_temp.charter('faucet_starting_grant', 100, 100), '23001',
  'a bank entry moves money between its house treasury and its vault, or pays its charter fee',
  'le droit de fondation va au puits des droits');
select throws_ok(pg_temp.charter('sink_bank_charter', 99, 100), '23001',
  'a bank entry moves money between its house treasury and its vault, or pays its charter fee',
  'et la trésorerie du fondateur le paie tout entier');
-- Prêt de 600 oboles de l'offre de la banque de `bank` à Bob, décaissé par une écriture de la banque de `vault`, qui prend
-- `paid` oboles au coffre et en verse `received` à Bob.
create function pg_temp.disbursed(vault text, bank text, paid bigint, received bigint) returns text language sql as $$
  select format('select pg_temp.lend(%L, 600, pg_temp.entry(%L, %L, %L, %L), %L, %L, %L, 1200, 30);
    set constraints game.ledger_entries_bank immediate; set constraints all deferred', 'b', 'bank.loan_disburse',
    jsonb_build_object('bankId', pg_temp.bank(vault)),
    array[pg_temp.vault(vault), pg_temp.treasury('b')], array[-paid, received], 'bank', pg_temp.bank(bank),
    (select id from offer where house_id = pg_temp.house(bank)))
$$;
select throws_ok(pg_temp.disbursed('a', 'c', 600, 600), '23001',
  'a bank entry moves money between its house treasury and its vault, or pays its charter fee',
  'un décaissement vient du coffre de la banque du prêt');
select throws_ok(pg_temp.disbursed('a', 'a', 600, 599), '23001',
  'a bank entry moves money between its house treasury and its vault, or pays its charter fee',
  'il verse à l''emprunteur ce qu''il prend au coffre');
select throws_ok(pg_temp.disbursed('a', 'a', 599, 599), '23001',
  'a bank entry moves money between its house treasury and its vault, or pays its charter fee', 'et c''est le principal du prêt');
-- Dépôt de 100 oboles de Bob à la banque d'Alice, payé par une écriture qui prend `paid` oboles à sa trésorerie.
create function pg_temp.deposit(paid bigint) returns text language sql as $$
  select format('insert into game.bank_deposits (world_id, bank_id, house_id) values (%L, %L, %L);
    insert into game.bank_deposit_movements (world_id, deposit_id, bank_id, house_id, kind, amount, ledger_entry_id)
    select %L, d.id, d.bank_id, d.house_id, %L, 100, pg_temp.entry(%L, jsonb_build_object(%L, d.bank_id), %L, %L)
    from game.bank_deposits d where d.bank_id = %L and d.house_id = %L;
    set constraints game.ledger_entries_bank immediate; set constraints all deferred', '01900000-0000-7000-8000-0000000110f1',
    pg_temp.bank('a'), pg_temp.house('b'), '01900000-0000-7000-8000-0000000110f1', 'deposit', 'bank.deposit', 'bankId',
    array[pg_temp.treasury('b'), pg_temp.vault('a')], array[-paid, 100]::bigint[], pg_temp.bank('a'), pg_temp.house('b'))
$$;
select throws_ok(pg_temp.deposit(99), '23001',
  'a bank entry moves money between its house treasury and its vault, or pays its charter fee',
  'un dépôt verse au coffre ce qu''il prend au déposant');
select lives_ok(pg_temp.deposit(100), 'un dépôt équilibré passe');

-- 5. Un prêt de banque accepte son offre à ses conditions exactes (`accept_bank_loan_offer`) : sa banque, son emprunteur,
-- son taux et sa durée. Prêt de l'offre au nom de la banque de `bank`, décaissé de son coffre, à `n`, au taux `rate` sur
-- `term` jours.
create function pg_temp.bank_loan(bank text = 'a', n text = 'b', rate int = 1200, term int = 30) returns text language sql as $$
  select format('select pg_temp.lend(%L, 600, pg_temp.entry(%L, %L, %L, %L), %L, %L, %L, %s, %s)', n, 'bank.loan_disburse',
    jsonb_build_object('bankId', pg_temp.bank(bank)), array[pg_temp.vault(bank), pg_temp.treasury(n)], array[-600, 600]::bigint[],
    'bank', pg_temp.bank(bank), (select id from offer where house_id = pg_temp.house('a')), rate, term)
$$;
select throws_ok(pg_temp.bank_loan('c'), '23514', 'a bank loan accepts an open offer, on its terms',
  'pas d''une autre banque');
select throws_ok(pg_temp.bank_loan(n => 'c'), '23514', 'a bank loan accepts an open offer, on its terms',
  'ni pour une autre maison');
select throws_ok(pg_temp.bank_loan(rate => 1100), '23514', 'a bank loan accepts an open offer, on its terms',
  'ni à un autre taux');
select throws_ok(pg_temp.bank_loan(term => 31), '23514', 'a bank loan accepts an open offer, on its terms',
  'ni pour une autre durée');
select lives_ok(pg_temp.bank_loan(), 'à ses conditions, décaissé du coffre de sa banque qu''il nomme, le prêt de banque naît');

select * from finish();
rollback;
