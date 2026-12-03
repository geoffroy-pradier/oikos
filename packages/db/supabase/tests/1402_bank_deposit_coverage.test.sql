begin;
select plan(17);

-- Couverture d'une banque, lue par ses seuls déposants (migration 6610 ; ticket 1402) : le coffre rapporté aux dépôts
-- dus, en points de base, arrondie à l'inférieur, bornée à 100 %. Jeu d'essai : Alice (a) tient la banque, 1 000 de
-- capital ; Bob (b) y dépose 3 000 ; Chloé (c) y dépose puis retire tout ; Damon (d) ne dépose nulle part. Dans un autre
-- monde, Eudore (e) dépose 300 chez Phédon (f). Les écritures sont du propriétaire, que la garde des fonds propres ne
-- tient pas : vider le coffre en son nom est un raccourci de jeu d'essai qui simule une perte (un prêt saisi sans
-- valeur), le service ne le pouvant plus.
insert into game.worlds (id, slug, name) values
  ('01900000-0000-7000-8000-0000000014e0', 'couverture-1402', 'Couverture'),
  ('01900000-0000-7000-8000-0000000014e9', 'ailleurs-1402', 'Ailleurs');
insert into game.cities (id, world_id, slug, name) values
  ('01900000-0000-7000-8000-0000000014d1', '01900000-0000-7000-8000-0000000014e0', 'k1402', 'Kallistè'),
  ('01900000-0000-7000-8000-0000000014d9', '01900000-0000-7000-8000-0000000014e9', 'd1402', 'Delphis');
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000014c' || n)::uuid, 'coverage-1402-' || n || '@example.test'
from unnest(array['a', 'b', 'c', 'd', 'e', 'f']) n;
insert into game.houses (id, world_id, user_id, name, blazon)
select ('00000000-0000-7000-8000-0000000014' || n || '3')::uuid, ('01900000-0000-7000-8000-0000000014' || w)::uuid,
       ('00000000-0000-4000-8000-0000000014c' || n)::uuid, name, '{}'
from (values ('a', 'Alcméonides', 'e0'), ('b', 'Philaïdes', 'e0'), ('c', 'Kerykes', 'e0'), ('d', 'Eumolpides', 'e0'),
             ('e', 'Eudorides', 'e9'), ('f', 'Phédonides', 'e9')) h (n, name, w);
insert into game.citizenships (house_id, city_id)
select id, case when world_id = '01900000-0000-7000-8000-0000000014e0' then '01900000-0000-7000-8000-0000000014d1'::uuid
                else '01900000-0000-7000-8000-0000000014d9'::uuid end
from game.houses where id::text like '00000000-0000-7000-8000-0000000014_3';
insert into game.accounts (world_id, kind, house_id)
select world_id, 'house', id from game.houses where id::text like '00000000-0000-7000-8000-0000000014_3';

create function pg_temp.house(n text) returns uuid language sql as $$
  select ('00000000-0000-7000-8000-0000000014' || n || '3')::uuid
$$;
create function pg_temp.treasury(n text) returns uuid language sql as $$
  select id from game.accounts where kind = 'house' and house_id = pg_temp.house(n)
$$;
create function pg_temp.bank(banker text) returns uuid language sql as $$
  select id from game.banks where house_id = pg_temp.house(banker)
$$;
create function pg_temp.vault(banker text) returns uuid language sql as $$
  select id from game.accounts where bank_id = pg_temp.bank(banker)
$$;
-- Écriture du propriétaire : `kind`, nommant la banque `bank`, de `amount` oboles du compte `src` au compte `dst`.
create function pg_temp.post(world uuid, kind text, bank uuid, src uuid, dst uuid, amount bigint) returns uuid
language plpgsql as $$
declare entry uuid;
begin
  insert into game.ledger_entries (world_id, kind, meta) values (world, kind, jsonb_build_object('bankId', bank))
  returning id into entry;
  insert into game.ledger_lines (entry_id, account_id, amount) values (entry, dst, amount), (entry, src, -amount);
  return entry;
end $$;
-- Dépôt (positif) ou retrait (négatif) de `n` dans la banque de `banker`, comme l'écrit la commande.
create function pg_temp.move(n text, banker text, amount bigint) returns void language plpgsql as $$
declare
  world uuid := (select world_id from game.houses where id = pg_temp.house(n));
  bank uuid := pg_temp.bank(banker);
  deposit uuid;
  entry uuid;
begin
  insert into game.bank_deposits (world_id, bank_id, house_id) values (world, bank, pg_temp.house(n)) on conflict do nothing;
  select id into deposit from game.bank_deposits where bank_id = bank and house_id = pg_temp.house(n);
  if amount > 0 then
    entry := pg_temp.post(world, 'bank.deposit', bank, pg_temp.treasury(n), pg_temp.vault(banker), amount);
  else
    entry := pg_temp.post(world, 'bank.withdraw', bank, pg_temp.vault(banker), pg_temp.treasury(n), -amount);
  end if;
  insert into game.bank_deposit_movements (world_id, deposit_id, bank_id, house_id, kind, amount, ledger_entry_id)
  values (world, deposit, bank, pg_temp.house(n), case when amount > 0 then 'deposit' else 'withdraw' end, abs(amount), entry);
end $$;
-- Le coffre de la banque d'Alice perd `amount` oboles vers sa trésorerie, au nom du propriétaire.
create function pg_temp.drain(amount bigint) returns void language sql as $$
  select pg_temp.post('01900000-0000-7000-8000-0000000014e0', 'bank.capital_out', pg_temp.bank('a'), pg_temp.vault('a'),
    pg_temp.treasury('a'), amount)
