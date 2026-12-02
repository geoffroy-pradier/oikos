begin;
select plan(38);

-- Don à la cité (#753) : deux mondes, une cité chacun. Alice et Bob ont une maison à Kallistè (monde un), Carole à
-- Érétrie (monde deux). Alice donne en signant, Bob anonymement ; seul le don d'Alice est d'abord payé.
insert into game.worlds (id, slug, name) values
  ('01900000-0000-7000-8000-0000000753e1', 'monde-un-753o', 'Monde un'),
  ('01900000-0000-7000-8000-0000000753e2', 'monde-deux-753o', 'Monde deux');
insert into game.cities (id, world_id, slug, name) values
  ('01900000-0000-7000-8000-0000000753d1', '01900000-0000-7000-8000-0000000753e1', 'kalliste-753o', 'Kallistè'),
  ('01900000-0000-7000-8000-0000000753d2', '01900000-0000-7000-8000-0000000753e2', 'eretria-753o', 'Érétrie');
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000753b' || n)::uuid, 'ornaments-753-' || n || '@example.test'
from unnest(array['a', 'b', 'c']) n;
insert into game.houses (id, world_id, user_id, name, blazon)
select ('00000000-0000-7000-8000-0000000753' || u || w)::uuid, ('01900000-0000-7000-8000-0000000753e' || w)::uuid,
       ('00000000-0000-4000-8000-0000000753b' || u)::uuid, name, '{}'
from (values ('a', '1', 'Alcméonides'), ('b', '1', 'Philaïdes'), ('c', '2', 'Cypsélides')) v (u, w, name);
insert into game.citizenships (house_id, city_id)
select id, ('01900000-0000-7000-8000-0000000753d' || right(world_id::text, 1))::uuid
from game.houses where world_id::text like '01900000-0000-7000-8000-0000000753e_';

create function pg_temp.as_user(who text, statement text) returns setof text language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', '00000000-0000-4000-8000-0000000753b' || who, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  return query execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.as_anon(statement text) returns setof text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  perform set_config('role', 'anon', true);
  return query execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.as_service(statement text) returns setof text language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  return query execute statement;
  perform set_config('role', 'none', true);
end $$;
-- Ouvre un don, ou réserve un ornement, au nom du service ; rend l'identifiant.
create function pg_temp.donate(who text, offer text, grants text[], cents int) returns setof text language sql as $$
  select * from pg_temp.as_service(format($s$insert into game.shop_orders (user_id, offer_id, price_cents, grants, provider)
    values (%L, %L, %s, %L, 'fake') returning id::text$s$, '00000000-0000-4000-8000-0000000753b' || who, offer, cents, grants))
$$;
create function pg_temp.donation_of(who text) returns uuid language sql as $$
  select id from game.shop_orders where offer_id = 'city_donation' and user_id = ('00000000-0000-4000-8000-0000000753b' || who)::uuid
$$;
create function pg_temp.pledge(who text, city text, ornament text, signed text) returns setof text language sql as $$
  select * from pg_temp.as_service(format($s$insert into game.city_ornaments (order_id, world_id, city_id, ornament, signed_by)
    select %L, world_id, id, %L, %L from game.cities where id = %L returning id::text$s$, pg_temp.donation_of(who), ornament,
    signed, '01900000-0000-7000-8000-0000000753d' || city))
$$;
create function pg_temp.game_values() returns text language sql as $$
  select (select count(*) from game.ledger_lines) || '/' || (select count(*) from game.stock_ledger) || '/'
    || (select coalesce(sum(balance), 0) from game.accounts) || '/' || (select coalesce(sum(quantity), 0) from game.inventories)
    || '/' || (select coalesce(sum(honor), 0) from game.honor) || '/' || (select coalesce(sum(charis), 0) from game.favor)
    || '/' || (select coalesce(sum(gauge), 0) from game.hubris)
$$;
create temporary table values_before as select pg_temp.game_values() as v;

-- Le don : une commande au montant libre, sans droit ; aucune autre offre n'est sans droit.
select lives_ok($$select * from pg_temp.donate('a', 'city_donation', '{}', 2500)$$, 'Alice ouvre un don de 25 €');
select lives_ok($$select * from pg_temp.donate('b', 'city_donation', '{}', 100)$$, 'Bob, un don de 1 €');
select throws_ok($$select * from pg_temp.donate('b', 'patron_month', '{}', 499)$$, '23514', null,
  'une autre offre sans droit est refusée');
select throws_ok($$select * from pg_temp.donate('b', 'city_donation', '{charis}', 100)$$, '23514', null,
  'un don n''accorde aucun droit hors de la liste');
select throws_ok($$select * from pg_temp.donate('b', 'city_donation', '{frame_laurel}', 100)$$, '23514', null,
  'ni aucun droit de la liste');
select throws_ok($$select * from pg_temp.as_service($s$insert into game.shop_orders (user_id, offer_id, price_cents, grants, duration_days, provider)
  values ('00000000-0000-4000-8000-0000000753bb', 'city_donation', 100, '{}', 30, 'fake') returning id::text$s$)$$,
  '23514', null, 'ni aucune durée');
select lives_ok($$select * from pg_temp.donate('c', 'frame_laurel', '{frame_laurel}', 200)$$,
  'une commande à droit reste admise');

-- La réservation : dans la cité de la maison du donateur, signée d'elle ou anonyme, une par don.
select throws_ok($$select * from pg_temp.pledge('a', '2', 'statue', null)$$, '23514', null, 'pas dans une cité d''un autre monde');
select throws_ok($$select * from pg_temp.pledge('a', '1', 'statue', '00000000-0000-7000-8000-0000000753b1')$$, '23514', null,
  'ni signée d''une autre maison');
select throws_ok($$select * from pg_temp.pledge('a', '1', 'colossus', null)$$, '23514', null, 'ni un ornement inconnu');
select lives_ok($$select * from pg_temp.pledge('a', '1', 'statue', '00000000-0000-7000-8000-0000000753a1')$$,
  'Alice réserve une statue à Kallistè, signée');
select throws_ok($$select * from pg_temp.pledge('a', '1', 'stele', null)$$, '23505', null, 'un seul ornement par don');
select lives_ok($$select * from pg_temp.pledge('b', '1', 'fountain', null)$$, 'Bob réserve une fontaine, anonyme');
select throws_ok($$select * from pg_temp.as_service(format($s$insert into game.city_ornaments (order_id, world_id, city_id, ornament)
  values (%L, '01900000-0000-7000-8000-0000000753e1', '01900000-0000-7000-8000-0000000753d1', 'stele') returning id::text$s$,
  (select id from game.shop_orders where offer_id = 'frame_laurel' and user_id = '00000000-0000-4000-8000-0000000753bc'
   limit 1)))$$, '23514', null, 'pas d''ornement sans don');
select throws_ok($$select * from pg_temp.as_service($s$insert into game.city_ornaments (order_id, world_id, city_id, ornament)
  values (null, '01900000-0000-7000-8000-0000000753e1', '01900000-0000-7000-8000-0000000753d1', 'stele') returning id::text$s$)$$,
  '23514', null, 'ni sans commande');

-- La pose : une fois, quand l'avis paie le don, datée par la base.
select throws_ok($$select * from pg_temp.as_service(format($s$update game.city_ornaments set placed_at = now() where order_id = %L
  returning id::text$s$, pg_temp.donation_of('a')))$$, '23001', null, 'pas avant le paiement');
select lives_ok($$select * from pg_temp.as_service(format($s$update game.shop_orders set status = 'paid' where id = %L returning id::text$s$,
  pg_temp.donation_of('a')))$$, 'le don d''Alice est payé');
select lives_ok($$select * from pg_temp.as_service(format($s$update game.city_ornaments set placed_at = now() - interval '1 day'
  where order_id = %L returning id::text$s$, pg_temp.donation_of('a')))$$, 'sa statue est posée');
select is((select placed_at from game.city_ornaments where order_id = pg_temp.donation_of('a')), now(), 'datée par la base');
select throws_ok($$select * from pg_temp.as_service(format($s$update game.city_ornaments set placed_at = now() + interval '1 day'
  where order_id = %L returning id::text$s$, pg_temp.donation_of('a')))$$, '23001', null, 'une seule fois');
select throws_ok($$select * from pg_temp.as_service(format($s$update game.city_ornaments set placed_at = null where order_id = %L
  returning id::text$s$, pg_temp.donation_of('a')))$$, '23001', null, 'et ne s''enlève pas');
select throws_ok($$select * from pg_temp.as_service($s$update game.city_ornaments set ornament = 'stele' returning id::text$s$)$$,
  '42501', null, 'l''ornement ne change pas');
select throws_ok($$select * from pg_temp.as_service($s$delete from game.city_ornaments returning id::text$s$)$$,
  '42501', null, 'ni ne se supprime');

-- Lecture : les ornements posés des cités de son monde, signés ou anonymes, sans montant.
select ok((select relrowsecurity from pg_class where oid = 'game.city_ornaments'::regclass), 'règles par ligne actives');
select is((select string_agg(policyname || ':' || cmd || ':' || array_to_string(roles, ','), ' ' order by policyname)
           from pg_policies where schemaname = 'game' and tablename = 'city_ornaments'),
  'city_ornaments_placed_same_world:SELECT:authenticated service_all:ALL:oikos_service', 'la lecture du monde, et le service');
select is((select string_agg(attname, ',' order by attnum) from pg_attribute where attrelid = 'public.city_ornaments'::regclass
           and attnum > 0), 'id,city_id,ornament,donor_house_id,placed_at', 'la vue n''a aucune colonne de montant');
select is((select string_agg(x, ' ') from pg_temp.as_user('b',
  'select ornament || '':'' || coalesce(donor_house_id::text, ''-'') from public.city_ornaments') x),
  'statue:00000000-0000-7000-8000-0000000753a1', 'Bob voit la statue signée d''Alice, pas sa fontaine non payée');
select is((select count(*) from pg_temp.as_user('c', 'select id::text from public.city_ornaments')), 0::bigint,
  'Carole, d''un autre monde, ne voit rien');
select is((select count(*) from pg_temp.as_user('c', 'select id::text from game.city_ornaments')), 0::bigint, 'même dans la table');
select throws_ok($$select * from pg_temp.as_user('b', 'select order_id::text from game.city_ornaments')$$, '42501', null,
  'aucun joueur ne lit le don d''un ornement');
select throws_ok($$select * from pg_temp.as_anon('select ornament from public.city_ornaments')$$, '42501', null,
  'un visiteur anonyme ne lit rien');
select lives_ok($$select * from pg_temp.as_service(format($s$update game.shop_orders set status = 'paid' where id = %L returning id::text$s$,
  pg_temp.donation_of('b')))$$, 'le don de Bob est payé');
select lives_ok($$select * from pg_temp.as_service(format($s$update game.city_ornaments set placed_at = now() where order_id = %L
  returning id::text$s$, pg_temp.donation_of('b')))$$, 'sa fontaine est posée');
select is((select string_agg(x, ' ' order by x) from pg_temp.as_user('a',
  'select ornament || '':'' || coalesce(donor_house_id::text, ''-'') from public.city_ornaments') x),
  'fountain:- statue:00000000-0000-7000-8000-0000000753a1', 'la fontaine de Bob est anonyme');

-- Le don effacé avec le compte du donateur, l'ornement posé reste à la cité, sans lien vers lui.
select lives_ok($$delete from game.shop_orders where id = pg_temp.donation_of('b')$$, 'la commande de Bob s''efface');
select is((select string_agg(x, ' ') from pg_temp.as_user('a',
  'select ornament from public.city_ornaments where donor_house_id is null') x), 'fountain', 'sa fontaine reste');

-- Écriture : aucune par un compte ; aucune valeur du jeu ne change.
select ok(not exists (select 1 from unnest(array['game.city_ornaments', 'public.city_ornaments']) v,
  unnest(array['anon', 'authenticated']) r, unnest(array['insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p
  where has_table_privilege(r, v, p)), 'aucun droit d''écriture client');
select is(pg_temp.game_values(), (select v from values_before),
  'grand livre, journal des stocks, soldes, stocks, Timè, Charis et Hybris inchangés');

select * from finish();
rollback;
