begin;
select plan(23);

-- Remboursements (#754) : Alice (a) et Bob (b), une maison chacun à Kallistè. Alice donne une statue, Bob une fontaine ;
-- les deux dons sont payés et posés. Carole (c) est du support : elle demande les remboursements.
insert into game.worlds (id, slug, name) values ('01900000-0000-7000-8000-0000000754e1', 'monde-754r', 'Monde');
insert into game.cities (id, world_id, slug, name)
values ('01900000-0000-7000-8000-0000000754d1', '01900000-0000-7000-8000-0000000754e1', 'kalliste-754r', 'Kallistè');
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000754c' || n)::uuid, 'refund-req-754-' || n || '@example.test' from unnest(array['a', 'b', 'c']) n;
insert into game.houses (id, world_id, user_id, name, blazon)
select ('00000000-0000-7000-8000-0000000754c' || u)::uuid, '01900000-0000-7000-8000-0000000754e1',
       ('00000000-0000-4000-8000-0000000754c' || u)::uuid, name, '{}'
from (values ('a', 'Alcméonides'), ('b', 'Philaïdes')) v (u, name);
insert into game.citizenships (house_id, city_id)
select id, '01900000-0000-7000-8000-0000000754d1' from game.houses where world_id = '01900000-0000-7000-8000-0000000754e1';

create function pg_temp.as_user(who text, statement text) returns setof text language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', '00000000-0000-4000-8000-0000000754c' || who, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  return query execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.as_service(statement text) returns setof text language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  return query execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.uid(who text) returns uuid language sql as $$ select ('00000000-0000-4000-8000-0000000754c' || who)::uuid $$;
create function pg_temp.donation_of(who text) returns uuid language sql as $$
  select id from game.shop_orders where user_id = pg_temp.uid(who)
$$;
create function pg_temp.request(who text, reason text) returns setof text language sql as $$
  select pg_temp.as_service(format($s$insert into game.shop_refunds (order_id, requested_by, reason) values (%L, %L, %L)
    returning order_id::text$s$, pg_temp.donation_of(who), pg_temp.uid('c'), reason))
$$;
create function pg_temp.visible(who text) returns text language sql as $$
  select string_agg(x, ' ' order by x) from pg_temp.as_user(who, 'select ornament from public.city_ornaments') x
$$;
select pg_temp.as_service(format($s$insert into game.shop_orders (user_id, offer_id, price_cents, grants, provider)
  values (%L, 'city_donation', 2500, '{}', 'fake') returning id::text$s$, pg_temp.uid(u))) from unnest(array['a', 'b']) u;
select pg_temp.as_service(format($s$insert into game.city_ornaments (order_id, world_id, city_id, ornament, signed_by)
  values (%L, '01900000-0000-7000-8000-0000000754e1', '01900000-0000-7000-8000-0000000754d1', %L, null) returning id::text$s$,
  pg_temp.donation_of(u), o)) from (values ('a', 'statue'), ('b', 'fountain')) v (u, o);

-- Une demande de remboursement ne vise qu'une commande payée, une fois, datée par la base.
select throws_ok($$select pg_temp.request('a', 'Erreur de montant')$$, '23514', null, 'pas une commande ouverte');
select pg_temp.as_service(format($s$update game.shop_orders set status = 'paid' where id = %L returning id::text$s$,
  pg_temp.donation_of(u))) from unnest(array['a', 'b']) u;
select pg_temp.as_service(format($s$update game.city_ornaments set placed_at = now() where order_id = %L returning id::text$s$,
  pg_temp.donation_of(u))) from unnest(array['a', 'b']) u;
select is(pg_temp.visible('b'), 'fountain statue', 'les deux ornements sont posés');
select throws_ok($$select pg_temp.request('a', '')$$, '23514', null, 'un motif est exigé');
select throws_ok($$select pg_temp.request('a', repeat('x', 501))$$, '23514', null, 'de 500 caractères au plus');
select lives_ok($$select pg_temp.request('a', 'Erreur de montant')$$, 'Carole demande le remboursement du don d''Alice');
select is((select requested_at from game.shop_refunds where order_id = pg_temp.donation_of('a')), now(), 'datée par la base');
select throws_ok($$select pg_temp.request('a', 'Encore')$$, '23505', null, 'une seule demande par commande');
select throws_ok($$select pg_temp.as_service($s$update game.shop_refunds set reason = 'Autre' returning order_id::text$s$)$$,
  '42501', null, 'une demande ne change pas');
select throws_ok($$select pg_temp.as_service($s$delete from game.shop_refunds returning order_id::text$s$)$$,
  '42501', null, 'ni ne se supprime');

-- Un ornement posé se retire une fois, par le remboursement de son don dans la même transaction.
select throws_ok($$select pg_temp.as_service(format($s$update game.city_ornaments set removed_at = now() where order_id = %L
  returning id::text$s$, pg_temp.donation_of('a')))$$, '23001', null, 'pas sans remboursement');
select pg_temp.as_service(format($s$update game.shop_orders set status = 'refunded' where id = %L returning id::text$s$,
  pg_temp.donation_of('a')));
select throws_ok($$select pg_temp.request('a', 'Erreur de montant')$$, '23514', null, 'remboursée, la commande n''admet plus de demande');
select lives_ok($$select pg_temp.as_service(format($s$update game.city_ornaments set removed_at = now() - interval '1 day'
  where order_id = %L returning id::text$s$, pg_temp.donation_of('a')))$$, 'la statue d''Alice est retirée');
select is((select removed_at from game.city_ornaments where order_id = pg_temp.donation_of('a')), now(), 'datée par la base');
select throws_ok($$select pg_temp.as_service(format($s$update game.city_ornaments set removed_at = null where order_id = %L
  returning id::text$s$, pg_temp.donation_of('a')))$$, '23001', null, 'une fois, sans retour');
select throws_ok($$select pg_temp.as_service(format($s$update game.city_ornaments set removed_at = now() where order_id = %L
  returning id::text$s$, pg_temp.donation_of('b')))$$, '23001', null, 'la fontaine de Bob, non remboursée, reste');
select is(pg_temp.visible('b'), 'fountain', 'Bob ne voit plus la statue retirée');
select is(pg_temp.visible('a'), 'fountain', 'Alice non plus');

-- Les demandes sont à l'équipe : aucun joueur ne les lit ni ne les écrit, pas même pour sa commande.
select ok((select relrowsecurity from pg_class where oid = 'game.shop_refunds'::regclass), 'règles par ligne actives');
select throws_ok($$select pg_temp.as_user('a', 'select reason from game.shop_refunds')$$, '42501', null,
  'Alice ne lit pas la demande qui la concerne');
select throws_ok($$select pg_temp.as_user('b', format('insert into game.shop_refunds (order_id, reason) values (%L, ''x'')
  returning order_id::text', pg_temp.donation_of('b')))$$, '42501', null, 'Bob ne demande rien lui-même');
select throws_ok($$select pg_temp.as_user('a', format('update game.city_ornaments set removed_at = null where order_id = %L
  returning id::text', pg_temp.donation_of('a')))$$, '42501', null, 'ni ne remet un ornement');

-- La commande effacée avec le compte, sa demande part avec elle ; l'auteur effacé, elle reste, sans lui.
select lives_ok($$delete from auth.users where id = pg_temp.uid('c')$$, 'le compte de Carole s''efface');
select is((select (requested_by is null)::text from game.shop_refunds where order_id = pg_temp.donation_of('a')), 'true',
  'la demande reste, sans son auteur');

select * from finish();
rollback;
