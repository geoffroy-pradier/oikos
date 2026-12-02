begin;
select plan(34);

-- Exposition : la vue et la fonction qu'elle lit, droits figés.
select is((select reloptions from pg_class where oid = 'public.shop_rules'::regclass), array['security_invoker=true'],
  'la vue lit au nom du joueur (`security_invoker`)');
select is(
  (select string_agg(pg_get_userbyid(a.grantee) || ':' || a.privilege_type, ' ' order by 1)
   from pg_class c, aclexplode(c.relacl) a
   where c.oid = 'public.shop_rules'::regclass and a.grantee <> c.relowner),
  'authenticated:SELECT', 'un seul droit hors propriétaire : la lecture par les joueurs connectés (liste figée)');
select is(
  (select string_agg(r.rolname, ' ' order by r.rolname) from pg_roles r
   where has_table_privilege(r.oid, 'public.shop_rules', 'select, insert, update, delete, truncate, references, trigger')
     and not r.rolsuper and r.rolname in ('anon', 'authenticated', 'authenticator', 'oikos_service', 'service_role')),
  'authenticated', 'aucun autre rôle client ou de service n''y a un droit, même hérité');
select is(
  (select string_agg(r.rolname, ' ' order by r.rolname) from pg_roles r
   where has_function_privilege(r.oid, 'game.shop_rules()', 'execute') and not r.rolsuper
     and r.rolname in ('anon', 'authenticated', 'authenticator', 'oikos_service', 'service_role')),
  'authenticated', 'la fonction sous-jacente n''est exécutable que par les joueurs connectés');
select ok((select prosecdef and proconfig = array['search_path=""'] from pg_proc where oid = 'game.shop_rules()'::regprocedure),
  'la fonction lit la configuration au nom de son propriétaire, chemin de recherche vide');
select is(
  (select string_agg(column_name || ':' || data_type, ' ' order by ordinal_position) from information_schema.columns
   where table_schema = 'public' and table_name = 'shop_rules'),
  'offers:jsonb donation_min_cents:integer donation_max_cents:integer',
  'les offres et les bornes du don, en entiers : rien d''autre de la configuration (liste figée)');
select ok(not exists (select 1 from pg_publication_tables where schemaname = 'public' and tablename = 'shop_rules'),
  'aucune publication Realtime ne la porte');

-- Aucune version en vigueur (base de test après la graine) : aucune ligne. Sautée si la base en a déjà une.
select case when config.active_version_at(now()) is null
  then is((select count(*) from game.shop_rules()), 0::bigint, 'sans version en vigueur, aucune ligne')
  else skip('une version est déjà en vigueur dans cette base', 1) end;

-- La version en vigueur, avec le reste de la configuration et des clés qu'aucune lecture ne doit rendre (le schéma de
-- la configuration les refuse ; la vue ne doit pas en dépendre), et une suivante qui change les prix dans une heure.
insert into config.versions (id, payload) values
  ('00000000-0000-7000-8000-000000139801', $${
     "clock": {"tickMinutes": 10, "dailyCloseHour": 4, "timezone": "Europe/Paris", "seasonDays": 7},
     "shop": {
       "patronAiQuotaBps": 20000,
       "provider": {"name": "stripe", "secretKey": "sk_live_canary", "accountId": "acct_canary"},
       "offers": [
         {"id": "patron_month", "priceCents": 499, "grants": ["patron"], "durationDays": 30,
          "stripePriceId": "price_canary"},
         {"id": "blazon_star", "priceCents": 300, "grants": ["blazon_star"], "durationDays": null},
         {"id": "frame_laurel", "priceCents": 1, "grants": ["frame_laurel"], "durationDays": null}
       ],
       "donation": {"minCents": 100, "maxCents": 10000, "note": "canary"}
     }
   }$$),
  ('00000000-0000-7000-8000-000000139802', $${
     "shop": {"offers": [{"id": "patron_month", "priceCents": 999, "grants": ["patron"], "durationDays": 30}],
              "donation": {"minCents": 500, "maxCents": 5000}}
   }$$);
insert into config.activations (version_id, activate_at) values
  ('00000000-0000-7000-8000-000000139801', now()),
  ('00000000-0000-7000-8000-000000139802', now() + interval '1 hour');

-- Un visiteur anonyme et `service_role` ne lisent ni la vue ni la fonction (le service de jeu : liste figée ci-dessus).
set local role anon;
select throws_ok('select * from public.shop_rules', '42501', null, 'un visiteur anonyme ne lit pas la boutique');
select throws_ok('select * from game.shop_rules()', '42501', null, 'ni la fonction qu''elle lit');
set local role service_role;
select throws_ok('select * from public.shop_rules', '42501', null,
  'ni `service_role` (le service de jeu, sans droit non plus, lit la configuration directement)');
