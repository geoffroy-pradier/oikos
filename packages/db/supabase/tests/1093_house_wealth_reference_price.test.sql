begin;
select plan(8);

-- Fortune au prix de référence (#1093) : Alice a 100 blés (prix observé 8), 5 olives, 3 sels et 2 laines à Kallistè.
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000001093aa', 'reference-alice@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values
  ('00000000-0000-7000-8000-0000001093a1', '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-0000001093aa', 'Alcméonides', '{}');
insert into game.accounts (world_id, kind, house_id) values
  ('01900000-0000-7000-8000-000000000001', 'house', '00000000-0000-7000-8000-0000001093a1');
insert into game.inventories (id, world_id, house_id, city_id, good_id)
select ('00000000-0000-7000-8000-0000001093c' || n)::uuid, '01900000-0000-7000-8000-000000000001',
       '00000000-0000-7000-8000-0000001093a1', '01900000-0000-7000-8000-000000000101', good
from (values (1, 'wheat'), (2, 'olives'), (3, 'salt'), (4, 'wool')) s (n, good);
insert into game.stock_ledger (world_id, good_id, quantity, from_system, to_inventory_id, kind)
select '01900000-0000-7000-8000-000000000001', i.good_id, q, 'production', i.id, 'test'
from game.inventories i join (values ('wheat', 100), ('olives', 5), ('salt', 3), ('wool', 2)) s (good, q) on s.good = i.good_id
where i.house_id = '00000000-0000-7000-8000-0000001093a1';
delete from game.observed_prices where world_id = '01900000-0000-7000-8000-000000000001';
insert into game.observed_prices (world_id, city_id, good_id, price, volume, window_seconds, observed_at) values
  ('01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000101', 'wheat', 8, 20, 86400, now());

create function pg_temp.activate(goods text) returns void language sql as $$
  with v as (insert into config.versions (payload) values (jsonb_build_object('goods', goods::jsonb)) returning id)
  insert into config.activations (version_id, activate_at) select id, now() from v;
$$;
create function pg_temp.alice() returns text language plpgsql as $$
declare r text;
begin
  perform set_config('role', 'oikos_service', true);
  select concat_ws(':', stock_value, unpriced_stocks, wealth) into r
  from game.house_wealth('01900000-0000-7000-8000-000000000001') where house_id = '00000000-0000-7000-8000-0000001093a1';
  perform set_config('role', 'none', true);
  return r;
end $$;

-- Catalogue : blé 6, olives 9, sel 7 ; la laine n'y est pas, son stock n'a pas de prix et ne vaut rien.
select pg_temp.activate('[{"id": "wheat", "referencePriceOboles": 6}, {"id": "olives", "referencePriceOboles": 9},
  {"id": "salt", "referencePriceOboles": 7}]');
select is(pg_temp.alice(), '666:1:666', 'stocks au prix de référence (100 × 6 + 5 × 9 + 3 × 7), laine hors catalogue sans prix');

-- Un échange d'une unité à 2 000 fixe le prix observé du blé à 1 004 (ou à 1 en sens inverse) : la fortune n'en bouge pas.
update game.observed_prices set price = 1004 where world_id = '01900000-0000-7000-8000-000000000001' and good_id = 'wheat';
select is(pg_temp.alice(), '666:1:666', 'un prix observé poussé vers le haut ne change pas la fortune');
update game.observed_prices set price = 1 where world_id = '01900000-0000-7000-8000-000000000001' and good_id = 'wheat';
select is(pg_temp.alice(), '666:1:666', 'un prix observé poussé vers le bas ne change pas la fortune');
delete from game.observed_prices where world_id = '01900000-0000-7000-8000-000000000001';
select is(pg_temp.alice(), '666:1:666', 'un marché sans prix observé ne change pas la fortune');

-- Une nouvelle version en vigueur la change : c'est la configuration en vigueur qui compte, pas la première.
select pg_temp.activate('[{"id": "wheat", "referencePriceOboles": 10}, {"id": "olives", "referencePriceOboles": 9},
  {"id": "salt", "referencePriceOboles": 7}, {"id": "wool", "referencePriceOboles": 14}]');
select is(pg_temp.alice(), '1094:0:1094', 'la version en vigueur, laine comprise : 1 000 + 45 + 21 + 28');
-- Une version publiée sans activation, puis une version activée demain : ni l'une ni l'autre n'est en vigueur.
insert into config.versions (payload) values ('{"goods": [{"id": "wheat", "referencePriceOboles": 99}]}');
with v as (insert into config.versions (payload) values ('{"goods": [{"id": "wheat", "referencePriceOboles": 77}]}') returning id)
insert into config.activations (version_id, activate_at) select id, now() + interval '1 day' from v;
select is(pg_temp.alice(), '1094:0:1094', 'ni la dernière version publiée, ni une version activée demain : la version en vigueur');

-- Un prix illisible (texte, fraction, nul) laisse le bien sans prix, aucun n'est inventé ; un bien répété prend le
-- premier élément, comme `referencePrice` de la configuration.
select pg_temp.activate('[{"id": "wheat", "referencePriceOboles": 6}, {"id": "wheat", "referencePriceOboles": 50},
  {"id": "olives", "referencePriceOboles": "9"}, {"id": "salt", "referencePriceOboles": 7.5}, {"id": "wool", "referencePriceOboles": 0}]');
select is(pg_temp.alice(), '600:3:600', 'blé au premier prix ; olives, sel et laine sans prix lisible');

-- Une version sans catalogue : aucun stock n'a de prix.
select pg_temp.activate('null');
select is(pg_temp.alice(), '0:4:0', 'sans catalogue en vigueur, aucun stock n''a de prix');

select * from finish();
rollback;
