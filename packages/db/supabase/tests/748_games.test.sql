begin;
select plan(39);

-- Jeux de l'Olympiade (#748). Un monde à lui, deux cités, Kallistè (k) et Halos (h). Alice (a) et Bob (b) sont des
-- maisons de joueur, Phédon (f) une maison dont le compte est exclu, Eudore (e) une maison PNJ. L'Olympiade 0 (jours 4
-- à 115) est conclue par la clôture du jour 116, pas encore enregistrée. À Kallistè, une ligue et la banque d'Alice ont
-- leur trésor, à côté de la bourse des PNJ. Un second monde (w) a sa clôture du jour 116 et un rang ancien de Dion (d).
-- Les gardes immédiates de ces trésors sont levées : seule celle des Jeux juge.
insert into game.worlds (id, slug, name) values ('01900000-0000-7000-8000-0000000748f0', 'jeux', 'Jeux');
insert into game.cities (id, world_id, slug, name) values
  ('01900000-0000-7000-8000-0000000748c1', '01900000-0000-7000-8000-0000000748f0', 'kalliste', 'Kallistè'),
  ('01900000-0000-7000-8000-0000000748c2', '01900000-0000-7000-8000-0000000748f0', 'halos', 'Halos');
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000748a' || n)::uuid, 'jeux-' || n || '@example.test' from unnest(array['a', 'b', 'f', '8', '9']) n;
insert into game.houses (id, world_id, user_id, name, blazon, kind)
select ('00000000-0000-7000-8000-0000000748' || n || '1')::uuid, '01900000-0000-7000-8000-0000000748f0',
       case when kind = 'npc' then null else ('00000000-0000-4000-8000-0000000748a' || n)::uuid end, 'Maison ' || n, '{}', kind
from (values ('a', 'player'), ('b', 'player'), ('f', 'player'), ('e', 'npc')) h (n, kind);
insert into game.accounts (id, world_id, kind, house_id)
select ('00000000-0000-7000-8000-0000000748' || n || 'a')::uuid, '01900000-0000-7000-8000-0000000748f0', 'house',
       ('00000000-0000-7000-8000-0000000748' || n || '1')::uuid
from unnest(array['a', 'b', 'f', 'e']) n;
insert into admin.sanctions (user_id, kind, reason, author_id, validated_by) values
  ('00000000-0000-4000-8000-0000000748af', 'ban', 'Fraude', '00000000-0000-4000-8000-0000000748a8', '00000000-0000-4000-8000-0000000748a9');
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-00000000c748', '{}');
alter table game.ledger_lines disable trigger ledger_lines_npc_purse_credit, disable trigger ledger_lines_league_treasury,
  disable trigger ledger_lines_bank_vault;
do $$ begin
  alter table game.elections disable trigger elections_guard; alter table game.offices disable trigger offices_guard;
  alter table game.decrees disable trigger decrees_guard; alter table game.leagues disable trigger leagues_guard;
  alter table game.banks disable trigger banks_guard, disable trigger banks_chartered;
end $$;
insert into game.elections (id, world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at, tallied_at)
values (md5('office-748')::uuid, '01900000-0000-7000-8000-0000000748f0', '01900000-0000-7000-8000-0000000748c1', 'archon',
  now() - interval '8 days', now() - interval '4 days', now() - interval '1 day', now() + interval '27 days', now());
insert into game.offices (id, world_id, city_id, office, house_id, election_id, starts_at, ends_at)
select id, world_id, city_id, office, '00000000-0000-7000-8000-0000000748a1', id, voting_closes_at, term_ends_at
from game.elections where id = md5('office-748')::uuid;
insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at, voting_closes_at,
  quorum_bps, status, tallied_at, electorate, votes_for, votes_against)
values (md5('decree-748')::uuid, '01900000-0000-7000-8000-0000000748f0', '01900000-0000-7000-8000-0000000748c1', 'league_found',
  '{"name": "Ligue"}', md5('office-748')::uuid, '00000000-0000-7000-8000-0000000748a1', now() - interval '6 days',
  now() - interval '4 days', 0, 'adopted', now() - interval '4 days', 0, 0, 0);
insert into game.leagues (world_id, name, hegemon_city_id, founding_decree_id)
values ('01900000-0000-7000-8000-0000000748f0', 'Ligue', '01900000-0000-7000-8000-0000000748c1', md5('decree-748')::uuid);
insert into game.banks (world_id, city_id, house_id, name, deposit_rate_bps, loan_rate_bps, charter_fee)
values ('01900000-0000-7000-8000-0000000748f0', '01900000-0000-7000-8000-0000000748c1', '00000000-0000-7000-8000-0000000748a1',
  'Banque', 100, 500, 0);
