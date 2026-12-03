begin;
select plan(22);

create function pg_temp.uid(w text) returns uuid language sql immutable as
  $$ select ('00000000-0000-4000-8000-' || lpad(to_hex(ascii(w)), 12, '0'))::uuid $$;
create function pg_temp.hid(w text) returns uuid language sql immutable as
  $$ select ('00000000-0000-7000-8000-' || lpad(to_hex(ascii(w)), 12, '0'))::uuid $$;

-- Indicateurs de réussite d'Olympe (spec 18 ; #1488) : jeu d'essai construit à la main, instant de mesure fixé au
-- 31 décembre 2026 à midi (UTC), fenêtre de 7 jours, mois de 30 jours, rétention à 1 et 7 jours.
-- Les baux, prêts, banques, droits et votes de décret sont posés sans leurs clés étrangères ni leurs gardes, retirées pour
-- cette transaction seule (annulée à la fin) : la fonction n'en lit que les dates, les états et les maisons.
-- Joueurs : A (1re commande le 20/12, revient le 21 et le 27), B (le 20 seul), C (le 20, revient le 21), D (le 30),
-- E (le 5/12, puis le 31 à 5 h), H et J (le 25, reviennent le 26 ; J aussi le 27), I (le 25 seul), F (opérations
-- d'intendant seulement : jamais actif), G (commande à 13 h le 31, après l'instant de mesure : inconnu).
insert into auth.users (id, email)
select pg_temp.uid(n), 'indicator-' || n || '@example.test'
from unnest(array['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']) n;
insert into game.houses (id, world_id, user_id, name, blazon)
select pg_temp.hid(n), '01900000-0000-7000-8000-000000000001',
       pg_temp.uid(n), name, '{}'
from (values ('a', 'Alcméonides'), ('b', 'Philaïdes'), ('c', 'Bacchiades'), ('d', 'Eumolpides'), ('e', 'Kérykes'),
             ('f', 'Gephyraioi'), ('g', 'Butades'), ('h', 'Lykomides'), ('i', 'Salaminioi'), ('j', 'Kodrides')) h (n, name);
insert into game.houses (id, world_id, user_id, name, blazon, kind) values
  (pg_temp.hid('0'), '01900000-0000-7000-8000-000000000001', null, 'Greniers', '{}', 'npc');

create function pg_temp.cmd(who text, at timestamptz, steward uuid default null) returns void language sql as $$
  insert into game.command_log (user_id, command, idempotency_key, input, status, response, duration_ms, created_at, steward_id)
  values (pg_temp.uid(who), 'house.found', md5(random()::text), '{}', 'ok', '{}', 5, at, steward)
$$;
select pg_temp.cmd(w, t::timestamptz) from (values
  ('a', '2026-12-20 09:00+00'), ('a', '2026-12-21 10:00+00'), ('a', '2026-12-27 10:00+00'),
  ('b', '2026-12-20 09:00+00'),
  ('c', '2026-12-20 23:00+00'), ('c', '2026-12-21 00:30+00'),
  ('d', '2026-12-30 09:00+00'),
  ('e', '2026-12-05 09:00+00'), ('e', '2026-12-31 05:00+00'),
  ('h', '2026-12-25 09:00+00'), ('h', '2026-12-26 09:00+00'),
  ('i', '2026-12-25 09:00+00'),
  ('j', '2026-12-25 09:00+00'), ('j', '2026-12-26 09:00+00'), ('j', '2026-12-27 09:00+00'),
  ('g', '2026-12-31 13:00+00')) c (w, t);
select pg_temp.cmd('f', '2026-12-28 09:00+00', pg_temp.hid('s'));

do $$
declare c record;
begin
  for c in select conrelid::regclass as t, conname from pg_constraint
           where contype = 'f' and conrelid in ('game.leases'::regclass, 'game.loans'::regclass, 'game.banks'::regclass,
                                                 'game.entitlements'::regclass, 'game.decree_votes'::regclass) loop
    execute format('alter table %s drop constraint %I', c.t, c.conname);
  end loop;
  alter table game.leases disable trigger user;
  alter table game.loans disable trigger user;
  alter table game.decree_votes disable trigger user;
  alter table game.messages disable trigger user;
  alter table game.banks disable trigger user;
  alter table game.entitlements disable trigger user;
