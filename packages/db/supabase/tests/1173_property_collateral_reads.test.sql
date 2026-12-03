begin;
select plan(18);

-- Garantie en logement offerte par le banquier (docs/specs/05-economie.md, 5.4 ; #1173) : il désigne le logement dans
-- le parc public de la cité (`city_properties`), qui ne nomme aucun propriétaire, et l'offre ne lui apprend rien des
-- biens de l'emprunteur. Jeu d'essai : un monde à lui, Pella et Dion, et un second monde, Thasos. Alice (a) tient la
-- banque de Pella et un logement à Pella ; Bob (b), l'emprunteur, en a un à Pella et un à Dion ; Chloé (c) en a un à
-- Pella ; Dora (d) n'a rien. Pella garde un logement à vendre. Eudoxe (e), à Thasos, a un logement. La banque offre à
-- Bob deux prêts, l'un gagé sur son logement de Pella, l'autre sur celui de Chloé, comme l'écrit `bank.offerLoan`.
create temporary table k (name text primary key, id uuid);
insert into k values ('world', '01900000-0000-7000-8000-0000001173f1'), ('world2', '01900000-0000-7000-8000-0000001173f2'),
  ('pella', '01900000-0000-7000-8000-0000001173c1'), ('dion', '01900000-0000-7000-8000-0000001173c2'),
  ('thasos', '01900000-0000-7000-8000-0000001173c3');
insert into k select n, ('00000000-0000-7000-8000-0000001173' || lpad(i::text, 2, '0'))::uuid
from unnest(array['a', 'b', 'c', 'd', 'e', 'home_a', 'home_b', 'home_b_dion', 'home_c', 'home_city', 'home_e'])
  with ordinality s (n, i);
create function pg_temp.k(n text) returns uuid language sql stable as $$ select id from k where name = n $$;
grant select on k to authenticated;
insert into game.worlds (id, slug, name) values (pg_temp.k('world'), 'gages-1173', 'Gages'),
  (pg_temp.k('world2'), 'thasos-1173', 'Thasos');
insert into game.cities (id, world_id, slug, name) values (pg_temp.k('pella'), pg_temp.k('world'), 'p1173', 'Pella'),
  (pg_temp.k('dion'), pg_temp.k('world'), 'd1173', 'Dion'), (pg_temp.k('thasos'), pg_temp.k('world2'), 't1173', 'Thasos');
insert into auth.users (id, email) select ('00000000-0000-4000-8000-0000001173b' || n)::uuid, 'gages-1173-' || n || '@example.test'
from unnest(array['a', 'b', 'c', 'd', 'e']) n;
insert into game.houses (id, world_id, user_id, name, blazon, kind)
select pg_temp.k(n), pg_temp.k(case n when 'e' then 'world2' else 'world' end),
       ('00000000-0000-4000-8000-0000001173b' || n)::uuid, 'Maison ' || n, '{}', 'player'
from unnest(array['a', 'b', 'c', 'd', 'e']) n;
insert into game.citizenships (house_id, city_id)
select pg_temp.k(n), pg_temp.k(case n when 'e' then 'thasos' else 'pella' end) from unnest(array['a', 'b', 'c', 'd', 'e']) n;
insert into game.accounts (world_id, kind, house_id) select pg_temp.k('world'), 'house', pg_temp.k(n) from unnest(array['a', 'b']) n;
insert into game.banks (world_id, city_id, house_id, name, deposit_rate_bps, loan_rate_bps, charter_fee)
values (pg_temp.k('world'), pg_temp.k('pella'), pg_temp.k('a'), 'Trapeza Alkmaion', 0, 0, 0);
insert into k select 'bank', id from game.banks where house_id = pg_temp.k('a');
-- Logements : numéro, cité et propriétaire (aucun pour celui que Pella vend encore), posés gardes levées.
insert into game.properties (id, world_id, city_id, size_id, lot)
select pg_temp.k(h), pg_temp.k(case h when 'home_e' then 'world2' else 'world' end),
       pg_temp.k(case h when 'home_e' then 'thasos' when 'home_b_dion' then 'dion' else 'pella' end), 'townhouse', lot
from (values ('home_a', 1), ('home_b', 2), ('home_b_dion', 3), ('home_c', 4), ('home_city', 5), ('home_e', 6)) p (h, lot);
set constraints all immediate;
alter table game.properties disable trigger properties_guard;
update game.properties p set owner_house_id = pg_temp.k(o.n), acquired_at = now(), condition = 7000
from (values ('home_a', 'a'), ('home_b', 'b'), ('home_b_dion', 'b'), ('home_c', 'c'), ('home_e', 'e')) o (h, n)
where p.id = pg_temp.k(o.h);
alter table game.properties enable trigger properties_guard;
insert into game.bank_loan_offers (world_id, bank_id, borrower_house_id, principal, rate_bps, term_days, collateral_kind,
  collateral_property_id)
select pg_temp.k('world'), pg_temp.k('bank'), pg_temp.k('b'), principal, 900, 30, 'property', pg_temp.k(h)
from (values ('home_b', 1000), ('home_c', 700)) o (h, principal);
set constraints all deferred;

-- Lecture `as_user` de l'utilisateur de la maison `n` : la requête `q`, rendue en texte.
create function pg_temp.read_as(n text, q text) returns text language plpgsql as $$
declare result text;
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000001173b' || n,
    'role', 'authenticated')::text, true);
  execute q into result;
  perform set_config('role', 'none', true);
  return result;
end $$;
create function pg_temp.name(id uuid) returns text language sql stable as $$ select name from k where k.id = $1 $$;
grant execute on function pg_temp.k(text), pg_temp.name(uuid) to authenticated;

