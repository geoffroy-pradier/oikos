begin;
select plan(43);

-- Boutique (#751) : Alice (a) et Bob (b), chacun une commande ; seule celle d'Alice sera payée.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000751a' || n)::uuid, 'shop-' || n || '@example.test' from unnest(array['a', 'b']) n;

create function pg_temp.as_user(id text, statement text) returns setof text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, true);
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
create function pg_temp.order_of(who text) returns uuid language sql as $$
  select id from game.shop_orders where user_id = ('00000000-0000-4000-8000-0000000751a' || who)::uuid
$$;
-- Ce que le jeu compte en monnaie et en stocks, tous mondes confondus.
create function pg_temp.game_books() returns text language sql as $$
  select (select count(*) from game.ledger_entries) || '/' || (select count(*) from game.ledger_lines) || '/'
    || (select count(*) from game.stock_ledger) || '/' || (select coalesce(sum(balance), 0) from game.accounts) || '/'
    || (select coalesce(sum(quantity), 0) from game.inventories)
$$;
create temporary table books_before as select pg_temp.game_books() as books;

-- Le service ouvre deux commandes, chacune dans l'état ouvert, datée par la base.
select lives_ok($$select * from pg_temp.as_service($s$insert into game.shop_orders (user_id, offer_id, price_cents, grants, duration_days, provider)
  values ('00000000-0000-4000-8000-0000000751aa', 'patron_month', 499, array['patron'], 30, 'fake'),
         ('00000000-0000-4000-8000-0000000751ab', 'patron_month', 499, array['patron'], 30, 'fake') returning id::text$s$)$$,
  'le service ouvre une commande pour Alice et une pour Bob');
select is((select string_agg(status || ':' || (settled_at is null)::text, ' ') from game.shop_orders where user_id::text like '%0751a_'),
  'open:true open:true', 'ouvertes, sans date de règlement');
select throws_ok($$select * from pg_temp.as_service($s$insert into game.shop_orders (user_id, offer_id, price_cents, grants, duration_days, provider)
  values ('00000000-0000-4000-8000-0000000751aa', 'gacha', 499, array['patron', 'drachmas'], 30, 'fake') returning id::text$s$)$$,
  '23514', null, 'un droit hors de la liste fermée est refusé');
select throws_ok($$select * from pg_temp.as_service($s$insert into game.shop_orders (user_id, offer_id, price_cents, grants, duration_days, provider)
  values ('00000000-0000-4000-8000-0000000751aa', 'free', 0, array['patron'], 30, 'fake') returning id::text$s$)$$,
  '23514', null, 'un prix nul est refusé');
select throws_ok($$select * from pg_temp.as_service($s$insert into game.shop_orders (user_id, offer_id, price_cents, grants, duration_days, provider, status)
  values ('00000000-0000-4000-8000-0000000751aa', 'patron_month', 499, array['patron'], 30, 'fake', 'paid') returning id::text$s$)$$,
  '42501', null, 'le service n''ouvre pas une commande déjà payée');

-- Un droit ne s'accorde que par la commande payée dans la même transaction.
select throws_ok($$select * from pg_temp.as_service(format($s$insert into game.entitlements (user_id, entitlement, ends_at, order_id)
  values ('00000000-0000-4000-8000-0000000751aa', 'patron', now() + interval '30 days', %L) returning id::text$s$, pg_temp.order_of('a')))$$,
  '23514', null, 'pas de droit par une commande ouverte');
select lives_ok($$select * from pg_temp.as_service(format($s$update game.shop_orders set status = 'paid' where id = %L returning id::text$s$,
  pg_temp.order_of('a')))$$, 'le service règle la commande d''Alice, payée');
select is((select settled_at from game.shop_orders where id = pg_temp.order_of('a')), now(), 'datée par la base');
select throws_ok($$select * from pg_temp.as_service(format($s$insert into game.entitlements (user_id, entitlement, ends_at, order_id)
  values ('00000000-0000-4000-8000-0000000751ab', 'patron', now() + interval '30 days', %L) returning id::text$s$, pg_temp.order_of('a')))$$,
  '23514', null, 'pas de droit pour un autre compte que celui de la commande');
select throws_ok($$select * from pg_temp.as_service(format($s$insert into game.entitlements (user_id, entitlement, ends_at, order_id)
  values ('00000000-0000-4000-8000-0000000751aa', 'patron', now() + interval '31 days', %L) returning id::text$s$, pg_temp.order_of('a')))$$,
  '23514', null, 'ni pour une autre durée que celle vendue');
