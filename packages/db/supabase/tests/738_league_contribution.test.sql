begin;
select plan(20);

-- Contributions au trésor d'une ligue (6.5, #738), migration 601. Kallistè (101) fonde la ligue L et Elaia (103) y entre
-- (membres posés garde levée) ; Ampelos (104) n'en est pas, et Halos (105) fonde la ligue M. Décrets posés adoptés,
-- garde levée : `c1` Kallistè 300 à L, `c2` Elaia 200 à L, `c3` Ampelos 100 à L, `c4` Kallistè 5 000 à L, `c5` Kallistè
-- 100 à M. Chaque trésor de cité reçoit 1 000 oboles.
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000007381aa', 'league-contribution-a@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values ('00000000-0000-7000-8000-0000007381a1',
  '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-0000007381aa', 'Alcméonides', '{}');
alter table game.elections disable trigger elections_guard;
alter table game.offices disable trigger offices_guard;
insert into game.elections (id, world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at, tallied_at)
values (md5('office-7381')::uuid, '01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000101', 'archon',
  now() - interval '8 days', now() - interval '4 days', now() - interval '1 day', now() + interval '27 days', now());
insert into game.offices (id, world_id, city_id, office, house_id, election_id, starts_at, ends_at)
select id, world_id, city_id, office, '00000000-0000-7000-8000-0000007381a1', id, voting_closes_at, term_ends_at
from game.elections where id = md5('office-7381')::uuid;
alter table game.elections enable trigger elections_guard;
alter table game.offices enable trigger offices_guard;

create function pg_temp.d(key text) returns uuid language sql as $$ select md5('decree-7381-' || key)::uuid $$;
create function pg_temp.c(key text) returns uuid language sql as $$ select ('01900000-0000-7000-8000-000000000' || key)::uuid $$;
create function pg_temp.l(founding text) returns uuid language sql as $$
  select id from game.leagues where founding_decree_id = pg_temp.d(founding)
$$;
create function pg_temp.decree(key text, city text, model text, params jsonb) returns void language plpgsql as $$
begin
  alter table game.decrees disable trigger decrees_guard;
  insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at, voting_closes_at,
    quorum_bps, status, tallied_at, electorate, votes_for, votes_against)
  values (pg_temp.d(key), '01900000-0000-7000-8000-000000000001', pg_temp.c(city), model, params, md5('office-7381')::uuid,
    '00000000-0000-7000-8000-0000007381a1', now() - interval '6 days', now() - interval '4 days', 0, 'adopted',
    now() - interval '4 days', 0, 0, 0);
  alter table game.decrees enable trigger decrees_guard;
end $$;
select pg_temp.decree('f1', '101', 'league_found', '{"name": "Ligue de Délos"}');
select pg_temp.decree('f5', '105', 'league_found', '{"name": "Ligue de Paros"}');
insert into game.leagues (world_id, name, hegemon_city_id, founding_decree_id) values
  ('01900000-0000-7000-8000-000000000001', 'Ligue de Délos', pg_temp.c('101'), pg_temp.d('f1')),
  ('01900000-0000-7000-8000-000000000001', 'Ligue de Paros', pg_temp.c('105'), pg_temp.d('f5'));
alter table game.league_members disable trigger league_members_guard;
insert into game.league_members (league_id, world_id, city_id, entry_decree_id)
select pg_temp.l(f), '01900000-0000-7000-8000-000000000001', pg_temp.c(city), pg_temp.d(f || city)
from (values ('f1', '101'), ('f1', '103'), ('f5', '105')) v (f, city), lateral pg_temp.decree(f || city, city, 'league_leave', '{}');
alter table game.league_members enable trigger league_members_guard;
select pg_temp.decree(key, city, 'league_contribution', jsonb_build_object('leagueId', pg_temp.l(league), 'amountOboles', amount))
from (values ('c1', '101', 'f1', 300), ('c2', '103', 'f1', 200), ('c3', '104', 'f1', 100), ('c4', '101', 'f1', 5000),
             ('c5', '101', 'f5', 100)) v (key, city, league, amount);
with e as (insert into game.ledger_entries (world_id, kind) values ('01900000-0000-7000-8000-000000000001', 'test.treasury') returning id)
insert into game.ledger_lines (entry_id, account_id, amount)
select e.id, a.id, case when a.kind = 'treasury' then 1000 else -3000 end from e, game.accounts a
where (a.kind = 'treasury' and not a.npc_purse and a.bank_id is null and a.league_id is null
       and a.city_id in (pg_temp.c('101'), pg_temp.c('103'), pg_temp.c('104')))
   or (a.world_id = '01900000-0000-7000-8000-000000000001' and a.system_key = 'faucet_npc_purchases');
