begin;
select plan(10);

-- Timè des contributeurs d'un conflit (4.1, 6.5, #742), migration 1325. Kallistè (f1) a déclaré e1, fini et résolu par
-- la clôture en cours, e2, en cours, et e3, résolu par une clôture précédente, à Elaia (f2). Alice a contribué deux fois
-- à e1 (c1 puis c2) et une fois à e2 (c4) et à e3 (c5), Bruno une fois à e1 (c3). Tout posé gardes levées ; les lignes de
-- Timè sont écrites sous le rôle de service.
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-00000742c400', '{}');
insert into game.worlds (id, slug, name) values ('01900000-0000-7000-8000-0000007424f0', 'honneur', 'Honneur');
insert into game.cities (id, world_id, slug, name)
select ('01900000-0000-7000-8000-0000007424f' || n)::uuid, '01900000-0000-7000-8000-0000007424f0', 'c' || n, 'C' || n
from generate_series(1, 2) n;
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000007424a' || n)::uuid, 'honor-' || n || '@example.test' from generate_series(1, 2) n;
insert into game.houses (id, world_id, user_id, name, blazon)
select ('00000000-0000-7000-8000-0000007424a' || n)::uuid, '01900000-0000-7000-8000-0000007424f0',
  ('00000000-0000-4000-8000-0000007424a' || n)::uuid, (array['Alcméonides', 'Bouzyges'])[n], '{}' from generate_series(1, 2) n;
alter table game.elections disable trigger elections_guard;
alter table game.offices disable trigger offices_guard;
alter table game.decrees disable trigger decrees_guard;
alter table game.conflicts disable trigger conflicts_guard;
alter table game.conflicts disable trigger conflicts_end_guard;
alter table game.conflict_contributions disable trigger conflict_contributions_guard;
alter table game.conflict_contributions disable trigger conflict_contributions_settled;
alter table game.conflict_resolutions disable trigger conflict_resolutions_guard;
alter table game.conflict_resolutions disable trigger conflict_resolutions_tribute_paid;
insert into game.elections (id, world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at, tallied_at)
values (md5('office-7424')::uuid, '01900000-0000-7000-8000-0000007424f0', '01900000-0000-7000-8000-0000007424f1', 'archon',
  now() - interval '8 days', now() - interval '4 days', now() - interval '1 day', now() + interval '27 days', now());
insert into game.offices (id, world_id, city_id, office, house_id, election_id, starts_at, ends_at)
select id, world_id, city_id, office, '00000000-0000-7000-8000-0000007424a1', id, voting_closes_at, term_ends_at
from game.elections where id = md5('office-7424')::uuid;
insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at, voting_closes_at,
  quorum_bps, status, tallied_at, electorate, votes_for, votes_against)
select md5('decree-7424-' || n)::uuid, '01900000-0000-7000-8000-0000007424f0', '01900000-0000-7000-8000-0000007424f1',
  'conflict_declare', '{}', md5('office-7424')::uuid, '00000000-0000-7000-8000-0000007424a1', now() - interval '6 days',
  now() - interval '4 days', 0, 'adopted', now() - interval '4 days', 0, 0, 0
from generate_series(1, 3) n;
insert into game.conflicts (id, world_id, kind, declaration_decree_id, declaring_city_id, target_city_id, effect_bps, start_day,
  end_day, ended_at, ended_day, outcome)
select ('00000000-0000-7000-8000-0000007424e' || n)::uuid, '01900000-0000-7000-8000-0000007424f0', 'blockade',
  md5('decree-7424-' || n)::uuid, '01900000-0000-7000-8000-0000007424f1', '01900000-0000-7000-8000-0000007424f2', 0, 100, 107,
  case n when 1 then now() when 3 then now() - interval '1 day' end, case when n <> 2 then 107 - n + 1 end,
  case when n <> 2 then 'expired' end
