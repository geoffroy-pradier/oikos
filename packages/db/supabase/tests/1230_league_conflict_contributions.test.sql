begin;
select plan(30);

-- Contributions du trésor d'une ligue à un conflit (6.5, 5.5, #1230), migration 5010. La ligue L (hégémon f1, membres
-- f1 et f4, trésor de 1 000) et la ligue M (hégémon f3). e1 : f1 et sa ligue L déclarent contre f2 ; e3 : f3 et M contre
-- f2, sans L ; e4 : L y est entrée, mais f1 n'est dans aucun camp ; e5 : comme e1, un score de camp au bord des entiers
-- sûrs. Décrets `k*` adoptés de f1 : (ligue, conflit, montant). Tout posé gardes levées ; chaque contribution est écrite
-- et son décret appliqué sous le rôle de service (migration 5020, avec la résolution qui la compte).
insert into game.worlds (id, slug, name) values ('01900000-0000-7000-8000-000001230000', 'ligues-conflits', 'Ligues');
insert into game.cities (id, world_id, slug, name)
select ('01900000-0000-7000-8000-00000123000' || n)::uuid, '01900000-0000-7000-8000-000001230000', 'c' || n, 'C' || n
from generate_series(1, 4) n;
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000012300a1', 'ligues-conflits@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values ('00000000-0000-7000-8000-0000012300a1',
  '01900000-0000-7000-8000-000001230000', '00000000-0000-4000-8000-0000012300a1', 'Alcméonides', '{}');
alter table game.elections disable trigger user; alter table game.offices disable trigger user; alter table game.decrees disable trigger user;
alter table game.conflicts disable trigger user; alter table game.conflict_contributions disable trigger user;
alter table game.leagues disable trigger leagues_guard; alter table game.league_members disable trigger league_members_guard;
insert into game.elections (id, world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at, tallied_at)
values (md5('office-1230')::uuid, '01900000-0000-7000-8000-000001230000', '01900000-0000-7000-8000-000001230001', 'archon',
  now() - interval '8 days', now() - interval '4 days', now() - interval '1 day', now() + interval '27 days', now());
insert into game.offices (id, world_id, city_id, office, house_id, election_id, starts_at, ends_at)
select id, world_id, city_id, office, '00000000-0000-7000-8000-0000012300a1', id, voting_closes_at, term_ends_at
from game.elections where id = md5('office-1230')::uuid;
insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at, voting_closes_at, quorum_bps, status, tallied_at, electorate, votes_for, votes_against)
select md5('decree-1230-' || n)::uuid, '01900000-0000-7000-8000-000001230000', ('01900000-0000-7000-8000-00000123000' || c)::uuid, m,
  case when n like 'k%' or n = 'p' then jsonb_build_object('leagueId', '00000000-0000-7000-8000-0000012300b' || l,
    'conflictId', '00000000-0000-7000-8000-0000012300e' || e, 'amountOboles', a) else '{}' end,
  md5('office-1230')::uuid, '00000000-0000-7000-8000-0000012300a1', now() - interval '6 days', now() - interval '4 days', 0, 'adopted',
  now() - interval '4 days', 0, 0, 0
from (values ('l', 1, 'league_found', '', '', 0), ('m', 3, 'league_found', '', '', 0), ('a', 1, 'league_admit', '', '', 0), ('1', 1, 'conflict_declare', '', '', 0),
  ('3', 3, 'conflict_declare', '', '', 0), ('4', 4, 'conflict_declare', '', '', 0), ('5', 1, 'conflict_declare', '', '', 0),
  ('k1', 1, 'league_conflict_contribution', '1', '1', 600), ('k3', 1, 'league_conflict_contribution', '1', '3', 100),
  ('k4', 1, 'league_conflict_contribution', '1', '4', 100), ('k5', 1, 'league_conflict_contribution', '1', '1', 600),
  ('k6', 1, 'league_conflict_contribution', '3', '3', 100), ('k7', 1, 'league_conflict_contribution', '1', '5', 1),
  ('k8', 1, 'league_conflict_contribution', '1', '1', 100), ('p', 1, 'conflict_peace', '1', '1', 100)) d (n, c, m, l, e, a);