insert into game.worlds (id, slug, name) values ('01900000-0000-7000-8000-0000000748f9', 'ailleurs', 'Ailleurs');
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000748ad', 'jeux-d@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values
  ('00000000-0000-7000-8000-0000000748d1', '01900000-0000-7000-8000-0000000748f9', '00000000-0000-4000-8000-0000000748ad', 'Maison d', '{}');
insert into game.daily_closes (world_id, game_day, close_at, config_version_id)
values ('01900000-0000-7000-8000-0000000748f9', 116, now() - interval '1 day', '00000000-0000-7000-8000-00000000c748');
alter table game.games_results disable trigger games_results_guard;
set constraints game.games_results_played_close immediate;
insert into game.games_results (id, world_id, olympiad, first_day, last_day, concluded_day, event, rank, house_id, score, reward, created_at)
values ('00000000-0000-7000-8000-0000000748d9', '01900000-0000-7000-8000-0000000748f9', 0, 4, 115, 116, 'sea_hours', 1,
  '00000000-0000-7000-8000-0000000748d1', 5, 0, now() - interval '1 day');
set constraints game.games_results_played_close deferred;
alter table game.games_results enable trigger games_results_guard;

create function pg_temp.account(key text) returns uuid language sql as $$
  select id from game.accounts where world_id = '01900000-0000-7000-8000-0000000748f0' and system_key = key
$$;
create function pg_temp.treasury(city text) returns uuid language sql as $$
  select id from game.accounts where kind = 'treasury' and not npc_purse and bank_id is null and league_id is null
    and city_id = ('01900000-0000-7000-8000-0000000748' || city)::uuid
$$;
create function pg_temp.balance(id uuid) returns bigint language sql as $$ select balance from game.accounts a where a.id = $1 $$;
create function pg_temp.as_service(statement text) returns void language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  execute statement;
  perform set_config('role', 'none', true);
end $$;
-- Le rang `rank` de l'épreuve `event`, pour la maison `house` ou la cité `city`, sous le rôle de service. Une récompense
-- non nulle est payée par une écriture `kind` aux lignes (robinet, `-paid`) et (`payee`, `paid`), puis les contrôles
-- différés de l'écriture sont forcés ; un titre suit si `title` est donné.
create function pg_temp.rank(event text, rank integer, house text default null, city text default null,
  reward bigint default 0, paid bigint default null, payee uuid default null, kind text default 'games.reward',
  title text default null, score bigint default 100, last_day integer default 115, olympiad integer default 0,
  faucet uuid default null) returns text language sql as $$
  select format($s$select pg_temp.as_service($q$
    with entry as (insert into game.ledger_entries (world_id, kind) select '01900000-0000-7000-8000-0000000748f0', %L where %s > 0
                   returning id),
    lines as (insert into game.ledger_lines (entry_id, account_id, amount)
      select id, %L::uuid, -%s from entry union all select id, %L::uuid, %s from entry),
    result as (insert into game.games_results (world_id, olympiad, first_day, last_day, concluded_day, event, rank, house_id,
                 city_id, score, reward, ledger_entry_id)
      select '01900000-0000-7000-8000-0000000748f0', %s, 4, %s, 116, %L, %s, %L, %L, %s, %s, (select id from entry)
      returning id)
    insert into game.titles (world_id, result_id, title) select '01900000-0000-7000-8000-0000000748f0', id, %L from result
      where %L is not null; set constraints game.ledger_lines_games_reward immediate$q$)$s$,
    kind, coalesce(paid, reward), coalesce(faucet, pg_temp.account('faucet_games_rewards')), coalesce(paid, reward),
    coalesce(payee, case when house is not null then ('00000000-0000-7000-8000-0000000748' || house || 'a')::uuid
                         else pg_temp.treasury(city) end), coalesce(paid, reward),
    olympiad, last_day, event, rank, ('00000000-0000-7000-8000-0000000748' || house || '1')::uuid,
    ('01900000-0000-7000-8000-0000000748' || city)::uuid, score, reward, title, title)
$$;
create function pg_temp.misshapen(statement text, description text) returns text language sql as $$
  select throws_ok(statement, '23001', 'a games reward is paid by its own entry, from the games faucet to the ranked house or city',
    description)
$$;

select is((select allow_negative from game.system_account_kinds where key = 'faucet_games_rewards'), true,
  'le robinet des Jeux au catalogue, débiteur');
select ok(not exists (select 1 from pg_roles r, unnest(array['game.guard_games_result()', 'game.check_games_reward_entry()']) f
  where has_function_privilege(r.oid, f::regprocedure, 'execute') and r.rolname in ('anon', 'authenticated', 'oikos_service')),
  'personne n''exécute les gardes');

