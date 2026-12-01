begin;
select plan(25);

-- Contributions aux conflits (6.5, 5.5, #742), migration 1300. Un monde à lui : Kallistè (f1) déclare un embargo à Elaia
-- (f2) ; Halos (f3) est hors du conflit. Alice est citoyenne de Kallistè, Bruno métèque de Kallistè, Chloé citoyenne de
-- Halos, Dion citoyen d'Elaia ; chacun a 1 000 oboles, Alice 50 blés à Kallistè et 10 à Elaia. Le conflit est posé gardes
-- levées ; la base écrit ses camps. Chaque contribution est écrite sous le rôle de service, comme par l'API, puis les
-- contrôles différés sont joués aussitôt.
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-00000742c100', '{}');
insert into game.worlds (id, slug, name) values ('01900000-0000-7000-8000-0000007421f0', 'contributions', 'Contributions');
insert into game.cities (id, world_id, slug, name)
select ('01900000-0000-7000-8000-0000007421f' || n)::uuid, '01900000-0000-7000-8000-0000007421f0', s, s
from (values ('1', 'kalliste'), ('2', 'elaia'), ('3', 'halos')) c (n, s);
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000007421a' || n)::uuid, 'contributions-' || n || '@example.test' from generate_series(1, 4) n;
insert into game.houses (id, world_id, user_id, name, blazon)
select ('00000000-0000-7000-8000-0000007421a' || n)::uuid, '01900000-0000-7000-8000-0000007421f0',
  ('00000000-0000-4000-8000-0000007421a' || n)::uuid, name, '{}'
from (values (1, 'Alcméonides'), (2, 'Bouzyges'), (3, 'Céphalides'), (4, 'Dionysides')) h (n, name);
insert into game.citizenships (house_id, city_id)
select ('00000000-0000-7000-8000-0000007421a' || n)::uuid, ('01900000-0000-7000-8000-0000007421f' || c)::uuid
from (values (1, 1), (2, 1), (3, 3), (4, 2)) z (n, c);
alter table game.citizenships disable trigger citizenships_guard;
update game.citizenships set status = 'citizen' where house_id::text ~ '0000007421a[134]$';
alter table game.citizenships enable trigger citizenships_guard;
insert into game.accounts (id, world_id, kind, house_id)
select ('00000000-0000-7000-8000-0000007421b' || n)::uuid, '01900000-0000-7000-8000-0000007421f0', 'house',
  ('00000000-0000-7000-8000-0000007421a' || n)::uuid from generate_series(1, 4) n;
with entry as (insert into game.ledger_entries (world_id, kind) values ('01900000-0000-7000-8000-0000007421f0', 'test.seed') returning id)
insert into game.ledger_lines (entry_id, account_id, amount)
select entry.id, a.id, case when a.kind = 'house' then 1000 else -4000 end from entry, game.accounts a
where a.world_id = '01900000-0000-7000-8000-0000007421f0' and (a.kind = 'house' or a.system_key = 'faucet_starting_grant');
insert into game.inventories (id, world_id, house_id, city_id, good_id) values
  ('00000000-0000-7000-8000-0000007421c1', '01900000-0000-7000-8000-0000007421f0', '00000000-0000-7000-8000-0000007421a1', '01900000-0000-7000-8000-0000007421f1', 'wheat'),
  ('00000000-0000-7000-8000-0000007421c2', '01900000-0000-7000-8000-0000007421f0', '00000000-0000-7000-8000-0000007421a1', '01900000-0000-7000-8000-0000007421f2', 'wheat');
insert into game.stock_ledger (world_id, good_id, quantity, from_system, to_inventory_id, kind)
select '01900000-0000-7000-8000-0000007421f0', 'wheat', q, 'production', i, 'test'
from (values ('00000000-0000-7000-8000-0000007421c1'::uuid, 50), ('00000000-0000-7000-8000-0000007421c2', 10)) s (i, q);
alter table game.elections disable trigger elections_guard; alter table game.offices disable trigger offices_guard;
alter table game.decrees disable trigger decrees_guard; alter table game.conflicts disable trigger conflicts_guard;
insert into game.elections (id, world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at, tallied_at)
values (md5('office-7421')::uuid, '01900000-0000-7000-8000-0000007421f0', '01900000-0000-7000-8000-0000007421f1', 'archon',
  now() - interval '8 days', now() - interval '4 days', now() - interval '1 day', now() + interval '27 days', now());
insert into game.offices (id, world_id, city_id, office, house_id, election_id, starts_at, ends_at)
select id, world_id, city_id, office, '00000000-0000-7000-8000-0000007421a1', id, voting_closes_at, term_ends_at
from game.elections where id = md5('office-7421')::uuid;
insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at, voting_closes_at,
  quorum_bps, status, tallied_at, electorate, votes_for, votes_against)
