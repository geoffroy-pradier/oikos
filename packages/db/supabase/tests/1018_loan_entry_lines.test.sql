begin;
select plan(20);

-- Écritures de prêt du temple (#1018) : une ligne ajoutée après coup à une écriture `loan.temple_disburse`, `loan.repay`
-- ou `loan.collect` est refusée, qu'elle vienne dans la transaction de l'écriture après ses contrôles, ou dans une
-- transaction ultérieure ; les écritures normales passent. Jeu d'essai : un monde à lui, Alice (a) et Bob (b) y ont leur
-- maison de joueur, sans trésorerie. Configuration en vigueur : l'horloge et le Trésor du temple à 10 %.
insert into game.worlds (id, slug, name) values ('01900000-0000-7000-8000-0000001018f0', 'prets-1018', 'Prêts clos');
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000001018a' || n)::uuid, 'loans-1018-' || n || '@example.test' from unnest(array['a', 'b']) n;
insert into game.houses (id, world_id, user_id, name, blazon)
select ('00000000-0000-7000-8000-0000001018' || n || '1')::uuid, '01900000-0000-7000-8000-0000001018f0',
       ('00000000-0000-4000-8000-0000001018a' || n)::uuid, name, '{}'
from (values ('a', 'Alcméonides'), ('b', 'Philaïdes')) h (n, name);
insert into game.accounts (world_id, kind, house_id)
select world_id, 'house', id from game.houses where world_id = '01900000-0000-7000-8000-0000001018f0';
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-00000001018c',
  '{"clock": {"tickMinutes": 10, "dailyCloseHour": 4, "timezone": "Europe/Paris", "seasonDays": 7},
    "templeTreasury": {"policyRateBps": 1000, "termDays": [7], "principalCaps": [{"minHonor": 0, "maxPrincipal": 9000}]}}');
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-00000001018c', now());

create function pg_temp.house(n text) returns uuid language sql as $$
  select ('00000000-0000-7000-8000-0000001018' || n || '1')::uuid
$$;
-- Compte de la maison `n`, ou compte système `n` du monde.
create function pg_temp.acc(n text) returns uuid language sql as $$
  select id from game.accounts where (kind = 'house' and house_id::text = '00000000-0000-7000-8000-0000001018' || n || '1')
    or (world_id = '01900000-0000-7000-8000-0000001018f0' and system_key = n)
$$;
create function pg_temp.loan(n text) returns uuid language sql as $$
  select id from game.loans where borrower_house_id = pg_temp.house(n)
$$;
create function pg_temp.today() returns int language sql as $$ select game.game_day_at(now()) $$;
create function pg_temp.close_at(d int) returns timestamptz language sql as $$
  select min(t) from generate_series((date '1970-01-01' + d - 1)::timestamp at time zone 'UTC',
    (date '1970-01-01' + d + 2)::timestamp at time zone 'UTC', interval '15 minutes') t
  where game.game_day_at(t) >= d
$$;
create function pg_temp.balances() returns text language sql as $$
  select string_agg(coalesce(system_key, right(house_id::text, 2)) || ':' || balance, ' ' order by system_key nulls first, house_id)
  from game.accounts where house_id in (pg_temp.house('a'), pg_temp.house('b'))
    or (world_id = '01900000-0000-7000-8000-0000001018f0' and system_key in ('faucet_temple_loans', 'sink_temple_interest'))
$$;
-- Écriture `kind` au nom du service : `lines` (compte système ou maison, montant), puis `then_sql`, qui reçoit son
-- identifiant ; le rend.
create function pg_temp.post(kind text, meta jsonb, lines jsonb, then_sql text) returns uuid language plpgsql as $$
declare entry uuid;
begin
  set constraints all deferred;
  perform set_config('role', 'oikos_service', true);
  insert into game.ledger_entries (world_id, kind, meta) values ('01900000-0000-7000-8000-0000001018f0', kind, meta)
  returning id into entry;
  insert into game.ledger_lines (entry_id, account_id, amount)
  select entry, pg_temp.acc(l ->> 0), (l ->> 1)::bigint from jsonb_array_elements(lines) l;
  execute format(then_sql, entry);
  perform set_config('role', 'none', true);
  return entry;
