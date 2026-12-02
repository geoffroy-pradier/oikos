begin;
select plan(15);

-- Règles publiques des conflits : part du tribut, Timè gagnée et vivres de la version en vigueur, avec leur seul prix.
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-0000012870c1',
  '{"goods": [{"id": "wheat", "tier": "raw", "referencePriceOboles": 6, "elasticity": 0.4},
              {"id": "flour", "tier": "intermediate", "referencePriceOboles": 10, "elasticity": 0.4},
              {"id": "bread", "tier": "finished", "referencePriceOboles": 15, "elasticity": 0.3}],
    "conflicts": {"supplyGoodIds": ["wheat", "bread"], "tributeShareBps": 2500, "honorGain": 30},
    "liturgies": {"wealthFloor": 600000}}');
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-0000012870c1', now());
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000012870aa', 'conflict-rules@example.test');

-- Droits figés, alignés sur `liturgy_rules` : ni les visiteurs, ni l'API, ni le rôle de service, même par héritage.
select is(
  (select string_agg(r.rolname, ' ' order by r.rolname) from pg_roles r
   where has_table_privilege(r.oid, 'public.conflict_rules', 'select, insert, update, delete, truncate, references, trigger')
     and not r.rolsuper and r.rolname in ('anon', 'authenticated', 'authenticator', 'oikos_service', 'service_role')),
  'authenticated', 'vue lue par les seuls joueurs connectés : rien pour anon, oikos_service ni service_role');
select is(
  (select string_agg(r.rolname, ' ' order by r.rolname) from pg_roles r
   where has_function_privilege(r.oid, 'game.conflict_rules()', 'execute') and not r.rolsuper
     and r.rolname in ('anon', 'authenticated', 'authenticator', 'oikos_service', 'service_role')),
  'authenticated', 'seuls les joueurs connectés exécutent la fonction : rien pour anon, oikos_service ni service_role');
select is(
  (select string_agg(privilege_type, ' ' order by privilege_type) from information_schema.role_table_grants
   where table_schema = 'public' and table_name = 'conflict_rules' and grantee = 'authenticated'),
  'SELECT', 'lecture seule pour les joueurs connectés');
select is((select array_agg(column_name::text order by ordinal_position) from information_schema.columns
           where table_schema = 'public' and table_name = 'conflict_rules'),
  array['tribute_share_bps', 'honor_gain', 'supplies'], 'trois colonnes, rien d''autre de la configuration');

set local role anon;
select throws_ok('select * from public.conflict_rules', '42501', null, 'anon ne lit pas les règles des conflits');
select throws_ok('select * from game.conflict_rules()', '42501', null, 'ni n''appelle la fonction');
-- Une écriture échoue avant même le contrôle des droits : la vue ne se modifie pas (et nul n'a ce droit, ci-dessus).
select throws_ok($$insert into public.conflict_rules values (0, 0, '[]')$$, '55000', null, 'ni n''écrit par la vue');

set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000012870aa", "role": "authenticated"}';
-- Égalité exacte : les vivres dans l'ordre de la configuration (pas l'ordre alphabétique), la farine (hors vivres) n'en sort pas, ni son prix.
select results_eq('select tribute_share_bps, honor_gain, supplies from public.conflict_rules',
  $$values (2500, 30, '[{"goodId": "wheat", "referencePriceOboles": 6}, {"goodId": "bread", "referencePriceOboles": 15}]'::jsonb)$$,
  'une ligne : tribut, Timè et vivres avec leur prix de référence');
select throws_ok($$update public.conflict_rules set honor_gain = 1$$, '55000', null, 'un joueur n''écrit pas par la vue');
select throws_ok('select 1 from config.versions', '42501', null, 'la lecture directe des versions reste refusée');

reset role;
-- Version suivante, activée dans une heure : elle ne prend pas effet avant son heure.
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-0000012870c2',
  '{"goods": [{"id": "wheat", "referencePriceOboles": 99}], "conflicts": {"supplyGoodIds": ["wheat"], "tributeShareBps": 1, "honorGain": 1}}');
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-0000012870c2', now() + interval '1 hour');
set local role authenticated;
select is((select supplies from public.conflict_rules),
  '[{"goodId": "wheat", "referencePriceOboles": 6}, {"goodId": "bread", "referencePriceOboles": 15}]'::jsonb,
  'une activation future est ignorée');

reset role;
-- Configuration que la validation refuse, servie quand même : vivre inconnu, vivre sans prix numérique, vivre en
-- double, bien en double au catalogue. Comme l'API : l'inconnu et le sans-prix sont écartés, le premier prix vaut.
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-0000012870c3',
  '{"goods": [{"id": "wheat", "referencePriceOboles": 6}, {"id": "oil", "referencePriceOboles": "12"},
              {"id": "wheat", "referencePriceOboles": 7}, {"id": "wine", "referencePriceOboles": 1}],
    "conflicts": {"supplyGoodIds": ["ghost", "wheat", "oil", 3, "wine", "wheat"], "tributeShareBps": 10000, "honorGain": 0}}');
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-0000012870c3', now());
set local role authenticated;
select results_eq('select tribute_share_bps, honor_gain, supplies from public.conflict_rules',
  $$values (10000, 0, '[{"goodId": "wheat", "referencePriceOboles": 6}, {"goodId": "wine", "referencePriceOboles": 1}]'::jsonb)$$,
  'vivres connus et chiffrés seulement, chacun une fois, au premier prix ; tribut entier et Timè nulle rendus tels quels');

reset role;
-- Section sans vivre, tribut nul : une ligne, une liste vide, jamais une ligne absente.
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-0000012870c4',
  '{"goods": [{"id": "wheat", "referencePriceOboles": 6}], "conflicts": {"supplyGoodIds": [], "tributeShareBps": 0, "honorGain": 5}}');
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-0000012870c4', now());
set local role authenticated;
select results_eq('select tribute_share_bps, honor_gain, supplies from public.conflict_rules',
  $$values (0, 5, '[]'::jsonb)$$, 'sans vivre : une liste vide, et un tribut nul');

reset role;
-- Version en vigueur sans section `conflicts`, comme la configuration initiale : aucune ligne.
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-0000012870c5',
  '{"goods": [{"id": "wheat", "referencePriceOboles": 6}]}');
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-0000012870c5', now());
set local role authenticated;
select is((select count(*) from public.conflict_rules), 0::bigint, 'sans section, aucune ligne');

reset role;
-- Section présente mais à JSON `null` : ce n'est pas un objet, aucune ligne (même garde que `liturgy_rules`).
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-0000012870c6', '{"conflicts": null}');
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-0000012870c6', now());
set local role authenticated;
select is((select count(*) from public.conflict_rules), 0::bigint, 'section à JSON null, aucune ligne');

select * from finish();
rollback;