select throws_ok($$select * from pg_temp.as_service(format($s$insert into game.entitlements (user_id, entitlement, ends_at, order_id)
  values ('00000000-0000-4000-8000-0000000751aa', 'patron', null, %L) returning id::text$s$, pg_temp.order_of('a')))$$,
  '23514', null, 'ni sans fin pour un abonnement');
select lives_ok($$select * from pg_temp.as_service(format($s$insert into game.entitlements (user_id, entitlement, ends_at, order_id)
  values ('00000000-0000-4000-8000-0000000751aa', 'patron', now() + interval '30 days', %L) returning id::text$s$, pg_temp.order_of('a')))$$,
  'le droit d''Alice est accordé par sa commande payée');
select throws_ok($$select * from pg_temp.as_service(format($s$insert into game.entitlements (user_id, entitlement, ends_at, order_id)
  values ('00000000-0000-4000-8000-0000000751aa', 'patron', now() + interval '30 days', %L) returning id::text$s$, pg_temp.order_of('a')))$$,
  '23505', null, 'une seule fois par commande');
select throws_ok($$select * from pg_temp.as_service(format($s$update game.shop_orders set status = 'failed' where id = %L returning id::text$s$,
  pg_temp.order_of('a')))$$, '23001', null, 'une commande réglée ne change plus');
select throws_ok($$select * from pg_temp.as_service(format($s$update game.shop_orders set status = 'open' where id = %L returning id::text$s$,
  pg_temp.order_of('b')))$$, '23001', null, 'une commande se règle vers payée ou en échec');
select throws_ok($$select * from pg_temp.as_service($s$update game.shop_orders set price_cents = 1 returning id::text$s$)$$,
  '42501', null, 'ni son prix');
select throws_ok($$select * from pg_temp.as_service($s$update game.entitlements set ends_at = null returning id::text$s$)$$,
  '42501', null, 'un droit ne se prolonge pas à la main');
select throws_ok($$select * from pg_temp.as_service($s$delete from game.entitlements returning id::text$s$)$$,
  '42501', null, 'ni ne se supprime');

-- Avis du fournisseur : un par identifiant, jamais réécrit.
select lives_ok($$select * from pg_temp.as_service(format($s$insert into game.payment_notices (provider, notice_id, order_id, kind, outcome)
  values ('fake', 'evt_751_a', %L, 'payment.succeeded', 'applied') returning id::text$s$, pg_temp.order_of('a')))$$,
  'le service garde l''avis');
select throws_ok($$select * from pg_temp.as_service($s$insert into game.payment_notices (provider, notice_id, order_id, kind, outcome)
  values ('fake', 'evt_751_a', null, 'payment.succeeded', 'ignored') returning id::text$s$)$$,
  '23505', null, 'un avis rejoué ne s''inscrit pas deux fois');
select throws_ok($$select * from pg_temp.as_service($s$update game.payment_notices set outcome = 'ignored' returning id::text$s$)$$,
  '42501', null, 'ni ne se réécrit');

-- Aucun achat n'écrit au grand livre ni au journal des stocks : soldes et stocks du jeu inchangés.
select is(pg_temp.game_books(), (select books from books_before), 'grand livre, journal des stocks, soldes et stocks inchangés');
select is((select count(*) from pg_trigger t join pg_proc p on p.oid = t.tgfoid
           where t.tgrelid in ('game.shop_orders'::regclass, 'game.entitlements'::regclass, 'game.payment_notices'::regclass)
             and not t.tgisinternal and p.proname not in ('guard_shop_order', 'guard_entitlement', 'forbid_change')),
  0::bigint, 'aucun autre déclencheur sur les tables de la boutique');

-- Lecture : chaque compte lit ses commandes et ses droits, rien de ceux d'un autre.
select ok((select bool_and(relrowsecurity) from pg_class where oid in ('game.shop_orders'::regclass, 'game.entitlements'::regclass,
  'game.payment_notices'::regclass)), 'règles par ligne actives');
select is((select string_agg(tablename || '.' || policyname || ':' || cmd || ':' || array_to_string(roles, ','), ' ' order by tablename, policyname)
           from pg_policies where schemaname = 'game' and tablename in ('shop_orders', 'entitlements', 'payment_notices')),
  'entitlements.entitlements_read_own:SELECT:authenticated entitlements.service_all:ALL:oikos_service '
    || 'payment_notices.service_all:ALL:oikos_service '
    || 'shop_orders.service_all:ALL:oikos_service shop_orders.shop_orders_read_own:SELECT:authenticated',
  'la lecture de son compte, et le service');