end $$;
-- Écrit : A dans la fenêtre, D avant elle, B (pas actif) dans la fenêtre, E après l'instant de mesure.
insert into game.messages (channel_id, house_id, body, created_at)
select ch.id, pg_temp.hid(h), 'Salut', t::timestamptz
from (select id from game.channels where kind = 'city' and city_id = '01900000-0000-7000-8000-000000000101') ch,
     (values ('a'::text, '2026-12-28 09:00+00'), ('d', '2026-12-20 09:00+00'),
             ('b', '2026-12-29 09:00+00'), ('e', '2026-12-31 13:00+00')) m (h, t);
-- Voté : H a voté un décret dans la fenêtre.
insert into game.decree_votes (decree_id, house_id, approve, cast_at) values
  ('00000000-0000-7000-8000-0000014880d1', pg_temp.hid('h'), true, '2026-12-27 12:00+00');
-- Baux : A loue à D (en cours) ; E loue à une maison PNJ ; J loue à I, bail fini le 10/12, avant la fenêtre.
insert into game.leases (world_id, property_id, listing_id, landlord_house_id, tenant_house_id, rent_oboles, started_at, ended_at, ended_day, end_reason)
select '01900000-0000-7000-8000-000000000001', gen_random_uuid(), gen_random_uuid(), pg_temp.hid(l), pg_temp.hid(t), 10, s::timestamptz, e::timestamptz, d, r
from (values ('a', 'd', '2026-12-01 00:00+00', null, null::int, null),
             ('e', '0', '2026-12-02 00:00+00', null, null, null),
             ('j', 'i', '2026-12-03 00:00+00', '2026-12-10 00:00+00', 1, 'requested')) b (l, t, s, e, d, r);
-- Prêts de banque : la banque de H prête à I (en cours) ; celle de J a prêté à B, remboursé avant la fenêtre.
insert into game.banks (id, world_id, city_id, house_id, name, deposit_rate_bps, loan_rate_bps, charter_fee) values
  ('00000000-0000-7000-8000-0000014880b1', '01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000101', pg_temp.hid('h'), 'Banque Lykomide', 100, 500, 0),
  ('00000000-0000-7000-8000-0000014880b2', '01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000101', pg_temp.hid('j'), 'Banque Kodride', 100, 500, 0);
insert into game.loans (world_id, lender, bank_id, offer_id, borrower_house_id, principal, rate_bps, term_days, interest, borrowed_day, due_day, due_at,
                        principal_repaid, outstanding, status, disbursement_entry_id, created_at)
select '01900000-0000-7000-8000-000000000001', 'bank', bank::uuid, gen_random_uuid(), pg_temp.hid(borrower), 1000, 0, 100, 0, 1, 101, '2027-03-01 00:00+00', repaid, 1000 - repaid, status,
       gen_random_uuid(), created::timestamptz
from (values ('00000000-0000-7000-8000-0000014880b1', 'i', 0, 'active', '2026-11-01 00:00+00'),
             ('00000000-0000-7000-8000-0000014880b2', 'b', 1000, 'repaid', '2026-11-02 00:00+00')) l (bank, borrower, repaid, status, created);