values (md5('decree-7421')::uuid, '01900000-0000-7000-8000-0000007421f0', '01900000-0000-7000-8000-0000007421f1', 'conflict_declare',
  '{"kind": "embargo", "targetCityId": "01900000-0000-7000-8000-0000007421f2"}', md5('office-7421')::uuid,
  '00000000-0000-7000-8000-0000007421a1', now() - interval '6 days', now() - interval '4 days', 0, 'adopted', now() - interval '4 days', 0, 0, 0);
insert into game.conflicts (id, world_id, kind, declaration_decree_id, declaring_city_id, target_city_id, effect_bps, start_day, end_day)
values ('00000000-0000-7000-8000-0000007421e1', '01900000-0000-7000-8000-0000007421f0', 'embargo', md5('decree-7421')::uuid,
  '01900000-0000-7000-8000-0000007421f1', '01900000-0000-7000-8000-0000007421f2', 2500, 100, 107);
alter table game.elections enable trigger elections_guard; alter table game.offices enable trigger offices_guard;
alter table game.decrees enable trigger decrees_guard; alter table game.conflicts enable trigger conflicts_guard;

create function pg_temp.as_service(statement text) returns void language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  execute statement;
  perform set_config('role', 'none', true);
end $$;
-- Le corps donné, sous le rôle de service, dans un bloc où `e` est l'écriture et `c` la contribution, puis les contrôles
-- différés ; à passer à `throws_ok` ou `lives_ok`, qui annulent un échec.
create function pg_temp.svc(body text) returns text language sql as $$
  select 'select pg_temp.as_service(' || quote_literal('do $d$ declare e uuid; c uuid; begin ' || body
    || ' set constraints all immediate; set constraints all deferred; end $d$') || ')'
$$;
-- Écriture `kind` : `amount` oboles de la trésorerie de la maison `house` vers `sink`, `paid` arrivées.
create function pg_temp.pay(amount integer, house integer default 1, sink text default 'sink_conflict_contributions',
  kind text default 'conflict.contribution', paid integer default null) returns text language sql as $$
  select format($s$insert into game.ledger_entries (world_id, kind) values ('01900000-0000-7000-8000-0000007421f0', %L)
      returning id into e;
    insert into game.ledger_lines (entry_id, account_id, amount) values
      (e, %L, %s), (e, (select id from game.accounts where world_id = '01900000-0000-7000-8000-0000007421f0' and system_key = %L), %s);$s$,
    kind, ('00000000-0000-7000-8000-0000007421b' || house)::uuid, -amount, sink, coalesce(paid, amount))
$$;
-- Contribution de la maison `house`, de sa cité `city`, au camp `side`.
create function pg_temp.give(oboles integer, supplies integer default 0, house integer default 1, city integer default 1,
  side text default 'declarer', galleys integer default 0, conflict text default '00000000-0000-7000-8000-0000007421e1')