from generate_series(1, 3) n;
insert into game.conflict_contributions (id, world_id, conflict_id, house_id, city_id, side, oboles, supplies_oboles)
select ('00000000-0000-7000-8000-0000007424c' || c)::uuid, '01900000-0000-7000-8000-0000007424f0',
  ('00000000-0000-7000-8000-0000007424e' || e)::uuid, ('00000000-0000-7000-8000-0000007424a' || h)::uuid,
  '01900000-0000-7000-8000-0000007424f1', 'declarer', 0, 10
from (values (1, 1, 1), (2, 1, 1), (3, 1, 2), (4, 2, 1), (5, 3, 1)) x (c, e, h);
insert into game.conflict_resolutions (conflict_id, world_id, outcome, resolved_day, declarer_score, target_score, winner_side,
  tribute_share_bps, tribute_oboles, created_at)
values ('00000000-0000-7000-8000-0000007424e1', '01900000-0000-7000-8000-0000007424f0', 'expired', 107, 30, 0, 'declarer', 0, 0, now()),
  ('00000000-0000-7000-8000-0000007424e3', '01900000-0000-7000-8000-0000007424f0', 'expired', 105, 10, 0, 'declarer', 0, 0,
   now() - interval '1 day');
alter table game.elections enable trigger elections_guard;
alter table game.offices enable trigger offices_guard;
alter table game.decrees enable trigger decrees_guard;
alter table game.conflicts enable trigger conflicts_guard;
alter table game.conflicts enable trigger conflicts_end_guard;
alter table game.conflict_contributions enable trigger conflict_contributions_guard;
alter table game.conflict_contributions enable trigger conflict_contributions_settled;
alter table game.conflict_resolutions enable trigger conflict_resolutions_guard;
alter table game.conflict_resolutions enable trigger conflict_resolutions_tribute_paid;

create function pg_temp.as_service(statement text) returns void language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  execute statement;
  perform set_config('role', 'none', true);
end $$;
-- Ligne de Timè `amount` pour la maison `house`, au motif `conflict_contribution`, de référence la contribution `c`.
create function pg_temp.credit(house integer, c integer, amount integer default 3, day integer default 107)
returns text language sql as $$
  select format($s$select pg_temp.as_service($q$insert into game.honor_ledger (world_id, house_id, amount, reason, reference, game_day)
    values ('01900000-0000-7000-8000-0000007424f0', %L, %s, 'conflict_contribution', %L, %s)$q$)$s$,
    ('00000000-0000-7000-8000-0000007424a' || house)::uuid, amount, ('00000000-0000-7000-8000-0000007424c' || c)::uuid, day)
$$;

select throws_ok(pg_temp.credit(1, 1, 3, 106), '23001', null, 'la Timè est du jour de la résolution, pas d''un autre');
select lives_ok(pg_temp.credit(1, 1), 'Alice gagne la Timè d''e1, résolu, sur sa première contribution');
select is((select honor from game.honor where house_id = '00000000-0000-7000-8000-0000007424a1'), 3::bigint, 'sa Timè monte');
select throws_ok(pg_temp.credit(1, 1), '23505', null, 'une fois seulement');
select throws_ok(pg_temp.credit(1, 2), '23001', null, 'et pas une seconde fois sur sa seconde contribution');
select throws_ok(pg_temp.credit(2, 1), '23001', null, 'Bruno ne gagne rien sur la contribution d''Alice');
select throws_ok(pg_temp.credit(1, 4), '23001', null, 'ni Alice sur e2, en cours');
select throws_ok(pg_temp.credit(1, 5, 3, 105), '23001', null, 'ni sur e3, résolu par une clôture précédente');
select throws_ok(pg_temp.credit(2, 3, -3), '23001', null, 'une contribution ne fait pas baisser la Timè');
insert into game.daily_closes (world_id, game_day, close_at, config_version_id)
values ('01900000-0000-7000-8000-0000007424f0', 107, now(), '00000000-0000-7000-8000-00000742c400');
select throws_ok(pg_temp.credit(2, 3), '23001', 'a conflict contribution is credited before its close is recorded',
  'rien après la clôture enregistrée');

select * from finish();
rollback;