insert into config.versions (id, payload) values (md5('config-7381')::uuid, '{}');

create function pg_temp.as_service(statement text) returns void language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.check(statement text) returns text language sql as $$
  select format('select pg_temp.as_service(%L)', 'set constraints all deferred; ' || statement || ' set constraints all immediate')
$$;
create function pg_temp.treasury(city text) returns uuid language sql as $$
  select id from game.accounts where kind = 'treasury' and not npc_purse and bank_id is null and league_id is null
    and city_id = pg_temp.c(city)
$$;
create function pg_temp.vault(founding text) returns uuid language sql as $$
  select id from game.accounts where league_id = pg_temp.l(founding)
$$;
-- Contribution du décret `decree` : `amount` oboles du trésor de `city` au compte `credited` (par défaut le trésor de L),
-- l'écriture nommant la ligue `named` (par défaut L) ; `extra` ajoute des lignes (compte, montant).
create function pg_temp.pay(decree text, city text, amount bigint, credited uuid default null, named text default 'f1',
  extra text default '') returns text language sql as $$
  select format($f$with e as (insert into game.ledger_entries (world_id, kind, meta)
      values ('01900000-0000-7000-8000-000000000001', 'city.league_contribution', %L) returning id)
    insert into game.ledger_lines (entry_id, account_id, amount)
    select e.id, v.account, v.amount from e, (values (%L::uuid, %s::bigint), (%L::uuid, -%s::bigint)%s) v (account, amount);$f$,
    jsonb_build_object('decreeId', pg_temp.d(decree), 'leagueId', pg_temp.l(named)), coalesce(credited, pg_temp.vault('f1')),
    amount, pg_temp.treasury(city), amount, extra)
$$;
-- Règlement d'un décret au jour de jeu 40000, puis, si `close`, la clôture de ce jour.
create function pg_temp.settle(decree text, status text, close boolean default true) returns text language sql as $$
  select format($f$update game.decrees set status = %L, applied_at = %s, settled_day = 40000 where id = %L;$f$,
    status, case status when 'applied' then 'now()' else 'null' end, pg_temp.d(decree))
    || case when close then format($f$insert into game.daily_closes (world_id, game_day, close_at, config_version_id)
      values ('01900000-0000-7000-8000-000000000001', 40000, now() - interval '1 minute', %L);$f$, md5('config-7381')::uuid)
    else '' end
$$;
create function pg_temp.refused(city text) returns text language sql as $$
  select format('the treasury of city %s pays only the spending of its applied decrees', pg_temp.c(city))
$$;
create function pg_temp.balances() returns bigint[] language sql as $$
  select array[(select balance from game.accounts where id = pg_temp.treasury('101')),
               (select balance from game.accounts where id = pg_temp.treasury('103')),
               (select balance from game.accounts where id = pg_temp.vault('f1'))]
$$;

-- Catalogue et garde des décrets : une contribution se règle comme une dépense, avec son écriture ou caduque sans elle.
select lives_ok($$alter table game.decrees validate constraint decrees_model_check$$, 'le catalogue connaît la contribution');
select throws_ok(pg_temp.check(pg_temp.settle('c1', 'applied')), '23001',
  'a spending decree is applied with its payment, and lapses without one', 'pas d''application sans paiement');
select throws_ok(pg_temp.check(pg_temp.pay('c1', '101', 300) || 'update game.decrees set status = ''applied'', applied_at = now() where id = '
  || quote_literal(pg_temp.d('c1')) || ';'), '23001', 'a spending decree is settled once, now, on its close', 'ni sans jour de règlement');
select throws_ok(pg_temp.check(pg_temp.pay('c1', '101', 300) || pg_temp.settle('c1', 'lapsed')), '23001',
  'a spending decree is applied with its payment, and lapses without one', 'une contribution payée ne devient pas caduque');

-- Forme de l'écriture : deux lignes, du trésor de la cité du décret au trésor de la ligue visée, au plus le montant voté.
select throws_ok(pg_temp.check(pg_temp.pay('c1', '101', 300)), '23514', pg_temp.refused('101'),
  'pas de contribution pour un décret qui n''est pas appliqué');
