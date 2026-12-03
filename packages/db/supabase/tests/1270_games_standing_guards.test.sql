begin;
select plan(5);

-- Jeux de l'Olympiade (#1270) : gardes de l'écriture du classement provisoire (`game.write_games_standing`). Elle prend
-- le verrou de clôture du monde, celui que prend la clôture, et refuse un jour à venir, ou tout jour quand l'horloge en
-- vigueur est inconnue. Même horloge que 1253 : clôture à 4 h, heure de Paris ; l'Olympiade dure T - 7 jours.
create function pg_temp.today() returns integer language sql as $$
  select (((now() at time zone 'Europe/Paris') - interval '4 hours')::date - date '1970-01-01')::integer
$$;
insert into config.versions (id, payload)
select '00000000-0000-7000-8000-00000012710c',
  jsonb_build_object('clock', '{"dailyCloseHour": 4, "timezone": "Europe/Paris", "seasonDays": 7}'::jsonb,
    'games', jsonb_build_object('olympiadDays', pg_temp.today() - 7,
                                'events', '[{"id": "operating_result", "ranks": [{"rewardOboles": 0, "title": null}]}]'::jsonb));
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-00000012710c', now());
insert into game.worlds (id, slug, name) values ('01900000-0000-7000-8000-0000012710f0', 'gardes-1270', 'Gardes');

-- Le verrou de clôture du monde (`close:<monde>`), tenu par cette transaction.
create function pg_temp.close_locked() returns boolean language sql as $$
  select exists (
    select 1 from pg_locks l
    cross join (select hashtextextended('close:01900000-0000-7000-8000-0000012710f0', 0) as k) h
    where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.granted and l.objsubid = 1
      and l.database = (select oid from pg_database where datname = current_database())
      and ((l.classid::bigint << 32) | l.objid::bigint) = h.k)
$$;
create function pg_temp.write(day integer) returns integer language sql as $$
  select game.write_games_standing('01900000-0000-7000-8000-0000012710f0', day, pg_temp.today() - 7)
$$;

select ok(not pg_temp.close_locked(), 'avant l''écriture, la transaction ne tient pas le verrou de clôture du monde');
select is(pg_temp.write(pg_temp.today()), 0, 'le classement du jour présent s''écrit');
select ok(pg_temp.close_locked(), 'sous le verrou de clôture du monde, tenu jusqu''à la fin de la transaction');
select throws_ok($$select pg_temp.write(pg_temp.today() + 1)$$, '23001', 'a games standing is not written for a day to come',
  'le classement d''un jour à venir est refusé');
-- Sans horloge en vigueur, le jour présent est inconnu : rien ne s'écrit.
insert into config.versions (id, payload) values ('00000000-0000-7000-8000-00000012710d', '{}');
insert into config.activations (version_id, activate_at) values ('00000000-0000-7000-8000-00000012710d', now());
select throws_ok($$select pg_temp.write(pg_temp.today())$$, '23001', 'a games standing is not written for a day to come',
  'sans horloge en vigueur, aucun jour n''est écrit');

select * from finish();
rollback;