insert into game.leagues (id, world_id, name, hegemon_city_id, founding_decree_id) values
  ('00000000-0000-7000-8000-0000012300b1', '01900000-0000-7000-8000-000001230000', 'Ligue', '01900000-0000-7000-8000-000001230001', md5('decree-1230-l')::uuid),
  ('00000000-0000-7000-8000-0000012300b3', '01900000-0000-7000-8000-000001230000', 'Autre', '01900000-0000-7000-8000-000001230003', md5('decree-1230-m')::uuid);
insert into game.league_members (league_id, world_id, city_id, entry_decree_id) values
  ('00000000-0000-7000-8000-0000012300b1', '01900000-0000-7000-8000-000001230000', '01900000-0000-7000-8000-000001230001', md5('decree-1230-l')::uuid),
  ('00000000-0000-7000-8000-0000012300b1', '01900000-0000-7000-8000-000001230000', '01900000-0000-7000-8000-000001230004', md5('decree-1230-a')::uuid),
  ('00000000-0000-7000-8000-0000012300b3', '01900000-0000-7000-8000-000001230000', '01900000-0000-7000-8000-000001230003', md5('decree-1230-m')::uuid);
insert into game.conflicts (id, world_id, kind, declaration_decree_id, declaring_city_id, declaring_league_id, target_city_id, effect_bps, start_day, end_day)
select ('00000000-0000-7000-8000-0000012300e' || n)::uuid, '01900000-0000-7000-8000-000001230000', 'embargo', md5('decree-1230-' || n)::uuid,
  ('01900000-0000-7000-8000-00000123000' || d)::uuid, ('00000000-0000-7000-8000-0000012300b' || l)::uuid,
  '01900000-0000-7000-8000-000001230002', 0, 190, 200
from (values ('1', '1', '1'), ('3', '3', '3'), ('4', '4', '1'), ('5', '1', '1')) c (n, d, l);
insert into game.conflict_sides (conflict_id, world_id, city_id, side)
select ('00000000-0000-7000-8000-0000012300e' || c)::uuid, '01900000-0000-7000-8000-000001230000', ('01900000-0000-7000-8000-00000123000' || t)::uuid, s
from (values ('1', 1, 'declarer'), ('1', 4, 'declarer'), ('1', 2, 'target'), ('3', 3, 'declarer'), ('3', 2, 'target'),
  ('4', 4, 'declarer'), ('4', 2, 'target'), ('5', 1, 'declarer'), ('5', 2, 'target')) x (c, t, s);
insert into game.conflict_contributions (world_id, conflict_id, house_id, city_id, side, oboles, supplies_oboles)
values ('01900000-0000-7000-8000-000001230000', '00000000-0000-7000-8000-0000012300e5', '00000000-0000-7000-8000-0000012300a1',
  '01900000-0000-7000-8000-000001230001', 'declarer', 0, 9007199254740991);
alter table game.elections enable trigger user; alter table game.offices enable trigger user; alter table game.decrees enable trigger user;
alter table game.conflicts enable trigger user; alter table game.conflict_contributions enable trigger user;
set constraints game.leagues_hegemon_member, game.league_members_hegemon_member immediate;
alter table game.leagues enable trigger leagues_guard; alter table game.league_members enable trigger league_members_guard;
set constraints game.leagues_hegemon_member, game.league_members_hegemon_member deferred;
-- Trésor de L : 1 000 oboles d'un robinet, garde du trésor levée.
alter table game.ledger_lines disable trigger ledger_lines_league_treasury;
with entry as (insert into game.ledger_entries (world_id, kind) values ('01900000-0000-7000-8000-000001230000', 'test.seed') returning id)
insert into game.ledger_lines (entry_id, account_id, amount)
select entry.id, a.id, case when a.league_id is null then -1000 else 1000 end from entry, game.accounts a
where a.world_id = '01900000-0000-7000-8000-000001230000'
  and (a.system_key = 'faucet_npc_purchases' or a.league_id = '00000000-0000-7000-8000-0000012300b1');