reset role;

-- Un joueur connecté lit une seule ligne : la version en vigueur.
set local role authenticated;
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-000000139801", "role": "authenticated"}';
select is((select count(*) from public.shop_rules), 1::bigint, 'une seule ligne : la version en vigueur');
select is((select offers from public.shop_rules), $$[
    {"id": "patron_month", "priceCents": 499, "grants": ["patron"], "durationDays": 30},
    {"id": "blazon_star", "priceCents": 300, "grants": ["blazon_star"], "durationDays": null},
    {"id": "frame_laurel", "priceCents": 1, "grants": ["frame_laurel"], "durationDays": null}
  ]$$::jsonb,
  'les offres en vigueur, dans l''ordre de la configuration, pas celles de la version suivante');
select is((select (donation_min_cents, donation_max_cents)::text from public.shop_rules), '(100,10000)',
  'les bornes du don en vigueur, en centimes d''euro');
select is(
  (select string_agg(distinct k, ' ' order by k) from public.shop_rules, jsonb_array_elements(offers) o, jsonb_object_keys(o) k),
  'durationDays grants id priceCents',
  'une offre ne rend que son identifiant, son prix, ses droits et sa durée : aucune clé ajoutée ne passe');
select ok(
  (select bool_and((o ->> 'priceCents') ~ '^[1-9][0-9]*$'
                   and (o -> 'durationDays' = 'null'::jsonb or (o ->> 'durationDays') ~ '^[1-9][0-9]*$'))
   from public.shop_rules, jsonb_array_elements(offers) o),
  'prix et durées en entiers, jamais en décimales');
select is(
  (select count(*) from public.shop_rules r
   where r::text ~* 'canary|sk_live|acct_|stripe|20000|patronAiQuotaBps|provider|Europe/Paris|note'),
  0::bigint, 'ni le fournisseur ni ses clés, ni le relèvement des quotas, ni l''horloge, ni une clé du don ne passent');
-- Les règles sont celles du monde, pas d'un compte : un autre joueur lit exactement la même ligne.
create temporary table first_read on commit drop as select r::text as row_text from public.shop_rules r;
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-000000139802", "role": "authenticated"}';
select is((select r::text from public.shop_rules r), (select row_text from first_read),
  'un autre joueur connecté lit la même ligne, rien qui dépende du compte');
-- Vue faite d'une fonction, donc non modifiable (55000) ; et sans droit d'écriture (liste figée ci-dessus).
select throws_ok($$insert into public.shop_rules values ('[]', 1, 2)$$, '55000', null, 'un joueur n''écrit pas par la vue');
select throws_ok($$update public.shop_rules set donation_min_cents = 1$$, '55000', null, 'ni ne la modifie');
select throws_ok('delete from public.shop_rules', '55000', null, 'ni n''en supprime');
select throws_ok($$insert into config.versions (id, payload) values (game.uuid_v7(), '{}')$$, '42501', null,
  'ni n''écrit la configuration');
reset role;

-- Version sans don : les offres restent, les bornes sont nulles (don fermé, `DONATION_CLOSED`).
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-000000139803', $${
  "shop": {"offers": [{"id": "patron_month", "priceCents": 499, "grants": ["patron"], "durationDays": 30}]}
}$$);
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-000000139803', now());
set local role authenticated;
select is((select (jsonb_array_length(offers), donation_min_cents, donation_max_cents)::text from public.shop_rules), '(1,,)',
  'sans bornes du don : bornes nulles, le don est fermé ; les offres restent');
reset role;

-- Boutique sans offre : une liste vide, jamais nulle.
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-000000139804', $${
  "shop": {"offers": [], "donation": {"minCents": 1, "maxCents": 1}}
}$$);
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-000000139804', now());
set local role authenticated;
select is((select (offers, donation_min_cents, donation_max_cents)::text from public.shop_rules), '([],1,1)',
  'sans offre : une liste vide ; bornes égales, à un centime, rendues telles quelles');
reset role;