-- Les rangs payés : le robinet crée la récompense, à la trésorerie de la maison ou au trésor de la cité.
select lives_ok(pg_temp.rank('operating_result', 1, house => 'a', reward => 500, title => 'victor'), 'Alice, première, 500 oboles et un titre');
select lives_ok(pg_temp.rank('operating_result', 2, house => 'b'), 'Bob, second, sans récompense ni titre');
select lives_ok(pg_temp.rank('festival_spending', 1, city => 'c2', reward => 300, title => 'victor'), 'Halos, première des fêtes');
select is(array[pg_temp.balance('00000000-0000-7000-8000-0000000748aa'), pg_temp.balance('00000000-0000-7000-8000-0000000748ba'),
  pg_temp.balance(pg_temp.treasury('c2')), pg_temp.balance(pg_temp.account('faucet_games_rewards'))],
  array[500, 0, 300, -800]::bigint[], 'le robinet crée 800 oboles, à Alice et à Halos');
select is((select string_agg(r.event || ':' || r.rank || ':' || t.title, ' ' order by r.event) from game.titles t
  join game.games_results r on r.id = t.result_id), 'festival_spending:1:victor operating_result:1:victor', 'deux titres, avec leur rang');

-- Forme de l'écriture : son montant, son bénéficiaire, sa nature, ses deux lignes.
select pg_temp.misshapen(pg_temp.rank('sea_hours', 1, house => 'a', reward => 500, paid => 400), 'pas d''autre montant que la récompense');
select pg_temp.misshapen(pg_temp.rank('sea_hours', 1, house => 'a', reward => 500, payee => '00000000-0000-7000-8000-0000000748ba'),
  'pas à une autre maison que la classée');
select pg_temp.misshapen(pg_temp.rank('festival_spending', 2, city => 'c1', reward => 50, payee => pg_temp.treasury('c2')),
  'pas au trésor d''une autre cité');
select throws_ok(pg_temp.rank('sea_hours', 1, house => 'a', reward => 500, kind => 'merchant.trade'), '23001',
  'a games reward is paid by its own entry', 'pas par une écriture d''une autre nature');
select pg_temp.misshapen(format($$select pg_temp.as_service($q$
  with entry as (insert into game.ledger_entries (world_id, kind) values ('01900000-0000-7000-8000-0000000748f0', 'games.reward') returning id)
  insert into game.ledger_lines (entry_id, account_id, amount)
    select id, '00000000-0000-7000-8000-0000000748aa'::uuid, 10 from entry union all select id, %L::uuid, -10 from entry;
  set constraints game.ledger_lines_games_reward immediate$q$)$$, pg_temp.account('faucet_games_rewards')),
  'pas d''écriture des Jeux sans rang');
select throws_ok(pg_temp.rank('sea_hours', 1, house => 'a', reward => 500, paid => 0), '23514', null,
  'pas de récompense sans écriture');

select pg_temp.misshapen(pg_temp.rank('sea_hours', 1, house => 'a', reward => 500,
  faucet => (select id from game.accounts where world_id = '01900000-0000-7000-8000-0000000748f9' and system_key = 'faucet_games_rewards')),
  'pas par le robinet d''un autre monde');
select pg_temp.misshapen(pg_temp.rank('festival_spending', 2, city => 'c1', reward => 50, payee => a.id), 'pas au trésor ' || what)
from (select id, case when npc_purse then 'de la bourse des PNJ' when bank_id is not null then 'd''une banque' else 'd''une ligue' end
      from game.accounts where city_id = '01900000-0000-7000-8000-0000000748c1' and (npc_purse or bank_id is not null or league_id is not null)
      order by 2) a (id, what);
select pg_temp.misshapen(format($$select pg_temp.as_service($q$
  with entry as (insert into game.ledger_entries (world_id, kind) values ('01900000-0000-7000-8000-0000000748f0', 'games.reward') returning id),
  lines as (insert into game.ledger_lines (entry_id, account_id, amount)
    select id, a, v from entry, (values (%L::uuid, -500), ('00000000-0000-7000-8000-0000000748aa'::uuid, 500),
                                        (%1$L::uuid, -1), ('00000000-0000-7000-8000-0000000748ba'::uuid, 1)) l (a, v))
  insert into game.games_results (world_id, olympiad, first_day, last_day, concluded_day, event, rank, house_id, score, reward,
    ledger_entry_id)
  select '01900000-0000-7000-8000-0000000748f0', 0, 4, 115, 116, 'sea_hours', 1, '00000000-0000-7000-8000-0000000748a1', 9, 500, id
  from entry; set constraints game.ledger_lines_games_reward immediate$q$)$$, pg_temp.account('faucet_games_rewards')),
  'deux lignes exactement, pas quatre');
