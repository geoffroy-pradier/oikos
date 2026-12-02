begin;
select plan(32);

-- Cosmétiques (#753) : deux mondes, une cité chacun. Alice et Bob ont une maison dans le premier, Carole dans le second.
-- Seule Alice achète des cosmétiques : le blason à l'étoile et le cadre de laurier, sans fin.
insert into game.worlds (id, slug, name) values
  ('01900000-0000-7000-8000-0000000753f1', 'monde-un-753', 'Monde un'),
  ('01900000-0000-7000-8000-0000000753f2', 'monde-deux-753', 'Monde deux');
insert into game.cities (id, world_id, slug, name) values
  ('01900000-0000-7000-8000-0000000753c1', '01900000-0000-7000-8000-0000000753f1', 'kalliste-753', 'Kallistè'),
  ('01900000-0000-7000-8000-0000000753c2', '01900000-0000-7000-8000-0000000753f2', 'eretria-753', 'Érétrie');
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000753a' || n)::uuid, 'cosmetics-753-' || n || '@example.test'
from unnest(array['a', 'b', 'c']) n;
insert into game.houses (id, world_id, user_id, name, blazon)
select ('00000000-0000-7000-8000-0000000753' || u || w)::uuid, ('01900000-0000-7000-8000-0000000753f' || w)::uuid,
       ('00000000-0000-4000-8000-0000000753a' || u)::uuid, name, '{}'
from (values ('a', '1', 'Alcméonides'), ('b', '1', 'Philaïdes'), ('c', '2', 'Cypsélides')) v (u, w, name);
insert into game.citizenships (house_id, city_id)
select id, ('01900000-0000-7000-8000-0000000753c' || right(world_id::text, 1))::uuid
from game.houses where id::text like '00000000-0000-7000-8000-0000000753%';

create function pg_temp.as_user(who text, statement text) returns setof text language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', '00000000-0000-4000-8000-0000000753a' || who, 'role', 'authenticated')::text, true);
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
-- Ce que le jeu compte : monnaie, stocks, Timè, Charis et Hybris, tous mondes confondus.
create function pg_temp.game_values() returns text language sql as $$
  select (select count(*) from game.ledger_lines) || '/' || (select count(*) from game.stock_ledger) || '/'
    || (select coalesce(sum(balance), 0) from game.accounts) || '/' || (select coalesce(sum(quantity), 0) from game.inventories)
    || '/' || (select coalesce(sum(honor), 0) from game.honor) || '/' || (select coalesce(sum(charis), 0) from game.favor)
    || '/' || (select coalesce(sum(gauge), 0) from game.hubris)
$$;
create temporary table values_before as select pg_temp.game_values() as v;
grant select on values_before to oikos_service;

-- Achat d'Alice : une commande de deux cosmétiques, payée, qui accorde ses deux droits sans fin.
select lives_ok($$select * from pg_temp.as_service($s$insert into game.shop_orders (user_id, offer_id, price_cents, grants, duration_days, provider)
  values ('00000000-0000-4000-8000-0000000753aa', 'parade', 300, array['blazon_star', 'frame_laurel'], null, 'fake') returning id::text$s$)$$,
  'une commande de cosmétiques s''ouvre');
select lives_ok($$select * from pg_temp.as_service($s$update game.shop_orders set status = 'paid'
  where user_id = '00000000-0000-4000-8000-0000000753aa' returning id::text$s$)$$, 'et se paie');
select lives_ok($$select * from pg_temp.as_service($s$insert into game.entitlements (user_id, entitlement, ends_at, order_id)
  select user_id, g, null, id from game.shop_orders, unnest(grants) g where user_id = '00000000-0000-4000-8000-0000000753aa'
  returning entitlement$s$)$$, 'ses deux droits sont accordés, sans fin');
select throws_ok($$select * from pg_temp.as_service($s$insert into game.shop_orders (user_id, offer_id, price_cents, grants, duration_days, provider)
  values ('00000000-0000-4000-8000-0000000753ab', 'charis', 300, array['frame_laurel', 'charis'], null, 'fake') returning id::text$s$)$$,
  '23514', null, 'un droit hors de la liste fermée reste refusé');

-- Choix : parmi les droits en cours du compte de la maison, un par emplacement, daté par la base.
select lives_ok($$select * from pg_temp.as_service($s$insert into game.house_cosmetics (house_id, blazon, frame)
  values ('00000000-0000-7000-8000-0000000753a1', 'blazon_star', 'frame_laurel') returning house_id::text$s$)$$,
  'le service pose le blason et le cadre d''Alice');
select is((select updated_at from game.house_cosmetics where house_id = '00000000-0000-7000-8000-0000000753a1'), now(),
  'daté par la base');
select throws_ok($$select * from pg_temp.as_service($s$insert into game.house_cosmetics (house_id, blazon)
  values ('00000000-0000-7000-8000-0000000753b1', 'blazon_star') returning house_id::text$s$)$$,
  '23514', 'a cosmetic is chosen among the current entitlements of the account', 'pas pour Bob, qui n''a pas ce droit');
select throws_ok($$select * from pg_temp.as_service($s$update game.house_cosmetics set frame = 'frame_gilded'
  where house_id = '00000000-0000-7000-8000-0000000753a1' returning house_id::text$s$)$$,
  '23514', 'a cosmetic is chosen among the current entitlements of the account', 'ni pour Alice un cadre qu''elle n''a pas');
select throws_ok($$select * from pg_temp.as_service($s$update game.house_cosmetics set blazon = 'frame_laurel'
  where house_id = '00000000-0000-7000-8000-0000000753a1' returning house_id::text$s$)$$,
  '23514', null, 'un cadre ne se porte pas comme blason');
select throws_ok($$select * from pg_temp.as_service($s$update game.house_cosmetics set blazon = 'blazon_owl'
  where house_id = '00000000-0000-7000-8000-0000000753a1' returning house_id::text$s$)$$,
  '23514', null, 'ni un cosmétique inconnu');
select throws_ok($$select * from pg_temp.as_service($s$update game.house_cosmetics set house_id = '00000000-0000-7000-8000-0000000753b1'
  returning house_id::text$s$)$$, '42501', null, 'un choix ne change pas de maison');
select throws_ok($$select * from pg_temp.as_service($s$delete from game.house_cosmetics returning house_id::text$s$)$$,
  '42501', null, 'ni ne se supprime');

-- Lecture : les maisons de son monde, rien d'un autre monde, rien pour un visiteur anonyme.
select ok((select relrowsecurity from pg_class where oid = 'game.house_cosmetics'::regclass), 'règles par ligne actives');
select is((select string_agg(policyname || ':' || cmd || ':' || array_to_string(roles, ','), ' ' order by policyname)
           from pg_policies where schemaname = 'game' and tablename = 'house_cosmetics'),
  'house_cosmetics_same_world:SELECT:authenticated service_all:ALL:oikos_service', 'la lecture du monde, et le service');
select is((select string_agg(x, ' ') from pg_temp.as_user('a', 'select blazon || '':'' || frame from public.house_cosmetics') x),
  'blazon_star:frame_laurel', 'Alice lit son choix');
select is((select string_agg(x, ' ') from pg_temp.as_user('b',
  'select house_id || '':'' || blazon || '':'' || frame from public.house_cosmetics') x),
  '00000000-0000-7000-8000-0000000753a1:blazon_star:frame_laurel', 'Bob, du même monde, lit celui d''Alice');
select is((select count(*) from pg_temp.as_user('c', 'select blazon from public.house_cosmetics') x), 0::bigint,
  'Carole, d''un autre monde, ne le lit pas');
select is((select count(*) from pg_temp.as_user('c', 'select blazon from game.house_cosmetics')), 0::bigint,
  'même dans la table');
select throws_ok($$select * from pg_temp.as_user('b', 'select updated_at::text from game.house_cosmetics')$$, '42501', null,
  'la date du choix ne se lit pas');
select throws_ok($$select * from pg_temp.as_anon('select blazon from public.house_cosmetics')$$, '42501', null,
  'un visiteur anonyme ne lit rien');
select ok(not exists (select 1 from unnest(array['game.house_cosmetics', 'public.house_cosmetics']) v
  where has_table_privilege('anon', v, 'select')), 'aucun droit de lecture anonyme');

-- Écriture : aucune par un compte, ni par la table ni par la vue.
select ok(not exists (select 1 from unnest(array['game.house_cosmetics', 'public.house_cosmetics']) v,
  unnest(array['anon', 'authenticated']) r, unnest(array['insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p
  where has_table_privilege(r, v, p)), 'aucun droit d''écriture client');
select throws_ok($$select * from pg_temp.as_user('b', 'insert into game.house_cosmetics (house_id, blazon)
  values (''00000000-0000-7000-8000-0000000753b1'', ''blazon_star'') returning house_id::text')$$, '42501', null,
  'Bob ne se pose pas un blason');
select throws_ok($$select * from pg_temp.as_user('b', 'update public.house_cosmetics set blazon = null returning house_id::text')$$,
  '42501', null, 'ni n''efface celui d''Alice par la vue');
select throws_ok($$select * from pg_temp.as_user('a', 'update game.house_cosmetics set frame = ''frame_gilded'' returning house_id::text')$$,
  '42501', null, 'Alice ne se pose pas un cadre qu''elle n''a pas payé');

-- Un emplacement inchangé n'est pas relu ; un emplacement vidé revient au dessin de la fondation.
select lives_ok($$select * from pg_temp.as_service($s$update game.house_cosmetics set frame = null
  where house_id = '00000000-0000-7000-8000-0000000753a1' returning house_id::text$s$)$$, 'Alice retire son cadre');
select is((select string_agg(x, ' ') from pg_temp.as_user('b',
  'select blazon || '':'' || coalesce(frame, ''-'') from public.house_cosmetics') x), 'blazon_star:-', 'son blason reste');

-- Un droit ne compte que pendant sa période : ni expiré, ni pas encore commencé. Les droits de Bob sont posés à la main
-- sur une commande ouverte, garde levée le temps de l'écriture.
insert into game.shop_orders (user_id, offer_id, price_cents, grants, provider)
values ('00000000-0000-4000-8000-0000000753ab', 'periods', 600, array['frame_gilded', 'blazon_lyre', 'frame_laurel'], 'fake');
alter table game.entitlements disable trigger entitlements_guard;
insert into game.entitlements (user_id, entitlement, starts_at, ends_at, order_id)
select '00000000-0000-4000-8000-0000000753ab', e, s, f, (select id from game.shop_orders where offer_id = 'periods')
from (values ('frame_gilded', now() - interval '2 days', now() - interval '1 day'),
             ('blazon_lyre', now() + interval '1 day', null::timestamptz),
             ('frame_laurel', now() - interval '1 day', now() + interval '1 day')) v (e, s, f);
alter table game.entitlements enable trigger entitlements_guard;
select throws_ok($$select * from pg_temp.as_service($s$insert into game.house_cosmetics (house_id, frame)
  values ('00000000-0000-7000-8000-0000000753b1', 'frame_gilded') returning house_id::text$s$)$$,
  '23514', 'a cosmetic is chosen among the current entitlements of the account', 'pas un droit expiré');
select throws_ok($$select * from pg_temp.as_service($s$insert into game.house_cosmetics (house_id, blazon)
  values ('00000000-0000-7000-8000-0000000753b1', 'blazon_lyre') returning house_id::text$s$)$$,
  '23514', 'a cosmetic is chosen among the current entitlements of the account', 'ni un droit pas encore commencé');
select lives_ok($$select * from pg_temp.as_service($s$insert into game.house_cosmetics (house_id, frame)
  values ('00000000-0000-7000-8000-0000000753b1', 'frame_laurel') returning house_id::text$s$)$$,
  'mais un droit en cours, qui finira');

-- Aucun achat ni choix ne change une valeur du jeu.
select is(pg_temp.game_values(), (select v from values_before),
  'grand livre, journal des stocks, soldes, stocks, Timè, Charis et Hybris inchangés');
select is((select count(*) from pg_trigger t join pg_proc p on p.oid = t.tgfoid
           where t.tgrelid = 'game.house_cosmetics'::regclass and not t.tgisinternal and p.proname <> 'guard_house_cosmetics'),
  0::bigint, 'aucun autre déclencheur sur le choix des cosmétiques');

select * from finish();
rollback;