end $$;
-- Emprunt de 500 oboles pour 7 jours (1 obole d'intérêts), comme l'écrit la commande, contrôles joués aussitôt.
create function pg_temp.borrow(n text) returns uuid language sql as $$
  select pg_temp.post('loan.temple_disburse', jsonb_build_object('houseId', pg_temp.house(n)),
    jsonb_build_array(jsonb_build_array(n, 500), jsonb_build_array('faucet_temple_loans', -500)),
    format($q$insert into game.loans (world_id, lender, borrower_house_id, principal, rate_bps, term_days, interest,
      borrowed_day, due_day, due_at, disbursement_entry_id) values (%L, 'temple', %L, 500, 1000, 7, 1, %s, %s, %L, %%L);
      set constraints all immediate$q$, '01900000-0000-7000-8000-0000001018f0', pg_temp.house(n), pg_temp.today(),
      pg_temp.today() + 7, pg_temp.close_at(pg_temp.today() + 7)))
$$;
-- Remboursement (`repay`, contrôles joués aussitôt) ou prélèvement (`collect`, validé avec la clôture du jour).
create function pg_temp.repay(n text, p_interest bigint, p_principal bigint, p_kind text = 'repay') returns uuid
language sql as $$
  select pg_temp.post('loan.' || p_kind, jsonb_build_object('loanId', pg_temp.loan(n)),
    jsonb_build_array(jsonb_build_array(n, -(p_interest + p_principal)))
      || case when p_interest > 0 then jsonb_build_array(jsonb_build_array('sink_temple_interest', p_interest)) else '[]' end
      || case when p_principal > 0 then jsonb_build_array(jsonb_build_array('faucet_temple_loans', p_principal)) else '[]' end,
    format($q$insert into game.loan_repayments (world_id, loan_id, house_id, interest, principal, game_day, ledger_entry_id,
      kind) values (%L, %L, %L, %s, %s, %s, %%L, %L); %s$q$, '01900000-0000-7000-8000-0000001018f0', pg_temp.loan(n),
      pg_temp.house(n), p_interest, p_principal, pg_temp.today(), p_kind,
      case p_kind when 'repay' then 'set constraints all immediate' else 'select' end))
$$;
-- Lignes ajoutées après coup à l'écriture `entry`, au nom du service, puis validées : `amount` oboles du compte `source`
-- à la maison `n`.
-- `owner` : au nom du propriétaire, que la garde des robinets ne tient pas (migration 6200), pour qu'un débit de robinet
-- hors de sa nature soit refusé par la garde des lignes seule.
create function pg_temp.late(entry uuid, n text, amount bigint, source text = 'faucet_temple_loans', owner boolean = false)
returns text language sql as $$
  select format('select pg_temp.extend(%L, %L, %s, %L, %L)', entry, n, amount, source, owner)
$$;
create function pg_temp.extend(entry uuid, n text, amount bigint, source text, owner boolean = false) returns void
language plpgsql as $$
begin
  if not owner then perform set_config('role', 'oikos_service', true); end if;
  insert into game.ledger_lines (entry_id, account_id, amount)
  values (entry, pg_temp.acc(n), amount), (entry, pg_temp.acc(source), -amount);
  set constraints all immediate;
  perform set_config('role', 'none', true);
end $$;
-- `statement` au nom de Bob, joueur.
create function pg_temp.as_bob(statement text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-8000-0000001018ab", "role": "authenticated"}', true);
  perform set_config('role', 'authenticated', true);
  execute statement;
end $$;
grant execute on function pg_temp.acc(text) to oikos_service;
create table pg_temp.entries (name text primary key, id uuid);
create function pg_temp.entry(name text) returns uuid language sql as $$ select id from pg_temp.entries e where e.name = $1 $$;

-- Écritures normales : décaissement, remboursements de trois et de deux lignes, prélèvement validé avec sa clôture.
select lives_ok($$insert into pg_temp.entries values ('disburse', pg_temp.borrow('a'))$$, 'un décaissement passe');
select lives_ok($$insert into pg_temp.entries values ('repay', pg_temp.repay('a', 1, 99))$$,
  'un remboursement des intérêts et du principal passe');
select lives_ok($$insert into pg_temp.entries values ('repay_principal', pg_temp.repay('a', 0, 100))$$,
  'un remboursement du seul principal, sans ligne d''intérêts, aussi');
-- Bob emprunte, son prêt reculé de dix jours (gardes levées) est échu : la clôture du jour en prélève sa trésorerie.
do $$
declare
  close_sql text;
begin
  perform pg_temp.borrow('b');
  set local session_replication_role = replica;
  update game.loans set borrowed_day = borrowed_day - 10, due_day = due_day - 10,
    due_at = pg_temp.close_at(due_day - 10), created_at = created_at - interval '11 days' where id = pg_temp.loan('b');
  set local session_replication_role = origin;
  insert into pg_temp.entries values ('collect', pg_temp.repay('b', 1, 499, 'collect'));
  close_sql := format('insert into game.daily_closes (world_id, game_day, close_at, config_version_id) values (%L, %s, %L, %L)',
    '01900000-0000-7000-8000-0000001018f0', pg_temp.today(), pg_temp.close_at(pg_temp.today()),
    '00000000-0000-7000-8000-00000001018c');
  perform set_config('role', 'oikos_service', true);
  execute close_sql;
  perform set_config('role', 'none', true);
end $$;
select lives_ok('set constraints all immediate', 'un prélèvement passe avec la clôture de son jour');
set constraints all deferred;
select is(pg_temp.balances(), 'a1:300 b1:0 faucet_temple_loans:-302 sink_temple_interest:2', 'les quatre écritures ont passé');

-- Dans leur transaction, après leurs contrôles : refusées à la validation, pour les trois natures.
select throws_ok(pg_temp.late(pg_temp.entry('disburse'), 'a', 777), '23001',
  'a temple loan entry keeps the lines of the loan or repayment it settles', 'le décaissement ne grossit plus');
select throws_ok(pg_temp.late(pg_temp.entry('repay'), 'a', 99, owner => true), '23001',
  'a temple loan entry keeps the lines of the loan or repayment it settles',
  'un remboursement ne se reprend pas, même par le robinet qu''il a payé');
select throws_ok(pg_temp.late(pg_temp.entry('repay_principal'), 'a', 1, 'sink_temple_interest'), '23001',
  'a temple loan entry keeps the lines of the loan or repayment it settles', 'ni par le puits des intérêts');
select throws_ok(pg_temp.late(pg_temp.entry('collect'), 'b', 499, owner => true), '23001',
  'a temple loan entry keeps the lines of the loan or repayment it settles', 'un prélèvement ne se reprend pas');
select throws_ok(pg_temp.late(pg_temp.entry('collect'), 'b', 5, 'b'), '23001',
  'a temple loan entry keeps the lines of the loan or repayment it settles',
  'pas même par deux lignes inverses sur la trésorerie, qui laissent les sommes intactes');
select throws_ok(pg_temp.late(pg_temp.entry('repay'), 'a', 5, 'faucet_starting_grant', true),
  '23001', 'a temple loan entry keeps the lines of the loan or repayment it settles',
  'ni par un autre robinet');
select throws_ok(format('select pg_temp.as_bob(%L)', format('insert into game.ledger_lines (entry_id, account_id, amount)
  values (%L, %L, 5), (%L, %L, -5)', pg_temp.entry('disburse'), pg_temp.acc('b'), pg_temp.entry('disburse'),
  pg_temp.acc('faucet_temple_loans'))), '42501', null, 'un joueur n''ajoute aucune ligne, pas même au prêt d''un autre');
select is(pg_temp.balances(), 'a1:300 b1:0 faucet_temple_loans:-302 sink_temple_interest:2', 'rien n''est passé');
select lives_ok('set constraints all immediate', 'les écritures restent valides');

-- Validées par une transaction antérieure (leur transaction de création reculée, gardes levées) : closes.
set local session_replication_role = replica;
update game.ledger_entries set created_xact = (pg_current_xact_id()::text::bigint - 1)::text::xid8
where id in (select id from pg_temp.entries);
set local session_replication_role = origin;
select throws_ok(pg_temp.late(pg_temp.entry(k), n, 50), '23001',
  format('ledger entry %s is closed: a line joins only an entry of its own transaction', pg_temp.entry(k)),
  'une transaction ultérieure n''ajoute aucune ligne : ' || k)
from (values ('disburse', 'a'), ('repay', 'a'), ('collect', 'b')) e (k, n);
select is(pg_temp.balances(), 'a1:300 b1:0 faucet_temple_loans:-302 sink_temple_interest:2', 'toujours rien');

-- La garde : un déclencheur de contrainte différé sur chaque ligne, que ni le service ni un joueur n'exécute.
select ok((select tgdeferrable and tginitdeferred and tgconstraint <> 0 from pg_trigger
           where tgname = 'ledger_lines_loan_entry' and tgrelid = 'game.ledger_lines'::regclass),
  'contrôle différé à la validation, pour toute ligne');
select ok(not has_function_privilege('oikos_service', 'game.check_loan_entry_lines()', 'execute')
  and not has_function_privilege('authenticated', 'game.check_loan_entry_lines()', 'execute'),
  'ni le service ni un joueur n''exécutent la fonction de la garde');

select * from finish();
rollback;