select throws_ok($$select pg_temp.as_service($q$
  with entry as (insert into game.ledger_entries (world_id, kind) values ('01900000-0000-7000-8000-0000000748f9', 'games.reward') returning id)
  insert into game.games_results (world_id, olympiad, first_day, last_day, concluded_day, event, rank, house_id, score, reward,
    ledger_entry_id)
  select '01900000-0000-7000-8000-0000000748f0', 0, 4, 115, 116, 'sea_hours', 1, '00000000-0000-7000-8000-0000000748a1', 9, 500, id
  from entry$q$)$$, '23001', 'a games reward is paid by its own entry', 'pas par une écriture d''un autre monde');

-- Qui peut être classé, et comment.
select throws_ok(pg_temp.rank('sea_hours', 1, house => 'e'), '23514', 'a games rank goes to a player house that is not banned',
  'pas de maison PNJ');
select throws_ok(pg_temp.rank('sea_hours', 1, house => 'f'), '23514', 'a games rank goes to a player house that is not banned',
  'pas de maison exclue');
select throws_ok(pg_temp.rank('sea_hours', 1, city => 'c1'), '23514', null, 'une épreuve de maison ne classe pas une cité');
select throws_ok(pg_temp.rank('festival_spending', 2, house => 'a'), '23514', null, 'une épreuve de cité ne classe pas une maison');
select throws_ok(pg_temp.rank('operating_result', 1, house => 'b'), '23505', null, 'un rang une fois');
select throws_ok(pg_temp.rank('operating_result', 3, house => 'a'), '23505', null, 'une maison une fois par épreuve');
select throws_ok(pg_temp.rank('sea_hours', 1, house => 'a', score => 0), '23514', null, 'pas de score nul');
select throws_ok(pg_temp.rank('sea_hours', 11, house => 'a'), '23514', null, 'dix rangs au plus');
select throws_ok(pg_temp.rank('sea_hours', 1, house => 'a', last_day => 116), '23514', null, 'une Olympiade finie avant sa clôture');
select throws_ok(pg_temp.rank('sea_hours', 1, house => 'a', title => 'Vainqueur'), '23514', null, 'un titre est un identifiant');
select throws_ok(pg_temp.rank('sea_hours', 1, house => 'a', olympiad => 1), '23514', null, 'une Olympiade et ses jours se répondent');
select throws_ok($$select pg_temp.as_service('insert into game.titles (world_id, result_id, title)
  values (''01900000-0000-7000-8000-0000000748f9'', ''00000000-0000-7000-8000-0000000748d9'', ''victor'')')$$,
  '23001', 'a title is won with its rank', 'un titre ne s''ajoute pas plus tard à un rang ancien');
select throws_ok($$insert into game.domain_events (type, payload) select 'GamesConcluded', jsonb_build_object('worldId',
  '01900000-0000-7000-8000-0000000748f0', 'olympiad', 0, 'results', r) from (values ('[]'::jsonb), ('[1]')) v (r)$$,
  '23505', null, 'une Olympiade d''un monde n''est conclue qu''une fois');
select lives_ok($$insert into game.domain_events (type, payload) select 'GamesConcluded', jsonb_build_object('worldId', w, 'olympiad', o)
  from (values ('01900000-0000-7000-8000-0000000748f0', 0), ('01900000-0000-7000-8000-0000000748f0', 1),
               ('01900000-0000-7000-8000-0000000748f9', 0)) v (w, o)$$, 'une par Olympiade et par monde');

-- La clôture du jour 116 enregistrée, son palmarès est clos ; rien n'en change.
insert into game.daily_closes (world_id, game_day, close_at, config_version_id)
values ('01900000-0000-7000-8000-0000000748f0', 116, now(), '00000000-0000-7000-8000-00000000c748');
select lives_ok('set constraints game.games_results_played_close immediate', 'chaque rang a sa clôture');
select throws_ok(pg_temp.rank('sea_hours', 1, house => 'a'), '23001', 'a games rank is concluded before its close is recorded',
  'pas de rang après la clôture');
select throws_ok($$update game.games_results set reward = 0$$, '23001', null, 'un rang ne change pas');
select throws_ok($$delete from game.titles$$, '23001', null, 'un titre ne se perd pas');
select throws_ok($$select pg_temp.as_service('update game.titles set title = ''bought''')$$, '42501', null,
  'le service ne change aucun titre');
select throws_ok($$set local role authenticated; insert into game.titles (world_id, result_id, title)
  select world_id, id, 'bought' from game.games_results$$, '42501', null, 'un joueur n''écrit aucun titre');

select * from finish();
rollback;