set constraints all immediate; set constraints all deferred;
alter table game.ledger_lines enable trigger ledger_lines_league_treasury;

create function pg_temp.account(holder text) returns uuid language sql as $$
  select id from game.accounts where world_id = '01900000-0000-7000-8000-000001230000'
    and case when holder like 'league%' then league_id = ('00000000-0000-7000-8000-0000012300b' || right(holder, 1))::uuid
             when holder like 'city%' then kind = 'treasury' and not npc_purse and league_id is null
               and city_id = ('01900000-0000-7000-8000-00000123000' || right(holder, 1))::uuid
             else system_key = holder end
$$;
create function pg_temp.balance(holder text) returns bigint language sql as $$
  select balance from game.accounts where id = pg_temp.account(holder)
$$;
-- Contribution du décret `k` de L (ou `league`) au conflit `conflict`, camp `side`, de `oboles`, payée par les lignes
-- `lines` (compte, montant ; par défaut, du trésor de la ligue au puits), et son décret appliqué (sauf `apply` faux), sous
-- le rôle de service ; puis les contrôles différés joués.
create function pg_temp.engage(k text, conflict text, oboles bigint, side text default 'declarer', league text default '1',
  lines text default null, apply boolean default true, meta_league text default null) returns text language sql as $$
  select format($s$do $d$ declare e uuid; begin
      perform set_config('role', 'oikos_service', true);
      insert into game.ledger_entries (world_id, kind, meta) values ('01900000-0000-7000-8000-000001230000', 'conflict.contribution',
        jsonb_build_object('leagueId', %L, 'decreeId', %L)) returning id into e;
      insert into game.league_conflict_contributions (world_id, conflict_id, league_id, decree_id, city_id, side, oboles, ledger_entry_id)
      values ('01900000-0000-7000-8000-000001230000', %L, %L, %L, '01900000-0000-7000-8000-000001230001', %L, %s, e);
      insert into game.ledger_lines (entry_id, account_id, amount) select e, a, m from (values %s) l (a, m);
      if %L then
        update game.decrees set status = 'applied', applied_at = now() where id = %L;
      end if;
      perform set_config('role', 'none', true);
      set constraints all immediate; set constraints all deferred;
    end $d$;$s$,
    coalesce(meta_league, '00000000-0000-7000-8000-0000012300b' || league), md5('decree-1230-' || k)::uuid,
    ('00000000-0000-7000-8000-0000012300e' || conflict)::uuid, ('00000000-0000-7000-8000-0000012300b' || league)::uuid,
    md5('decree-1230-' || k)::uuid, side, oboles,
    coalesce(lines, format('(%L::uuid, %s), (%L::uuid, %s)', pg_temp.account('league' || league), -oboles,
      pg_temp.account('sink_conflict_contributions'), oboles)), apply, md5('decree-1230-' || k)::uuid)
$$;
create function pg_temp.line(holder text, amount bigint) returns text language sql as $$
  select format('(%L::uuid, %s)', pg_temp.account(holder), amount)
$$;

-- Le décret, la ligue, le camp.
select throws_ok(pg_temp.engage('p', '1', 100), '23514', null, 'seul un décret de contribution de ligue engage le trésor');
select throws_ok(pg_temp.engage('k8', '1', 101), '23514', null, 'pour au plus le montant de son décret');
select throws_ok(pg_temp.engage('k8', '3', 100), '23514', null, 'au conflit et à la ligue que son décret désigne');
select throws_ok(pg_temp.engage('k3', '3', 100, 'declarer'), '23514', null, 'une ligue hors du conflit ne contribue pas');
select throws_ok(pg_temp.engage('k4', '4', 100), '23514', null, 'ni une ligue dont l''hégémon n''est dans aucun camp');
select throws_ok(pg_temp.engage('k6', '3', 100, 'declarer', '3'), '23514', null, 'ni une ligue dont la cité n''est pas l''hégémon');
select throws_ok(pg_temp.engage('k8', '1', 100, 'target'), '23514', null, 'elle compte au camp de sa ligue, pas à l''autre');
-- Les lignes de l'écriture.
select throws_ok(pg_temp.engage('k8', '1', 100, meta_league => '00000000-0000-7000-8000-0000012300b3'), '23001', null,
  'l''écriture nomme la ligue de la contribution');