$$;
-- Couverture lue par `n` : celle de `my_deposits` pour chacun de ses dépôts (banque : couverture), puis la fonction.
create function pg_temp.read(n text) returns text language plpgsql as $$
declare seen text;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', '00000000-0000-4000-8000-0000000014c' || n, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select coalesce(string_agg(bank_name || ':' || coalesce(coverage_bps::text, '-'), ' ' order by bank_name), 'rien')
    || ' / ' || coalesce((select string_agg(coverage_bps::text, ' ') from game.my_deposit_coverage()), 'rien')
    into seen from public.my_deposits;
  reset role;
  return seen;
end $$;
do $$
declare
  h record; bank uuid;
begin
  for h in select ho.id, ho.world_id, c.city_id, t.id as treasury,
                  (select id from game.accounts where world_id = ho.world_id and system_key = 'faucet_starting_grant') as faucet
           from game.houses ho join game.citizenships c on c.house_id = ho.id
           join game.accounts t on t.house_id = ho.id and t.kind = 'house'
           where ho.id::text like '00000000-0000-7000-8000-0000000014_3' loop
    perform pg_temp.post(h.world_id, 'house.starting_grant', null, h.faucet, h.treasury, 50000);
    continue when h.id not in (pg_temp.house('a'), pg_temp.house('f'));
    insert into game.banks (world_id, city_id, house_id, name, deposit_rate_bps, loan_rate_bps, charter_fee)
    values (h.world_id, h.city_id, h.id, case when h.id = pg_temp.house('a') then 'Trapeza Alkmaion' else 'Trapeza Phaidonos' end,
      500, 300, 0) returning id into bank;
    perform pg_temp.post(h.world_id, 'bank.capital_in', bank, h.treasury, (select id from game.accounts where bank_id = bank),
      1000);
  end loop;
end $$;
select pg_temp.move('b', 'a', 3000);
select pg_temp.move('c', 'a', 1000);
select pg_temp.move('c', 'a', -1000);
select pg_temp.move('e', 'f', 300);
set constraints all immediate;
set constraints all deferred;

-- 1. Bob lit la couverture de sa banque : 4 000 au coffre pour 3 000 dus, bornée à 100 %.
select is(pg_temp.read('b'), 'Trapeza Alkmaion:10000 / 10000', 'un coffre qui couvre tous les dépôts : 100 %, pas plus');
select pg_temp.drain(2001);
select is(pg_temp.read('b'), 'Trapeza Alkmaion:6663 / 6663',
  '1 999 au coffre pour 3 000 dus : 66,63 %, arrondis à l''inférieur, contre la banque');
select pg_temp.drain(1998);
select is(pg_temp.read('b'), 'Trapeza Alkmaion:3 / 3', 'une obole pour 3 000 dus : 0,03 %, jamais arrondie au-dessus');
select pg_temp.drain(1);
select is(pg_temp.read('b'), 'Trapeza Alkmaion:0 / 0', 'un coffre vide : couverture nulle, la ruée est perdue');
select pg_temp.post('01900000-0000-7000-8000-0000000014e0', 'bank.capital_in', pg_temp.bank('a'), pg_temp.treasury('a'),
  pg_temp.vault('a'), 1500);
select is(pg_temp.read('b'), 'Trapeza Alkmaion:5000 / 5000', 'le capital reversé relève la couverture');

-- 2. Seuls les déposants la lisent : ni un dépôt soldé, ni le banquier, ni une autre maison, ni un autre monde.
select is(pg_temp.read('c'), 'Trapeza Alkmaion:- / rien', 'Chloé, au dépôt soldé, lit son dépôt sans la couverture');
select is(pg_temp.read('a'), 'rien / rien', 'Alice, le banquier, ne la lit pas en déposant : elle lit son coffre (my_bank)');
select is(pg_temp.read('d'), 'rien / rien', 'Damon, qui ne dépose pas, ne lit rien');
select is(pg_temp.read('e'), 'Trapeza Phaidonos:10000 / 10000', 'Eudore lit la seule banque où il dépose, dans son monde');
select pg_temp.move('d', 'a', 600);
select is(pg_temp.read('d'), 'Trapeza Alkmaion:5833 / 5833', 'Damon dépose : il la lit, 2 100 au coffre pour 3 600 dus');
select is(pg_temp.read('b'), 'Trapeza Alkmaion:5833 / 5833', 'et Bob la lit de même, sans lire le dépôt de Damon');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-8000-0000000014cb", "role": "authenticated"}', true);
select is((select count(*)::integer from public.my_deposits), 1, 'Bob ne lit que son dépôt (règle par ligne)');
select throws_ok('select * from game.accounts where bank_id is not null', '42501', null, 'ni aucun coffre');
reset role;

-- 3. Droits : un visiteur anonyme et le service n'exécutent pas la fonction ; elle ne prend aucun argument à sonder.
set local role anon;
select throws_ok('select * from game.my_deposit_coverage()', '42501', null, 'un visiteur anonyme ne lit aucune couverture');
reset role;
select ok(not has_function_privilege('oikos_service', 'game.my_deposit_coverage()', 'execute'),
  'le service ne l''exécute pas');
select is(
  (select pronargs::integer || ':' || prosecdef::text from pg_proc where oid = 'game.my_deposit_coverage'::regproc),
  '0:true', 'sans argument, au nom du propriétaire');
select is(
  (select string_agg(column_name, ' ' order by ordinal_position) from information_schema.columns
   where table_schema = 'public' and table_name = 'my_deposits'),
  'id world_id bank_id bank_name city_id deposit_rate_bps house_id balance created_at coverage_bps',
  'my_deposits garde ses colonnes, la couverture en dernier : ni coffre, ni total des dépôts');

select * from finish();
rollback;