returns text language sql as $$
  select format($s$insert into game.conflict_contributions (world_id, conflict_id, house_id, city_id, side, oboles,
      supplies_oboles, galleys_oboles, ledger_entry_id)
    values ('01900000-0000-7000-8000-0000007421f0', %L, %L, %L, %L, %s, %s, %s, e) returning id into c;$s$,
    conflict, ('00000000-0000-7000-8000-0000007421a' || house)::uuid, ('01900000-0000-7000-8000-0000007421f' || city)::uuid,
    side, oboles, supplies, galleys)
$$;
-- Vivres : `quantity` blés du stock `stock` vers `conflict_supplies`, rattachés à la contribution.
create function pg_temp.supply(quantity integer, stock text default 'c1', to_system text default 'conflict_supplies')
returns text language sql as $$
  select format($s$insert into game.stock_ledger (world_id, good_id, quantity, from_inventory_id, to_system, kind,
      conflict_contribution_id) values ('01900000-0000-7000-8000-0000007421f0', 'wheat', %s, %L, %L, 'conflict.contribution', c);$s$,
    quantity, ('00000000-0000-7000-8000-0000007421' || stock)::uuid, to_system)
$$;
create function pg_temp.balance(account text) returns bigint language sql as $$
  select balance from game.accounts where world_id = '01900000-0000-7000-8000-0000007421f0'
    and (system_key = account or id::text = '00000000-0000-7000-8000-0000007421b' || account)
$$;

-- Ce qui passe.
select lives_ok(pg_temp.svc(pg_temp.pay(100) || pg_temp.give(100)), 'Alice, citoyenne de Kallistè, verse 100 oboles à son camp');
select is((pg_temp.balance('1'), pg_temp.balance('sink_conflict_contributions')), (900::bigint, 100::bigint),
  'détruites : de sa trésorerie au puits des contributions');
select lives_ok(pg_temp.svc('e := null;' || pg_temp.give(0, 35) || pg_temp.supply(5)), 'puis 5 blés de son stock de Kallistè');
select is((select quantity from game.inventories where id = '00000000-0000-7000-8000-0000007421c1'), 45::bigint,
  'sortis de son stock vers l''extrémité des vivres');
select is((select string_agg(side || ':' || oboles || '+' || supplies_oboles || '=' || value_oboles, ' ' order by value_oboles)
   from game.conflict_contributions where conflict_id = '00000000-0000-7000-8000-0000007421e1'),
  'declarer:0+35=35 declarer:100+0=100', 'chaque contribution a sa valeur au score de son camp');
select lives_ok(pg_temp.svc(pg_temp.pay(10, 4) || pg_temp.give(10, 0, 4, 2, 'target')), 'Dion, d''Elaia, contribue au camp visé');

-- Qui contribue, et à quoi.
select throws_ok(pg_temp.svc(pg_temp.pay(10, 2) || pg_temp.give(10, 0, 2)), '23514', null,
  'Bruno, métèque de Kallistè, ne contribue pas');
select throws_ok(pg_temp.svc(pg_temp.pay(10, 3) || pg_temp.give(10, 0, 3, 3)), '23514', null,
  'Chloé, de Halos, hors du conflit, non plus');
select throws_ok(pg_temp.svc(pg_temp.pay(10, 3) || pg_temp.give(10, 0, 3, 1)), '23514', null,
  'ni au nom d''une cité dont elle n''est pas citoyenne');
select throws_ok(pg_temp.svc(pg_temp.pay(10) || pg_temp.give(10, 0, 1, 1, 'target')), '23514', null,
  'Alice ne contribue pas au camp adverse');
alter table game.conflicts disable trigger conflicts_end_guard;
update game.conflicts set ended_at = now(), ended_day = 101, outcome = 'expired' where id = '00000000-0000-7000-8000-0000007421e1';
select throws_ok(pg_temp.svc(pg_temp.pay(10) || pg_temp.give(10)), '23514', null, 'ni à un conflit fini');
update game.conflicts set ended_at = null, ended_day = null, outcome = null where id = '00000000-0000-7000-8000-0000007421e1';
alter table game.conflicts enable trigger conflicts_end_guard;