select throws_ok(pg_temp.check(pg_temp.pay('c1', '101', 301) || pg_temp.settle('c1', 'applied')), '23514', pg_temp.refused('101'),
  'ni plus que le montant voté');
select throws_ok(pg_temp.check(pg_temp.pay('c5', '101', 100) || pg_temp.settle('c5', 'applied')), '23514', pg_temp.refused('101'),
  'ni au trésor d''une autre ligue que celle visée');
select throws_ok(pg_temp.check(pg_temp.pay('c1', '101', 300,
    (select id from game.accounts where world_id = '01900000-0000-7000-8000-000000000001' and system_key = 'sink_public_works'))
  || pg_temp.settle('c1', 'applied')), '23514', pg_temp.refused('101'), 'ni à un puits');
select throws_ok(pg_temp.check(pg_temp.pay('c1', '101', 300, extra => format(', (%L::uuid, 1::bigint), (%L::uuid, -1::bigint)',
    pg_temp.vault('f1'), pg_temp.treasury('101'))) || pg_temp.settle('c1', 'applied')), '23514', pg_temp.refused('101'),
  'ni en plus de deux lignes');
select throws_ok(pg_temp.check(pg_temp.pay('c3', '104', 100) || pg_temp.settle('c3', 'applied')), '23514', pg_temp.refused('104'),
  'Ampelos, hors de la ligue, n''y contribue pas');
select throws_ok(pg_temp.check(pg_temp.pay('c4', '101', 5000) || pg_temp.settle('c4', 'applied')), '23514',
  'new row for relation "accounts" violates check constraint "accounts_no_overdraft"', 'le trésor de la cité n''est jamais débiteur');
select is(pg_temp.balances(), array[1000, 1000, 0]::bigint[], 'rien n''a bougé');

-- Une clôture règle deux contributions et en laisse une caduque.
select lives_ok(pg_temp.check(pg_temp.pay('c1', '101', 300) || pg_temp.settle('c1', 'applied', false)
  || pg_temp.pay('c2', '103', 200) || pg_temp.settle('c2', 'applied', false) || pg_temp.settle('c3', 'lapsed')),
  'Kallistè et Elaia contribuent, la contribution d''Ampelos est caduque');
select is(pg_temp.balances(), array[700, 800, 500]::bigint[], 'des trésors des cités à celui de la ligue, somme nulle');
select throws_ok(pg_temp.check(pg_temp.pay('c1', '101', 10)), '23505', null, 'une seule contribution par décret (index unique)');
select is((select count(*) from game.account_balance_check where not ok), 0::bigint, 'solde = cumul des lignes pour tous les comptes');

-- Une cité sortie de la ligue n'y contribue plus, même par un décret adopté avant son départ.
select pg_temp.decree('c6', '103', 'league_contribution', jsonb_build_object('leagueId', pg_temp.l('f1'), 'amountOboles', 50));
alter table game.league_members disable trigger league_members_guard;
update game.league_members set left_at = now(), exit_reason = 'left', exit_decree_id = pg_temp.d('f1103') where city_id = pg_temp.c('103');
alter table game.league_members enable trigger league_members_guard;
select throws_ok(pg_temp.check(pg_temp.pay('c6', '103', 50) || replace(pg_temp.settle('c6', 'applied'), '40000', '40001')), '23514',
  pg_temp.refused('103'), 'Elaia, sortie, ne contribue plus');

-- Joueur : il ne lit ni le compte de la ligue ni ses lignes.
select set_config('test.vault', pg_temp.vault('f1')::text, true);
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000007381aa", "role": "authenticated"}';
select throws_ok('select count(*) from game.accounts where league_id is not null', '42501', null,
  'un joueur ne lit pas le compte d''une ligue');
select is((select count(*) from game.ledger_lines where account_id = current_setting('test.vault')::uuid), 0::bigint,
  'ni ses lignes du grand livre');
reset role;
select is((select string_agg(status, ' ' order by id) from game.decrees where model = 'league_contribution'),
  (select string_agg(case id when pg_temp.d('c1') then 'applied' when pg_temp.d('c2') then 'applied'
                             when pg_temp.d('c3') then 'lapsed' else 'adopted' end, ' ' order by id)
   from game.decrees where model = 'league_contribution'), 'chaque contribution réglée une fois, les refusées encore adoptées');

select * from finish();
rollback;