select throws_ok(pg_temp.engage('k8', '1', 100, lines => pg_temp.line('league3', -100) || ',' || pg_temp.line('sink_conflict_contributions', 100)),
  '23514', null, 'le trésor d''une autre ligue ne paie pas pour elle');
select throws_ok(pg_temp.engage('k8', '1', 100, lines => pg_temp.line('league1', -100) || ',' || pg_temp.line('sink_public_works', 100)),
  '23001', null, 'les oboles vont au puits des contributions aux conflits');
select throws_ok(pg_temp.engage('k8', '1', 100, lines => pg_temp.line('league1', -90) || ',' || pg_temp.line('sink_conflict_contributions', 90)),
  '23001', null, 'toutes ses oboles, ni plus ni moins');
select throws_ok(pg_temp.engage('k8', '1', 100, lines => pg_temp.line('league1', -100) || ',' || pg_temp.line('sink_conflict_contributions', 99)
  || ',' || pg_temp.line('city1', 1)), '23001', null, 'en deux lignes exactement');
select throws_ok(pg_temp.engage('k8', '1', 100, apply => false), '23001', null, 'une contribution est l''effet de son décret appliqué');
-- La garde des décrets : appliqué avec sa contribution, caduc sans elle, sans jour de règlement.
create function pg_temp.as_service(statement text) returns void language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.settle(k text, status text, settled_day text default 'null') returns text language sql as $$
  select format('select pg_temp.as_service(%L)', format('update game.decrees set status = %L, settled_day = %s,
    applied_at = case when %L = ''applied'' then now() end where id = %L', status, settled_day, status, md5('decree-1230-' || k)::uuid))
$$;
select throws_ok(pg_temp.settle('k8', 'applied'), '23001', 'a league contribution to a conflict is applied with its payment, and lapses without one',
  'un décret ne s''applique pas sans sa contribution');
select throws_ok(pg_temp.settle('k8', 'lapsed', '200'), '23001', 'a league decree is settled once, now',
  'ni ne devient caduc avec un jour de règlement');
select throws_ok(replace(pg_temp.engage('k8', '1', 100, apply => false), 'perform set_config(''role'', ''none'', true);',
  'update game.decrees set status = ''lapsed'' where id = md5(''decree-1230-k8'')::uuid; perform set_config(''role'', ''none'', true);'),
  '23001', 'a league contribution to a conflict is applied with its payment, and lapses without one', 'ni caduc avec sa contribution');
select throws_ok(pg_temp.engage('k7', '5', 1), '23514', null, 'le score d''un camp reste un entier sûr');
-- Le versement : du trésor au puits, sans création de monnaie.
select lives_ok(pg_temp.engage('k1', '1', 600), 'l''hégémon engage 600 oboles du trésor de sa ligue');
select lives_ok(pg_temp.settle('k4', 'lapsed'), 'un décret que la ligue ne permet plus devient caduc, sans écriture');
select is(array[pg_temp.balance('league1'), pg_temp.balance('sink_conflict_contributions'),
  (select sum(balance)::bigint from game.accounts where world_id = '01900000-0000-7000-8000-000001230000')],
  array[400, 600, 0]::bigint[], 'le trésor verse au puits : ni création ni perte de monnaie');
select throws_ok(pg_temp.engage('k1', '1', 600), '23514', null, 'un décret n''engage le trésor qu''une fois');
select throws_ok(pg_temp.engage('k5', '1', 600), '23514', null, 'ni au-delà de ce que le trésor garde');
select throws_ok($t$do $d$ begin
    with e as (insert into game.ledger_entries (world_id, kind, meta) values ('01900000-0000-7000-8000-000001230000',
      'conflict.contribution', '{"leagueId": "00000000-0000-7000-8000-0000012300b1"}') returning id)
    insert into game.ledger_lines (entry_id, account_id, amount) select e.id, a, m from e,
      (values (pg_temp.account('league1'), -10), (pg_temp.account('sink_conflict_contributions'), 10)) l (a, m);
    set constraints all immediate;
  end $d$$t$, '23001', null, 'une écriture du trésor de ligue sans contribution est refusée');
-- Le score d'un camp compte la ligue : une contribution de maison qui le ferait sortir des entiers sûrs est refusée.
select throws_ok($t$do $d$ begin
    alter table game.conflict_contributions disable trigger conflict_contributions_guard;
    insert into game.conflict_contributions (world_id, conflict_id, house_id, city_id, side, oboles, supplies_oboles)
    values ('01900000-0000-7000-8000-000001230000', '00000000-0000-7000-8000-0000012300e1', '00000000-0000-7000-8000-0000012300a1',
      '01900000-0000-7000-8000-000001230001', 'declarer', 0, 9007199254740991 - 599);
    set constraints all immediate;
  end $d$$t$, '23514', 'the score of a camp stays a safe integer', 'avec les 600 oboles de la ligue, un camp reste un entier sûr');
-- La résolution compte la ligue ; un conflit fini ne reçoit plus rien.
alter table game.conflict_contributions disable trigger user;
insert into game.conflict_contributions (world_id, conflict_id, house_id, city_id, side, oboles, supplies_oboles)
values ('01900000-0000-7000-8000-000001230000', '00000000-0000-7000-8000-0000012300e1', '00000000-0000-7000-8000-0000012300a1',
  '01900000-0000-7000-8000-000001230002', 'target', 0, 500);
alter table game.conflict_contributions enable trigger user;
alter table game.conflicts disable trigger conflicts_end_guard;
update game.conflicts set ended_at = now(), ended_day = 200, outcome = 'expired' where id = '00000000-0000-7000-8000-0000012300e1';
alter table game.conflicts enable trigger conflicts_end_guard;
create function pg_temp.resolve(declarer integer, winner text) returns text language sql as $$
  select format('select pg_temp.as_service(%L)', format('insert into game.conflict_resolutions (conflict_id, world_id,
    outcome, resolved_day, declarer_score, target_score, winner_side, tribute_share_bps, tribute_oboles) values
    (%L, %L, %L, 200, %s, 500, %L, 0, 0)', '00000000-0000-7000-8000-0000012300e1', '01900000-0000-7000-8000-000001230000',
    'expired', declarer, winner))
$$;
select throws_ok(pg_temp.resolve(0, 'target'), '23514', null, 'la résolution n''ignore pas la contribution de la ligue');
select lives_ok(pg_temp.resolve(600, 'declarer'), 'le camp de la ligue l''emporte, 600 contre 500');
select throws_ok(pg_temp.engage('k8', '1', 100), '23514', null, 'un conflit fini ne reçoit plus de contribution de ligue');
-- Aucun joueur ne lit ni n'écrit ces contributions ; le service ne les change plus.
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000012300a1", "role": "authenticated"}';
select throws_ok($$select count(*) from game.league_conflict_contributions$$, '42501', null,
  'l''archonte de la cité hégémon ne lit pas la table, ni aucun joueur');
select throws_ok($$insert into game.league_conflict_contributions (world_id, conflict_id, league_id, decree_id, city_id, side,
  oboles, ledger_entry_id) values ('01900000-0000-7000-8000-000001230000', '00000000-0000-7000-8000-0000012300e5',
  '00000000-0000-7000-8000-0000012300b1', md5('decree-1230-k7')::uuid, '01900000-0000-7000-8000-000001230001', 'declarer', 1,
  gen_random_uuid())$$, '42501', null, 'et n''en écrit aucune');
reset role;
select throws_ok($$update game.league_conflict_contributions set oboles = 1$$, '23001', null, 'une contribution de ligue ne change plus');

select * from finish();
rollback;
