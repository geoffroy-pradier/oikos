begin;
select plan(15);

-- Chaque robinet n'est débité que par les natures d'écriture de sa mécanique (migration 6200 ; ticket 1384).
-- Les essais sont joués sous le rôle de service, comme le moteur et l'API ; Alice (a1) reçoit ce qu'un robinet crée.
insert into auth.users (id, email) values ('00000000-0000-4000-8000-00000000138a', 'alice-1384@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values
  ('00000000-0000-7000-8000-0000000013a1', '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-00000000138a', 'Alcméonides', '{}');
insert into game.accounts (id, world_id, kind, house_id) values
  ('00000000-0000-7000-8000-0000000013aa', '01900000-0000-7000-8000-000000000001', 'house', '00000000-0000-7000-8000-0000000013a1');

-- Compte par nom : `alice`, `purse` (bourse des PNJ de Kallistè) ou clé d'un compte système du monde.
create function pg_temp.acc(name text) returns uuid language sql as $$
  select case
    when name = 'alice' then '00000000-0000-7000-8000-0000000013aa'::uuid
    when name = 'purse' then (select account_id from game.npc_purses() where city_id = '01900000-0000-7000-8000-000000000101')
    else (select id from game.accounts where world_id = '01900000-0000-7000-8000-000000000001' and system_key = name)
  end
$$;
-- Écriture `kind` sous le service : `-amount` du compte `debited`, `amount` au compte `credited` ; méta de toutes les
-- natures essayées (cité, jour, maison). Les contrôles différés ne sont pas validés : seule l'insertion est essayée.
create function pg_temp.write(kind text, debited text, credited text, amount bigint = 1, day integer = 1) returns uuid
language plpgsql as $$
declare
  debit uuid := pg_temp.acc(debited);
  credit uuid := pg_temp.acc(credited);
  entry uuid;
begin
  perform set_config('role', 'oikos_service', true);
  insert into game.ledger_entries (world_id, kind, meta) values ('01900000-0000-7000-8000-000000000001', kind,
    jsonb_build_object('cityId', '01900000-0000-7000-8000-000000000101', 'gameDay', day, 'houseId', '00000000-0000-7000-8000-0000000013a1'))
    returning id into entry;
  insert into game.ledger_lines (entry_id, account_id, amount) values (entry, debit, -amount), (entry, credit, amount);
  perform set_config('role', 'none', true);
  return entry;
end $$;
-- Vrai si le service débite le robinet `faucet` dans une écriture `kind` ; l'essai est toujours annulé.
create function pg_temp.debits(faucet text, kind text) returns boolean language plpgsql as $$
begin
  begin
    perform pg_temp.write(kind, faucet, 'alice');
    raise exception 'admitted' using errcode = 'P1384';
  exception
    when sqlstate 'P1384' then perform set_config('role', 'none', true); return true;
    when check_violation then
      perform set_config('role', 'none', true);
      if sqlerrm not like 'faucet % is debited only by entries of kind %' then raise; end if;
      return false;
  end;
end $$;

-- Le contrôle part avant l'insertion de chaque ligne, après la garde d'une écriture close : rien ne le diffère.
select results_eq(
  $$select tgname::text collate "default", tgdeferrable, (tgtype & 2) = 2 from pg_trigger
    where tgrelid = 'game.ledger_lines'::regclass and tgfoid = 'game.check_faucet_debit'::regproc$$,
  $$values ('ledger_lines_paid_by_faucet', false, true)$$,
  'la garde des robinets part avant chaque insertion, sans report possible');

-- La garde reconnaît un robinet à sa clé : seul un compte dont la clé commence par `faucet_` peut devenir débiteur, donc
-- créer de la monnaie (contrainte du catalogue, migration 13 ; contrainte `accounts_owner` pour les autres comptes).
select ok(exists (select 1 from pg_constraint where conrelid = 'game.system_account_kinds'::regclass
    and conname = 'system_account_kinds_faucets_only_go_negative'), 'le catalogue lie « peut devenir débiteur » à la clé faucet_');
select is((select count(*) from game.accounts where allow_negative and not (kind = 'system' and system_key like 'faucet\_%')),
  0::bigint, 'tout compte qui peut devenir débiteur est un robinet, reconnu par la garde');

-- La liste fermée, pour chaque robinet du catalogue : un robinet ajouté sans nature fait échouer ce test.
select results_eq(
  $$select key from game.system_account_kinds where key like 'faucet\_%' order by key$$,
  $$values ('faucet_games_rewards'), ('faucet_good_buyback'), ('faucet_merchant_purchases'), ('faucet_npc_house_grant'),
    ('faucet_npc_public_income'), ('faucet_npc_purchases'), ('faucet_rewards'), ('faucet_starting_grant'), ('faucet_temple_loans')$$,
  'les robinets du catalogue sont ceux de la liste ci-dessous');
select results_eq(
  $$select f.key, k.kind from game.system_account_kinds f
      cross join unnest(array['admin.good_buyback', 'games.reward', 'house.starting_grant', 'loan.temple_disburse',
        'merchant.trade', 'npc.public_income', 'npc_house.grant', 'npc.purchase', 'market.escrow_release', 'loan.repay',
        'test.fund']) k (kind)
    where f.key like 'faucet\_%' and pg_temp.debits(f.key, k.kind)
    order by 1, 2$$,
  $$values ('faucet_games_rewards', 'games.reward'), ('faucet_good_buyback', 'admin.good_buyback'),
    ('faucet_merchant_purchases', 'merchant.trade'), ('faucet_npc_house_grant', 'npc_house.grant'),
    ('faucet_npc_public_income', 'npc.public_income'), ('faucet_starting_grant', 'house.starting_grant'),
    ('faucet_temple_loans', 'loan.temple_disburse')$$,
  'chaque robinet n''est débité que par la nature de sa mécanique, aucun par une autre');

-- Le cas relevé pendant #1096 : une écriture libre, ou un achat des PNJ, ne crée plus de monnaie.
select throws_ok($$select pg_temp.write('npc.purchase', 'faucet_npc_purchases', 'alice', 500)$$, '23514',
  'faucet faucet_npc_purchases is debited only by entries of kind none, not npc.purchase',
  'le robinet des achats des PNJ, retiré, ne paie plus rien, pas même un achat des PNJ');
select throws_ok($$select pg_temp.write('test.fund', 'faucet_rewards', 'alice', 500)$$, '23514',
  'faucet faucet_rewards is debited only by entries of kind none, not test.fund',
  'le robinet des récompenses, sans mécanique, non plus');
select throws_ok($$select pg_temp.write('npc.purchase', 'faucet_npc_public_income', 'alice', 500)$$, '23514',
  'faucet faucet_npc_public_income is debited only by entries of kind npc.public_income, not npc.purchase',
  'un robinet en service ne paie pas hors de sa mécanique');
select is((select balance from game.accounts where id = pg_temp.acc('alice')), 0::bigint, 'Alice n''a rien reçu');

-- Une ligne ajoutée après un contrôle forcé, à une écriture déjà contrôlée, passe par la garde comme les autres.
create function pg_temp.late(kind text, debited text, credited text, faucet text) returns void language plpgsql as $$
declare
  entry uuid := pg_temp.write(kind, debited, credited, 100, 2);
  added uuid := pg_temp.acc(faucet);
begin
  set constraints all immediate;
  perform set_config('role', 'oikos_service', true);
  insert into game.ledger_lines (entry_id, account_id, amount) values (entry, added, -7), (entry, pg_temp.acc('alice'), 7);
  perform set_config('role', 'none', true);
end $$;
grant execute on function pg_temp.acc(text) to oikos_service;
select lives_ok($$select pg_temp.write('npc.public_income', 'faucet_npc_public_income', 'purse', 100, 3);
  set constraints all immediate; set constraints all deferred$$, 'le revenu public, de son robinet à sa bourse, passe');
select throws_ok($$select pg_temp.late('npc.public_income', 'faucet_npc_public_income', 'purse', 'faucet_starting_grant')$$,
  '23514', 'faucet faucet_starting_grant is debited only by entries of kind house.starting_grant, not npc.public_income',
  'un robinet ajouté après le contrôle forcé du revenu public est refusé');
select throws_ok($$select pg_temp.late('house.starting_grant', 'faucet_starting_grant', 'alice', 'faucet_npc_purchases')$$,
  '23514', 'faucet faucet_npc_purchases is debited only by entries of kind none, not house.starting_grant',
  'comme le robinet retiré, ajouté à une dotation déjà contrôlée');

-- Un robinet ajouté au catalogue n'est débité par aucune nature tant qu'une migration ne lui en donne pas.
insert into game.system_account_kinds (key, allow_negative) values ('faucet_test_1384', true);
select throws_ok($$select pg_temp.write('house.starting_grant', 'faucet_test_1384', 'alice')$$, '23514',
  'faucet faucet_test_1384 is debited only by entries of kind none, not house.starting_grant',
  'un robinet nouveau, sans nature, est fermé');

-- Hors de la garde : le crédit d'un robinet (un remboursement ne crée rien) et le propriétaire, qui peut retirer le
-- déclencheur (migrations, jeux d'essai).
select lives_ok($$select pg_temp.write('house.starting_grant', 'faucet_starting_grant', 'alice', 50);
  select pg_temp.write('test.refund', 'alice', 'faucet_rewards', 50)$$, 'rendre à un robinet reste possible');
select lives_ok($$with e as (insert into game.ledger_entries (world_id, kind) values ('01900000-0000-7000-8000-000000000001', 'test.fund')
    returning id)
  insert into game.ledger_lines (entry_id, account_id, amount) select e.id, a, m from e,
    (values (pg_temp.acc('faucet_rewards'), -5::bigint), (pg_temp.acc('alice'), 5::bigint)) v (a, m)$$,
  'le propriétaire de la table n''y est pas soumis');

select * from finish();
rollback;