select is((select string_agg(x, ' ') from pg_temp.as_user('00000000-0000-4000-8000-0000000751aa',
  'select offer_id || '':'' || price_cents || '':'' || status from public.my_shop_orders') x), 'patron_month:499:paid', 'Alice lit sa commande');
select is((select string_agg(x, ' ') from pg_temp.as_user('00000000-0000-4000-8000-0000000751aa',
  'select entitlement || '':'' || (ends_at - starts_at)::text from public.my_entitlements') x), 'patron:30 days', 'et son droit');
select is((select string_agg(x, ' ') from pg_temp.as_user('00000000-0000-4000-8000-0000000751ab',
  'select status from public.my_shop_orders') x), 'open', 'Bob ne lit que sa commande ouverte');
select is((select count(*) from pg_temp.as_user('00000000-0000-4000-8000-0000000751ab', 'select entitlement from public.my_entitlements')),
  0::bigint, 'et aucun droit, pas celui d''Alice');
select is((select count(*) from pg_temp.as_user('00000000-0000-4000-8000-0000000751ab',
  format('select id::text from game.shop_orders where id = %L', pg_temp.order_of('a')))), 0::bigint,
  'même en la nommant dans la table, Bob ne lit pas la commande d''Alice');
select is((select count(*) from pg_temp.as_user('00000000-0000-4000-8000-0000000751ab',
  'select id::text from game.entitlements')), 0::bigint, 'ni ses droits');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000751aa', 'select notice_id from game.payment_notices')$$,
  '42501', null, 'aucun compte ne lit les avis');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000751aa', 'select grants::text from game.shop_orders')$$,
  '42501', null, 'ni les colonnes non accordées d''une commande');
select ok(not exists (select 1 from unnest(array['game.shop_orders', 'game.entitlements', 'game.payment_notices', 'public.my_shop_orders',
  'public.my_entitlements']) v where has_table_privilege('anon', v, 'select')), 'un visiteur anonyme n''a aucun droit de lecture');
select throws_ok($$select * from pg_temp.as_anon('select status from public.my_shop_orders')$$, '42501', null,
  'un visiteur anonyme ne lit pas les commandes');
select throws_ok($$select * from pg_temp.as_anon('select entitlement from public.my_entitlements')$$, '42501', null,
  'ni les droits');

-- Écriture : aucune par un compte, ni par les tables ni par les vues.
select ok(not exists (select 1 from unnest(array['game.shop_orders', 'game.entitlements', 'game.payment_notices', 'public.my_shop_orders',
  'public.my_entitlements']) v, unnest(array['anon', 'authenticated']) r,
  unnest(array['insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p where has_table_privilege(r, v, p)),
  'aucun droit d''écriture client');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000751ab',
  'update game.shop_orders set status = ''paid'' returning id::text')$$, '42501', null, 'Bob ne se déclare pas payé');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000751ab', format(
  'insert into game.entitlements (user_id, entitlement, order_id) values (''00000000-0000-4000-8000-0000000751ab'', ''patron'', %L) returning id::text',
  pg_temp.order_of('a')))$$, '42501', null, 'ni ne s''accorde un droit');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-0000000751aa', 'delete from game.entitlements returning id::text')$$,
  '42501', null, 'Alice ne supprime pas son droit');
select is((select count(*) from pg_publication_tables where schemaname = 'game'
  and tablename in ('shop_orders', 'entitlements', 'payment_notices')), 0::bigint, 'aucune publication ne les diffuse (Realtime)');

-- Effacement du compte : commandes et droits partent avec lui, l'avis reste sans sa commande.
delete from auth.users where id = '00000000-0000-4000-8000-0000000751aa';
select is((select count(*) from game.shop_orders where user_id = '00000000-0000-4000-8000-0000000751aa')
  + (select count(*) from game.entitlements where user_id = '00000000-0000-4000-8000-0000000751aa'), 0::bigint,
  'commandes et droits partent avec le compte');
select is((select coalesce(order_id::text, 'sans commande') from game.payment_notices where notice_id = 'evt_751_a'), 'sans commande',
  'l''avis reste, sans sa commande');

select * from finish();
rollback;