-- Version sans section de boutique (publiée avant #751) : une ligne, rien en vente, don fermé, sans erreur.
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-000000139805', '{"clock": {"dailyCloseHour": 4}}');
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-000000139805', now());
set local role authenticated;
select is((select (offers, donation_min_cents, donation_max_cents)::text from public.shop_rules), '([],,)',
  'sans boutique en vigueur : aucune offre, don fermé');
select is((select count(*) from public.shop_rules), 1::bigint, 'et toujours une seule ligne');
reset role;

-- Une section de boutique qui n'est pas un objet, ou des offres qui ne sont pas une liste : rien en vente, sans erreur.
insert into config.versions (id, payload) values
  ('00000000-0000-7000-8000-000000139806', '{"shop": {"offers": {"id": "patron_month"}, "donation": "open"}}'),
  ('00000000-0000-7000-8000-000000139807', '{"shop": "closed"}');
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-000000139806', now());
set local role authenticated;
select is((select (offers, donation_min_cents, donation_max_cents)::text from public.shop_rules), '([],,)',
  'offres qui ne sont pas une liste, don qui n''est pas un objet : rien en vente, don fermé');
reset role;
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-000000139807', now());
set local role authenticated;
select is((select (offers, donation_min_cents, donation_max_cents)::text from public.shop_rules), '([],,)',
  'boutique qui n''est pas un objet : rien en vente, don fermé');
reset role;

-- Éléments de la liste qui ne sont pas des objets : ce ne sont pas des offres, seul l'objet reste.
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-000000139809', $${
  "shop": {"offers": ["str", 5, null, [1], {"id": "patron_month", "priceCents": 499, "grants": ["patron"], "durationDays": 30}]}
}$$);
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-000000139809', now());
set local role authenticated;
select is((select offers from public.shop_rules),
  '[{"id": "patron_month", "priceCents": 499, "grants": ["patron"], "durationDays": 30}]'::jsonb,
  'une chaîne, un nombre, un nul ou une liste parmi les offres ne sont pas des offres : seul l''objet est rendu');
reset role;

-- Identifiant et droits qui ne sont pas des chaînes : écartés, jamais rendus en texte.
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-000000139810', $${
  "shop": {"offers": [
    {"id": {"k": "sk_x_canary"}, "priceCents": 300,
     "grants": ["blazon_star", {"k": "sk_y_canary"}, 7, null, ["sk_z_canary"], "frame_laurel"], "durationDays": null},
    {"id": 42, "priceCents": 200, "grants": [{"k": "sk_w_canary"}], "durationDays": null}
  ]}
}$$);
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-000000139810', now());
set local role authenticated;
select is((select offers from public.shop_rules), $$[
    {"id": null, "priceCents": 300, "grants": ["blazon_star", "frame_laurel"], "durationDays": null},
    {"id": null, "priceCents": 200, "grants": [], "durationDays": null}
  ]$$::jsonb,
  'identifiant objet ou nombre : nul ; droits objet, nombre, nul ou liste : ôtés, seules les chaînes restent');
select is((select count(*) from public.shop_rules r where r::text ~ 'sk_|canary|42'), 0::bigint,
  'aucune valeur imbriquée ne sort en texte');
reset role;

-- Montant décimal : la lecture échoue (22P02) au lieu d'arrondir ; le schéma de la configuration le refuse avant.
insert into config.versions (id, payload) values
  ('00000000-0000-7000-8000-000000139811', $${
    "shop": {"offers": [{"id": "patron_month", "priceCents": 4.99, "grants": ["patron"], "durationDays": 30}]}
  }$$),
  ('00000000-0000-7000-8000-000000139812', $${
    "shop": {"offers": [], "donation": {"minCents": 99.5, "maxCents": 10000}}
  }$$);
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-000000139811', now());
set local role authenticated;
select throws_ok('select * from public.shop_rules', '22P02', null,
  'prix décimal (4.99) : erreur, jamais un prix arrondi ni décimal');
reset role;
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-000000139812', now());
set local role authenticated;
select throws_ok('select * from public.shop_rules', '22P02', null, 'borne du don décimale : erreur de même');
reset role;

-- Deux versions activées au même instant : la décision enregistrée en dernier l'emporte, comme pour l'horloge.
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-000000139808', $${
  "shop": {"offers": [{"id": "blazon_lyre", "priceCents": 100000, "grants": ["blazon_lyre"], "durationDays": null}],
           "donation": {"minCents": 100, "maxCents": 100000}}
}$$);
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-000000139808', now());
set local role authenticated;
select is((select (offers, donation_min_cents, donation_max_cents) from public.shop_rules),
  ('[{"id": "blazon_lyre", "priceCents": 100000, "grants": ["blazon_lyre"], "durationDays": null}]'::jsonb, 100, 100000),
  'à égalité d''échéance, la dernière activation enregistrée ; les plus hauts montants admis, exacts');
reset role;

select * from finish();
rollback;