-- Droits de patron : A (en cours), J (en cours), D (fini le 20/12), H (retiré le 29/12, avant l'instant), E (commence après
-- l'instant), B (en cours mais pas actif).
insert into game.entitlements (user_id, entitlement, starts_at, ends_at, revoked_at, order_id)
select pg_temp.uid(w), 'patron', s::timestamptz, e::timestamptz, r::timestamptz, gen_random_uuid()
from (values ('a', '2026-12-01 00:00+00', '2027-01-30 00:00+00', null), ('j', '2026-12-01 00:00+00', null, null),
             ('d', '2026-11-01 00:00+00', '2026-12-20 00:00+00', null), ('h', '2026-12-01 00:00+00', '2027-01-30 00:00+00', '2026-12-29 00:00+00'),
             ('e', '2026-12-31 13:00+00', '2027-01-30 00:00+00', null), ('b', '2026-12-01 00:00+00', '2027-01-30 00:00+00', null)) e (w, s, e, r);
-- Appels d'IA : 40 000, 25 000 et 5 000 millionièmes d'euro dans le mois ; un appel de novembre et un après l'instant.
insert into telemetry.ai_calls (usage, model, input_tokens, output_tokens, cost_micro_euros, outcome, duration_ms, called_at)
select 'oracle', 'm', 1, 1, c, 'ok', 1, t::timestamptz
from (values (40000, '2026-12-03 00:00+00'), (25000, '2026-12-15 00:00+00'), (5000, '2026-12-31 11:59+00'),
             (90000, '2026-11-20 00:00+00'), (70000, '2026-12-31 12:00+00')) a (c, t);

create function pg_temp.measure(name text, n integer default null, at timestamptz default '2026-12-31 12:00+00') returns text language sql as $$
  select numerator || '/' || denominator from game.launch_indicators(at, 7, 30, array[1, 7])
  where indicator = name and days is not distinct from coalesce(n, case name when 'ai_cost' then 30 else 7 end)
$$;

select is(pg_temp.measure('retention', 1), '2/3', 'rétention à 1 jour : H et J reviennent, pas I ; A, B et C, hors de la cohorte, ne comptent pas');
select is(pg_temp.measure('retention', 7), '1/3', 'rétention à 7 jours : A seul revient le 27 ; B et C non ; D et les autres, hors cohorte');
select is(pg_temp.measure('voted_or_wrote'), '2/6', 'ont voté ou écrit : A (message) et H (décret) sur six joueurs actifs');
select is(pg_temp.measure('contract'), '4/6', 'contrat avec un autre joueur : A, D, H et I ; ni la maison PNJ, ni le bail ou le prêt finis, ni B (inactif)');
select is(pg_temp.measure('paying'), '2/6', 'droit en vigueur : A et J ; ni le fini, ni le retiré, ni le futur, ni B (inactif)');
select is(pg_temp.measure('ai_cost'), '70000/8', 'coût IA du mois sur ses 70 000 µ€, huit joueurs actifs du mois');
select is((select count(*) from game.launch_indicators('2026-12-31 12:00+00', 7, 30, array[1, 7])), 6::bigint, 'six lignes : deux rétentions et quatre mesures');
select is(pg_temp.measure('retention', 7, '2026-06-01 00:00+00'), '0/0', 'sans aucun joueur, un dénominateur nul, jamais un zéro inventé');
select is(pg_temp.measure('paying', null, '2026-06-01 00:00+00'), '0/0', 'de même pour les autres mesures');
select is(pg_temp.measure('ai_cost', null, '2026-06-01 00:00+00'), '0/0', 'et pour le coût IA');
select is((select count(*) from game.launch_indicators('2026-12-31 12:00+00', 7, 30, array[1, 7]) where indicator = 'retention'), 2::bigint,
  'une ligne de rétention par délai demandé');
select is((select count(*) from game.launch_indicators('2026-12-31 12:00+00', 7, 30, array[3])), 5::bigint, 'un seul délai demandé : une seule rétention');
select is(
  pg_get_function_result('game.launch_indicators(timestamptz,integer,integer,integer[])'::regprocedure),
  'TABLE(indicator text, days integer, numerator bigint, denominator bigint)', 'agrégats seulement : aucune colonne de compte, de maison ni de nom');
select is(pg_temp.measure('retention', 1, '2026-12-27 12:00+00'), '4/6', 'à une autre date (le 27), la cohorte à 1 jour suit l''instant : A, C, H et J reviennent, pas B ni I');

-- Droits : réservée au service ; un joueur, un visiteur et le rôle de service de Supabase ne l'exécutent pas.
select ok(not has_function_privilege('authenticated', 'game.launch_indicators(timestamptz,integer,integer,integer[])', 'execute'), 'un joueur connecté n''exécute pas la fonction');
select ok(not has_function_privilege('anon', 'game.launch_indicators(timestamptz,integer,integer,integer[])', 'execute'), 'un visiteur non plus');
select ok(not has_function_privilege('service_role', 'game.launch_indicators(timestamptz,integer,integer,integer[])', 'execute'), 'ni le rôle de service de Supabase');
select ok(has_function_privilege('oikos_service', 'game.launch_indicators(timestamptz,integer,integer,integer[])', 'execute'), 'le service de jeu l''exécute');
select ok(not exists (select 1 from pg_proc where oid = 'game.launch_indicators(timestamptz,integer,integer,integer[])'::regprocedure and prosecdef),
  'sous les droits de l''appelant : elle n''ouvre aucune table à qui ne la lit pas');
set local role authenticated;
select throws_ok($$select * from game.launch_indicators('2026-12-31 12:00+00', 7, 30, array[1])$$, '42501', null, 'un joueur ne lit aucun indicateur');
reset role;
set local role oikos_service;
select set_config('indicators.read', (select numerator || '/' || denominator
  from game.launch_indicators('2026-12-31 12:00+00', 7, 30, array[1, 7]) where indicator = 'contract'), true);
reset role;
select is(current_setting('indicators.read'), '4/6', 'le service lit les mêmes mesures sous ses propres droits');
select is((select count(*) from pg_class c where c.relnamespace in ('public'::regnamespace) and c.relname ~ 'indicator'), 0::bigint,
  'aucune vue publique : le client ne lit pas ces indicateurs');

select * from finish();
rollback;
