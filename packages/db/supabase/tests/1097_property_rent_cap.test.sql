begin;
select plan(14);

-- Jeu d'essai : un monde, sa cité, Alice et Bob. Configuration en vigueur : une maison de ville coûte 3 333 oboles, le
-- loyer quotidien est plafonné à 100 points de base du prix (33,33 : 33 oboles). Alice possède une maison de ville
-- (p1), une seconde (p2) et un bien d'une taille absente de la configuration (p3). Offres et baux sont posés sous le
-- rôle de service, comme par l'API.
insert into config.versions (id, payload) values
  ('00000000-0000-7000-8000-0000001097c1',
   '{"properties": {"sizes": [{"id": "townhouse", "purchasePriceOboles": 3333}], "maxDailyRentBps": 100}}'),
  ('00000000-0000-7000-8000-0000001097c2', '{"properties": {"sizes": [{"id": "townhouse", "purchasePriceOboles": 3333}]}}');
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-0000001097c1', now());
insert into game.worlds (id, slug, name) values ('01900000-0000-7000-8000-0000001097f0', 'loyers', 'Loyers');
insert into game.cities (id, world_id, slug, name) values
  ('01900000-0000-7000-8000-0000001097f1', '01900000-0000-7000-8000-0000001097f0', 'kalliste', 'Kallistè');
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000001097aa', 'loyers-alice@example.test'),
  ('00000000-0000-4000-8000-0000001097ab', 'loyers-bob@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values
  ('00000000-0000-7000-8000-0000001097a1', '01900000-0000-7000-8000-0000001097f0', '00000000-0000-4000-8000-0000001097aa', 'Alcméonides', '{}'),
  ('00000000-0000-7000-8000-0000001097b1', '01900000-0000-7000-8000-0000001097f0', '00000000-0000-4000-8000-0000001097ab', 'Philaïdes', '{}');
insert into game.properties (id, world_id, city_id, size_id, lot) values
  ('00000000-0000-7000-8000-000000109701', '01900000-0000-7000-8000-0000001097f0', '01900000-0000-7000-8000-0000001097f1', 'townhouse', 1),
  ('00000000-0000-7000-8000-000000109702', '01900000-0000-7000-8000-0000001097f0', '01900000-0000-7000-8000-0000001097f1', 'townhouse', 2),
  ('00000000-0000-7000-8000-000000109703', '01900000-0000-7000-8000-0000001097f0', '01900000-0000-7000-8000-0000001097f1', 'villa', 1);
set constraints all immediate;
alter table game.properties disable trigger properties_guard;
update game.properties set owner_house_id = '00000000-0000-7000-8000-0000001097a1', acquired_at = now()
  where world_id = '01900000-0000-7000-8000-0000001097f0';
alter table game.properties enable trigger properties_guard;
set constraints all deferred;

create function pg_temp.svc(statement text) returns text language sql as $$
  select format('select set_config(''role'', ''oikos_service'', true); %s; select set_config(''role'', ''none'', true)', statement)
$$;
create function pg_temp.offer(property integer, kind text, price bigint) returns text language sql as $$
  select format('insert into game.property_listings (world_id, property_id, house_id, kind, price_oboles) values (%L, %L, %L, %L, %s)',
    '01900000-0000-7000-8000-0000001097f0', '00000000-0000-7000-8000-00000010970' || property, '00000000-0000-7000-8000-0000001097a1',
    kind, price) $$;
create function pg_temp.lease(property integer, rent bigint) returns text language sql as $$
  select format('insert into game.leases (world_id, property_id, listing_id, landlord_house_id, tenant_house_id, rent_oboles) values (%L, %L, '
    || '(select id from game.property_listings where property_id = %2$L and closed_at is null), %L, %L, %s); '
    || 'update game.property_listings set outcome = ''leased'' where property_id = %2$L and closed_at is null',
    '01900000-0000-7000-8000-0000001097f0', '00000000-0000-7000-8000-00000010970' || property, '00000000-0000-7000-8000-0000001097a1',
    '00000000-0000-7000-8000-0000001097b1', rent) $$;
-- La contrainte nommée par le refus d'une instruction, que l'API traduit en `RENT_TOO_HIGH`.
create function pg_temp.refused_by(statement text) returns text language plpgsql as $$
declare
  name text;
begin
  execute statement;
  return null;
exception when check_violation then
  get stacked diagnostics name = constraint_name;
  perform set_config('role', 'none', true);
  return name;
end $$;

-- Offres de location : jusqu'au plafond, arrondi à l'obole inférieure.
select throws_ok(pg_temp.svc(pg_temp.offer(1, 'lease', 34)), '23514', 'a daily rent is at most 33 oboles for this property',
  'une obole au-dessus du plafond : refusée');
select is(pg_temp.refused_by(pg_temp.svc(pg_temp.offer(1, 'lease', 1000000000))), 'property_listings_rent_cap',
  'un loyer d''un milliard d''oboles par jour : refusé, contrainte nommée');
select lives_ok(pg_temp.svc(pg_temp.offer(1, 'lease', 33)), 'au plafond : acceptée');
select lives_ok(pg_temp.svc(pg_temp.offer(2, 'sale', 1000000)), 'une offre de vente n''est pas plafonnée');
select throws_ok(pg_temp.svc(pg_temp.offer(3, 'lease', 1)), '23514', 'a daily rent is at most 0 oboles for this property',
  'une taille absente de la configuration ne se loue pas');
select throws_ok(pg_temp.offer(1, 'lease', 34), '23514', null, 'pas même par le propriétaire de la base');

-- Baux : une offre d'avant le plafond (posée ici déclencheur levé) qui le dépasse ne se loue plus.
select lives_ok(pg_temp.svc(pg_temp.lease(1, 33)), 'Bob loue au plafond');
update game.property_listings set outcome = 'withdrawn' where property_id = '00000000-0000-7000-8000-000000109702' and closed_at is null;
alter table game.property_listings disable trigger property_listings_rent_cap;
select lives_ok(pg_temp.svc(pg_temp.offer(2, 'lease', 50)), 'une offre posée sans plafond, à 50 oboles');
alter table game.property_listings enable trigger property_listings_rent_cap;
select throws_ok(pg_temp.svc(pg_temp.lease(2, 50)), '23514', 'a daily rent is at most 33 oboles for this property',
  'ne se loue plus sous le plafond');
select is(pg_temp.refused_by(pg_temp.svc(pg_temp.lease(2, 50))), 'leases_rent_cap', 'contrainte nommée');

-- Une version en vigueur sans plafond ne borne rien.
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-0000001097c2', now());
select lives_ok(pg_temp.svc(pg_temp.lease(2, 50)), 'sans plafond en vigueur, l''offre se loue');

-- La fonction : ni le service ni un joueur ne l'exécutent ; un déclencheur avant chaque offre de location et chaque bail.
select ok(not has_function_privilege('oikos_service', 'game.check_rent_cap()', 'execute')
  and not has_function_privilege('authenticated', 'game.check_rent_cap()', 'execute')
  and not has_function_privilege('anon', 'game.check_rent_cap()', 'execute'), 'personne n''exécute la garde');
select is((select string_agg(tgrelid::regclass || '.' || tgname, ' ' order by tgname) from pg_trigger
           where tgfoid = 'game.check_rent_cap()'::regprocedure and tgtype & 2 = 2 and tgtype & 4 = 4),
  'game.leases.leases_rent_cap game.property_listings.property_listings_rent_cap', 'avant chaque insertion');
select throws_ok('select game.check_rent_cap()', '0A000', null, 'elle ne s''appelle pas hors d''un déclencheur');

select * from finish();
rollback;
