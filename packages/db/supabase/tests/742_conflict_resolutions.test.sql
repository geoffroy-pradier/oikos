begin;
select plan(30);

-- Résolution des conflits et tribut (6.5, 5.5, #742), migration 1320. Embargo e1 : f1 et f4 déclarent (300 et 100), f2
-- (trésor 1 005) et f3 (rien) sont visés (250) ; f5 hors du conflit. e2 fini par la paix, e3 en cours, e4 fini la veille.
-- Tout posé gardes levées ; résolutions et tributs écrits sous le rôle de service, contrôles différés joués aussitôt.
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-00000742c300', '{}');
insert into game.worlds (id, slug, name) values ('01900000-0000-7000-8000-0000007423f0', 'resolutions', 'Résolutions');
insert into game.cities (id, world_id, slug, name)
select ('01900000-0000-7000-8000-0000007423f' || n)::uuid, '01900000-0000-7000-8000-0000007423f0', 'c' || n, 'C' || n
from generate_series(1, 5) n;
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000007423a' || n)::uuid, 'resolutions-' || n || '@example.test' from generate_series(1, 3) n;
insert into game.houses (id, world_id, user_id, name, blazon)
select ('00000000-0000-7000-8000-0000007423a' || n)::uuid, '01900000-0000-7000-8000-0000007423f0',
  ('00000000-0000-4000-8000-0000007423a' || n)::uuid, (array['Alcméonides', 'Bouzyges', 'Céphalides'])[n], '{}'
from generate_series(1, 3) n;
with entry as (insert into game.ledger_entries (world_id, kind) values ('01900000-0000-7000-8000-0000007423f0', 'test.seed') returning id)
insert into game.ledger_lines (entry_id, account_id, amount)
select entry.id, a.id, case when a.kind = 'treasury' then 1005 else -1005 end from entry, game.accounts a
where a.world_id = '01900000-0000-7000-8000-0000007423f0'
  and (a.system_key = 'faucet_npc_purchases' or (a.kind = 'treasury' and not a.npc_purse and a.city_id = '01900000-0000-7000-8000-0000007423f2'));
alter table game.elections disable trigger user; alter table game.offices disable trigger user; alter table game.decrees disable trigger user;
alter table game.conflicts disable trigger user; alter table game.conflict_contributions disable trigger user;
alter table game.leagues disable trigger leagues_guard; alter table game.banks disable trigger banks_guard, disable trigger banks_chartered;
insert into game.elections (id, world_id, city_id, office, candidacy_opens_at, voting_opens_at, voting_closes_at, term_ends_at, tallied_at)
values (md5('office-7423')::uuid, '01900000-0000-7000-8000-0000007423f0', '01900000-0000-7000-8000-0000007423f1', 'archon',
  now() - interval '8 days', now() - interval '4 days', now() - interval '1 day', now() + interval '27 days', now());
insert into game.offices (id, world_id, city_id, office, house_id, election_id, starts_at, ends_at)
select id, world_id, city_id, office, '00000000-0000-7000-8000-0000007423a1', id, voting_closes_at, term_ends_at
from game.elections where id = md5('office-7423')::uuid;
insert into game.decrees (id, world_id, city_id, model, params, office_id, proposed_by, proposed_at, voting_closes_at, quorum_bps, status, tallied_at, electorate, votes_for, votes_against)
select md5('decree-7423-' || n)::uuid, '01900000-0000-7000-8000-0000007423f0', '01900000-0000-7000-8000-0000007423f1', m,
  '{}', md5('office-7423')::uuid, '00000000-0000-7000-8000-0000007423a1', now() - interval '6 days', now() - interval '4 days', 0, 'adopted', now() - interval '4 days', 0, 0, 0
from (values ('1', 'conflict_declare'), ('2', 'conflict_declare'), ('3', 'conflict_declare'), ('4', 'conflict_declare'), ('p', 'conflict_peace'), ('l', 'league_found')) d (n, m);
insert into game.conflicts (id, world_id, kind, declaration_decree_id, declaring_city_id, target_city_id, effect_bps, start_day, end_day, ended_at, ended_day, outcome, peace_decree_id)
select ('00000000-0000-7000-8000-0000007423e' || n)::uuid, '01900000-0000-7000-8000-0000007423f0', 'embargo',
  md5('decree-7423-' || n)::uuid, '01900000-0000-7000-8000-0000007423f1', '01900000-0000-7000-8000-0000007423f2', 0, 100, 107,
  case n when '3' then null when '4' then now() - interval '1 day' else now() end, case when n <> '3' then 107 end,
  case n when '3' then null when '2' then 'peace' else 'expired' end, case when n = '2' then md5('decree-7423-p')::uuid end
from (values ('1'), ('2'), ('3'), ('4')) c (n);
insert into game.conflict_sides (conflict_id, world_id, city_id, side)
select ('00000000-0000-7000-8000-0000007423e' || c)::uuid, '01900000-0000-7000-8000-0000007423f0',
  ('01900000-0000-7000-8000-0000007423f' || t)::uuid, case when t in (1, 4) then 'declarer' else 'target' end
from generate_series(1, 4) c cross join generate_series(1, 4) t where c = 1 or t in (1, 2);
insert into game.conflict_contributions (world_id, conflict_id, house_id, city_id, side, oboles, supplies_oboles)
select '01900000-0000-7000-8000-0000007423f0', ('00000000-0000-7000-8000-0000007423e' || c)::uuid,
  ('00000000-0000-7000-8000-0000007423a' || h)::uuid, ('01900000-0000-7000-8000-0000007423f' || t)::uuid, s, 0, v
from (values ('1', 1, 1, 'declarer', 300), ('1', 2, 4, 'declarer', 100), ('1', 3, 2, 'target', 250), ('2', 1, 1, 'declarer', 10), ('2', 3, 2, 'target', 5)) x (c, h, t, s, v);
insert into game.leagues (world_id, name, hegemon_city_id, founding_decree_id)
values ('01900000-0000-7000-8000-0000007423f0', 'Ligue', '01900000-0000-7000-8000-0000007423f1', md5('decree-7423-l')::uuid);
alter table game.league_members disable trigger league_members_guard;
insert into game.league_members (league_id, world_id, city_id, entry_decree_id)
select id, world_id, hegemon_city_id, founding_decree_id from game.leagues where world_id = '01900000-0000-7000-8000-0000007423f0';
alter table game.league_members enable trigger league_members_guard;
insert into game.banks (world_id, city_id, house_id, name, deposit_rate_bps, loan_rate_bps, charter_fee) values
  ('01900000-0000-7000-8000-0000007423f0', '01900000-0000-7000-8000-0000007423f1', '00000000-0000-7000-8000-0000007423a1', 'Banque', 100, 500, 0);
alter table game.elections enable trigger user; alter table game.offices enable trigger user; alter table game.decrees enable trigger user;
alter table game.conflicts enable trigger user; alter table game.conflict_contributions enable trigger user;
set constraints game.leagues_hegemon_member, game.league_members_hegemon_member immediate;
alter table game.leagues enable trigger leagues_guard;
set constraints game.leagues_hegemon_member, game.league_members_hegemon_member deferred;
alter table game.banks enable trigger banks_guard, enable trigger banks_chartered;

create function pg_temp.as_service(statement text) returns void language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.treasury(city integer, purse boolean default false) returns uuid language sql as $$
  select id from game.accounts where kind = 'treasury' and npc_purse = purse and bank_id is null and league_id is null
    and city_id = ('01900000-0000-7000-8000-0000007423f' || city)::uuid
$$;
create function pg_temp.balance(city integer) returns bigint language sql as $$
  select balance from game.accounts where id = pg_temp.treasury(city)
$$;
-- Résolution du conflit `conflict` (scores, vainqueur, part, tribut), puis l'écriture du tribut aux lignes `lines`
-- (trésor, montant), sous le rôle de service, contrôles différés joués aussitôt.
create function pg_temp.resolve(conflict text, declarer integer, target integer, winner text, tribute integer,
  lines text default '', share integer default 1000, outcome text default 'expired', day integer default 107,
  meta text default null) returns text language sql as $$
  select 'select pg_temp.as_service(' || quote_literal(format($s$do $d$ declare e uuid; begin
      if %s > 0 or %L <> '' then
        insert into game.ledger_entries (world_id, kind, meta) values ('01900000-0000-7000-8000-0000007423f0', 'conflict.tribute',
          jsonb_build_object('conflictId', %L)) returning id into e;
      end if;
      insert into game.conflict_resolutions (conflict_id, world_id, outcome, resolved_day, declarer_score, target_score,
        winner_side, tribute_share_bps, tribute_oboles, ledger_entry_id)
      values (%L, '01900000-0000-7000-8000-0000007423f0', %L, %s, %s, %s, %L, %s, %s, e);
      insert into game.ledger_lines (entry_id, account_id, amount)
      select e, a, m from (values %s) l (a, m) where e is not null;
      set constraints all immediate; set constraints all deferred;
    end $d$;$s$, tribute, lines, ('00000000-0000-7000-8000-0000007423e' || coalesce(meta, conflict))::uuid,
    ('00000000-0000-7000-8000-0000007423e' || conflict)::uuid, outcome, day, declarer, target, winner, share, tribute,
    coalesce(nullif(lines, ''), '(null::uuid, 0)'))) || ')'
$$;
create function pg_temp.line(city integer, amount integer, purse boolean default false) returns text language sql as $$
  select format('(%L::uuid, %s)', pg_temp.treasury(city, purse), amount)
$$;
-- Ligne au coffre de la banque (`bank`) ou au trésor de la ligue (`league`) de Kallistè, victorieuse.
create function pg_temp.vault(holder text, amount integer) returns text language sql as $$
  select format('(%L::uuid, %s)', (select id from game.accounts where world_id = '01900000-0000-7000-8000-0000007423f0'
    and case holder when 'bank' then bank_id is not null else league_id is not null end), amount)
$$;
create function pg_temp.misshapen(statement text, description text) returns text language sql as $$
  select throws_ok(statement, '23514',
    'a tribute goes from the treasuries of the vanquished cities, within its share, to those of the victors', description)
$$;
create function pg_temp.won(lines text) returns text language sql as $$
  select pg_temp.resolve('1', 400, 250, 'declarer', 100, lines)
$$;

-- Scores et vainqueur.
select throws_ok(pg_temp.resolve('1', 399, 250, 'declarer', 0), '23514', null, 'les scores sont les sommes des contributions');
select throws_ok(pg_temp.resolve('1', 400, 250, 'target', 0), '23514', null, 'le camp au plus fort score gagne');
select throws_ok(pg_temp.resolve('1', 400, 250, null, 0), '23514', null, 'au terme, un camp mieux noté gagne toujours');
select throws_ok(pg_temp.resolve('2', 10, 5, 'declarer', 0, '', 1000, 'peace'), '23514', null, 'une paix n''a pas de vainqueur');
select throws_ok(pg_temp.resolve('1', 400, 250, 'declarer', 0, '', 1000, 'peace'), '23001', null,
  'l''issue est celle de la fin du conflit');
select throws_ok(pg_temp.resolve('3', 0, 0, null, 0), '23001', null, 'un conflit en cours n''est pas résolu');
select throws_ok(pg_temp.resolve('4', 0, 0, null, 0), '23001', null, 'ni un conflit fini par une clôture précédente');
select throws_ok(pg_temp.resolve('1', 400, 250, 'declarer', 0, '', 1000, 'expired', 106), '23001', null, 'ni pour un autre jour que sa fin');
-- Le tribut : des vaincus aux victorieux, dans sa part.
select pg_temp.misshapen(pg_temp.won(pg_temp.line(2, -101) || ',' || pg_temp.line(1, 101)), 'Elaia ne verse pas plus du dixième de son trésor');
select pg_temp.misshapen(pg_temp.won(pg_temp.line(3, -1) || ',' || pg_temp.line(1, 1)), 'Halos, au trésor vide, ne verse rien : aucun trésor ne devient négatif');
select pg_temp.misshapen(pg_temp.won(pg_temp.line(1, -100) || ',' || pg_temp.line(4, 100)), 'une cité victorieuse ne verse pas de tribut');
select pg_temp.misshapen(pg_temp.won(pg_temp.line(2, -100) || ',' || pg_temp.line(3, 100)), 'ni une cité vaincue n''en reçoit');
select pg_temp.misshapen(pg_temp.won(pg_temp.line(2, -100) || ',' || pg_temp.line(5, 100)), 'ni une cité hors du conflit');
select pg_temp.misshapen(pg_temp.won(pg_temp.line(2, -100) || ',' || pg_temp.line(1, 100, true)), 'ni la bourse des PNJ d''une cité victorieuse');
select pg_temp.misshapen(pg_temp.won(pg_temp.line(2, -100) || ',' || pg_temp.vault('bank', 100)), 'ni le coffre de sa banque');
select pg_temp.misshapen(pg_temp.won(pg_temp.line(2, -100) || ',' || pg_temp.vault('league', 100)), 'ni le trésor de sa ligue');
select pg_temp.misshapen(pg_temp.won(pg_temp.line(2, -50) || ',' || pg_temp.line(2, -50) || ',' || pg_temp.line(1, 100)), 'un trésor paraît une fois par tribut');
select throws_ok(pg_temp.resolve('1', 400, 250, 'declarer', 100, pg_temp.line(2, -100) || ',' || pg_temp.line(1, 100), 1000,
  'expired', 107, '2'), '23001', null, 'l''écriture du tribut nomme son conflit');
select throws_ok(pg_temp.resolve('1', 400, 250, 'declarer', 90, pg_temp.line(2, -100) || ',' || pg_temp.line(1, 100)),
  '23001', null, 'le tribut d''une résolution est son écriture entière');
select throws_ok(pg_temp.resolve('2', 10, 5, null, 10, pg_temp.line(2, -10) || ',' || pg_temp.line(1, 10), 1000, 'peace'),
  '23514', null, 'sans vainqueur, pas de tribut');
select throws_ok(format($$select pg_temp.as_service('do $d$ declare e uuid; begin
    insert into game.ledger_entries (world_id, kind) values (''01900000-0000-7000-8000-0000007423f0'', ''conflict.tribute'') returning id into e;
    insert into game.ledger_lines (entry_id, account_id, amount) values (e, ''%s'', -10), (e, ''%s'', 10);
  end $d$')$$, pg_temp.treasury(2), pg_temp.treasury(1)), '23514', null, 'un tribut sans résolution est refusé');

select lives_ok(pg_temp.won(pg_temp.line(2, -100) || ',' || pg_temp.line(1, 50) || ',' || pg_temp.line(4, 50)),
  'Kallistè et Ampelos gagnent e1 : Elaia leur verse le dixième de son trésor, à parts égales');
select is((pg_temp.balance(2), pg_temp.balance(1), pg_temp.balance(4), pg_temp.balance(3)), (905::bigint, 50::bigint, 50::bigint, 0::bigint),
  'sans création de monnaie');
select throws_ok(pg_temp.won(''), '23505', null, 'un conflit n''est résolu qu''une fois');
select lives_ok(pg_temp.resolve('2', 10, 5, null, 0, '', 1000, 'peace'), 'la paix d''e2 se résout sans vainqueur ni tribut');
select throws_ok($$update game.conflict_resolutions set tribute_oboles = 0$$, '23001', null, 'une résolution ne change plus');
insert into game.daily_closes (world_id, game_day, close_at, config_version_id)
values ('01900000-0000-7000-8000-0000007423f0', 107, now(), '00000000-0000-7000-8000-00000742c300');
select throws_ok(pg_temp.resolve('3', 0, 0, null, 0), '23001', 'a conflict is resolved before its close is recorded',
  'rien après la clôture enregistrée');
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000007423a1", "role": "authenticated"}';
select is((select string_agg(outcome || ':' || coalesce(winner_side, '-') || ':' || declarer_score || '/' || target_score || ':'
     || tribute_oboles, ' ' order by outcome) from public.conflict_resolutions where world_id = '01900000-0000-7000-8000-0000007423f0'),
  'expired:declarer:400/250:100 peace:-:10/5:0', 'un joueur du monde lit les résolutions de ses conflits');
select throws_ok($$insert into game.conflict_resolutions (conflict_id, world_id, outcome, resolved_day, declarer_score,
  target_score, tribute_share_bps, tribute_oboles) values ('00000000-0000-7000-8000-0000007423e3',
  '01900000-0000-7000-8000-0000007423f0', 'expired', 107, 0, 0, 0, 0)$$, '42501', null, 'mais n''en écrit aucune');
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000748ad", "role": "authenticated"}';
select is((select count(*) from public.conflict_resolutions where world_id = '01900000-0000-7000-8000-0000007423f0'), 0::bigint,
  'un joueur d''un autre monde ne les lit pas');
reset role;

select * from finish();
rollback;