-- 1. Le banquier désigne le logement dans le parc public de son monde : le numéro, la taille et la cité de chaque
-- logement, et s'il est encore à vendre par la cité ; ni propriétaire, ni état d'un logement détenu.
select is(pg_temp.read_as('a', $q$select string_agg(concat_ws(':', pg_temp.name(id), pg_temp.name(city_id), size_id, lot,
    case when for_sale then 'à vendre' else 'détenu' end, coalesce(condition::text, 'état tu')), ' ' order by lot)
  from public.city_properties where city_id in (pg_temp.k('pella'), pg_temp.k('dion'), pg_temp.k('thasos'))$q$),
  'home_a:pella:townhouse:1:détenu:état tu home_b:pella:townhouse:2:détenu:état tu '
  'home_b_dion:dion:townhouse:3:détenu:état tu home_c:pella:townhouse:4:détenu:état tu '
  'home_city:pella:townhouse:5:à vendre:10000',
  'le banquier lit le parc de son monde, sans propriétaire ni état d''un logement détenu, rien d''un autre monde');
select columns_are('public', 'city_properties', array['id', 'city_id', 'size_id', 'lot', 'for_sale', 'condition'],
  'le parc public ne nomme aucun propriétaire');
select is(pg_temp.read_as('a', $q$select string_agg(pg_temp.name(id), ' ' order by lot) from public.my_properties$q$),
  'home_a', 'le banquier ne lit que ses logements, aucun de l''emprunteur');
select is(pg_temp.read_as('a', $q$select count(*)::text from game.properties where owner_house_id is distinct from
  pg_temp.k('a')$q$), '0', 'la règle par ligne des logements reste celle de leur maison');

-- 2. L'offre ne lui en apprend pas plus : il lit ses deux offres, telles qu'il les a faites, ouvertes toutes deux,
-- qu'il ait nommé le logement de l'emprunteur ou celui d'une autre maison.
select is(pg_temp.read_as('a', $q$select string_agg(concat_ws(':', pg_temp.name(borrower_house_id), collateral_kind,
    pg_temp.name(collateral_property_id), status, principal), ' ' order by principal)
  from public.my_bank_loan_offers$q$),
  'b:property:home_c:open:700 b:property:home_b:open:1000',
  'le banquier lit ses offres gagées sur un logement, sans rien qui dise à qui il est');

-- 3. L'emprunteur lit les deux offres qui lui sont faites, et ses logements : il sait seul lequel est à lui.
select is(pg_temp.read_as('b', $q$select string_agg(pg_temp.name(collateral_property_id) || ':' || principal, ' '
  order by principal) from public.my_loan_offers$q$), 'home_c:700 home_b:1000',
  'l''emprunteur lit les offres qui lui sont faites');
select is(pg_temp.read_as('b', $q$select string_agg(pg_temp.name(id), ' ' order by lot) from public.my_properties$q$),
  'home_b home_b_dion', 'l''emprunteur lit ses logements, et seulement eux');
select is(pg_temp.read_as('b', 'select count(*)::text from public.my_bank_loan_offers'), '0',
  'l''emprunteur ne lit pas les offres par la vue du banquier');

-- 4. Chloé, dont le logement est nommé dans une offre faite à Bob, n'en lit rien ; Dora non plus, ni Eudoxe.
select is(pg_temp.read_as('c', 'select count(*)::text from public.my_loan_offers'), '0',
  'la maison dont le logement est nommé ne lit pas l''offre faite à une autre');
select is(pg_temp.read_as('c', 'select count(*)::text from game.bank_loan_offers'), '0',
  'ni par la table des offres');
select is(pg_temp.read_as('d', $q$select (select count(*) from public.my_loan_offers) + (select count(*)
  from public.my_bank_loan_offers) + (select count(*) from public.my_properties)$q$), '0',
  'une maison sans banque ni logement ne lit ni offre ni logement');
select is(pg_temp.read_as('e', $q$select string_agg(pg_temp.name(id), ' ') from public.city_properties
  where id in (select id from k where name like 'home%')$q$), 'home_e',
  'une maison d''un autre monde ne lit que le parc du sien');

-- 5. Personne n'écrit une offre ni un logement hors des commandes ; un visiteur anonyme ne lit pas le parc.
select ok(not has_table_privilege('authenticated', 'game.bank_loan_offers', 'INSERT, UPDATE, DELETE, TRUNCATE')
  and not has_table_privilege('authenticated', 'game.properties', 'INSERT, UPDATE, DELETE, TRUNCATE')
  and not has_table_privilege('authenticated', 'public.city_properties', 'INSERT, UPDATE, DELETE, TRUNCATE'),
  'un joueur n''a aucun droit d''écriture sur les offres, les logements ni le parc');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-8000-0000001173ba", "role": "authenticated"}', true);
select throws_ok($$insert into game.bank_loan_offers (world_id, bank_id, borrower_house_id, principal, rate_bps,
  term_days, collateral_kind, collateral_property_id) values (pg_temp.k('world'), pg_temp.k('bank'), pg_temp.k('b'), 1,
  900, 1, 'property', pg_temp.k('home_b'))$$, '42501', null, 'le banquier n''écrit pas une offre hors de la commande');
select throws_ok($$update game.bank_loan_offers set principal = 1$$, '42501', null, 'ni ne la change');
select throws_ok($$update game.properties set owner_house_id = pg_temp.k('a')$$, '42501', null,
  'ni ne s''attribue un logement');
reset role;
set local role anon;
select throws_ok($$select count(*) from public.city_properties$$, '42501', null, 'un visiteur ne lit pas le parc');
select throws_ok($$select count(*) from public.my_bank_loan_offers$$, '42501', null, 'ni les offres d''une banque');
reset role;

select * from finish();
rollback;