-- Monnaie.
select throws_ok(pg_temp.svc(pg_temp.pay(10, 1, 'sink_offerings') || pg_temp.give(10)), '23001', null,
  'les oboles vont au puits des contributions, pas à un autre');
select throws_ok(pg_temp.svc(pg_temp.pay(10) || pg_temp.give(9)), '23001', null, 'exactement les oboles comptées');
select throws_ok(pg_temp.svc(pg_temp.pay(10, 1, 'sink_conflict_contributions', 'temple.offering') || pg_temp.give(10)), '23001', null,
  'par une écriture de sa nature');
select throws_ok(pg_temp.svc(pg_temp.pay(10)), '23001', null, 'une écriture de contribution sans contribution est refusée');
select throws_ok(pg_temp.svc(pg_temp.pay(10) || pg_temp.give(10, 0, 1, 1, 'declarer', 50)), '23001', null,
  'aucune galère sans la migration 1310 : la valeur se limite à ce qui est versé');

-- Vivres.
select throws_ok(pg_temp.svc('e := null;' || pg_temp.give(0, 35)), '23001', null, 'des vivres comptés sont versés');
select throws_ok(pg_temp.svc(pg_temp.pay(10) || pg_temp.give(10) || pg_temp.supply(5)), '23001', null,
  'et des vivres versés sont comptés');
select throws_ok(pg_temp.svc('e := null;' || pg_temp.give(0, 35) || pg_temp.supply(5, 'c2')), '23001', null,
  'pris au stock de sa cité, pas d''une autre');
select throws_ok(pg_temp.svc('e := null;' || pg_temp.give(0, 35) || pg_temp.supply(5, 'c1', 'offering')), '23514', null,
  'vers l''extrémité des vivres seulement');
select throws_ok(pg_temp.svc($s$insert into game.stock_ledger (world_id, good_id, quantity, from_system, to_inventory_id, kind)
    values ('01900000-0000-7000-8000-0000007421f0', 'wheat', 1, 'conflict_supplies', '00000000-0000-7000-8000-0000007421c1', 'test');$s$),
  '23514', null, 'rien ne revient de l''extrémité des vivres');

-- Une contribution de la veille, posée gardes levées, ne reçoit plus de vivres.
alter table game.conflict_contributions disable trigger user;
insert into game.conflict_contributions (id, world_id, conflict_id, house_id, city_id, side, oboles, supplies_oboles, created_at)
values ('00000000-0000-7000-8000-0000007421d9', '01900000-0000-7000-8000-0000007421f0', '00000000-0000-7000-8000-0000007421e1',
  '00000000-0000-7000-8000-0000007421a1', '01900000-0000-7000-8000-0000007421f1', 'declarer', 0, 35, now() - interval '1 day'); alter table game.conflict_contributions enable trigger user;
select throws_ok(pg_temp.svc('c := ''00000000-0000-7000-8000-0000007421d9'';' || pg_temp.supply(5)), '23001', null,
  'le service n''ajoute pas de vivres à une contribution ancienne');
-- Immuable, et à chacun les siennes.
select throws_ok($$update game.conflict_contributions set oboles = 0$$, '23001', null, 'une contribution ne change plus');
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000007421a1", "role": "authenticated"}';
select is((select string_agg(value_oboles::text, ' ' order by value_oboles) from public.my_conflict_contributions),
  '35 35 100', 'Alice lit ses contributions, pas celles de Dion');
select throws_ok($$insert into game.conflict_contributions (world_id, conflict_id, house_id, city_id, side, oboles)
  values ('01900000-0000-7000-8000-0000007421f0', '00000000-0000-7000-8000-0000007421e1', '00000000-0000-7000-8000-0000007421a1',
  '01900000-0000-7000-8000-0000007421f1', 'declarer', 0)$$, '42501', null, 'et n''en écrit aucune elle-même');
reset role;

select * from finish();
rollback;
