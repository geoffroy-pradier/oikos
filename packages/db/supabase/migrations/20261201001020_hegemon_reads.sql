-- Lectures de l'élection de l'hégémon par les joueurs (docs/specs/06-cites-politique-communaute.md, 6.5 ; ticket 739).
-- Le calendrier et l'issue des élections des ligues du monde du joueur (`current_world_ids()`, migration 8570) sont
-- publics. Le vote est secret (ADR 0007) : un joueur lit que sa cité (celle de ses maisons, métèques comprises) a voté et
-- quand, jamais pour qui, ni le bulletin d'une autre cité ; les voix de chaque cité choisie ne sortent qu'après le
-- dépouillement, comptées comme lui, par une fonction exécutée au nom du propriétaire.
-- Rejouable (règles recréées, `create or replace`, droits redonnés) ; le code précédent ne lit ni cette fonction ni ces
-- vues, créées sous condition (ADR 0006).

drop policy if exists hegemon_elections_read on game.hegemon_elections;
create policy hegemon_elections_read on game.hegemon_elections for select to authenticated
  using (world_id in (select game.current_world_ids()));
drop policy if exists hegemon_ballots_read_own_city on game.hegemon_ballots;
create policy hegemon_ballots_read_own_city on game.hegemon_ballots for select to authenticated
  using (exists (select 1 from game.citizenships c
                 where c.city_id = hegemon_ballots.city_id and c.house_id in (select game.current_house_ids())));
grant select (id, world_id, league_id, voting_opens_at, voting_closes_at, term_ends_at, tallied_at, ballots, outcome,
  hegemon_city_id) on game.hegemon_elections to authenticated;
grant select (election_id, city_id, cast_at) on game.hegemon_ballots to authenticated;

-- Voix de chaque cité choisie, une fois l'élection dépouillée et jamais avant, comptées à l'instant du dépouillement :
-- élections du monde du joueur.
create or replace function game.hegemon_election_results()
returns table (election_id uuid, city_id uuid, votes integer)
language sql stable security definer
set search_path = ''
as $$
  select e.id, v.city_id, v.votes
  from game.hegemon_elections e
  cross join lateral game.hegemon_votes(e.id, e.tallied_at) v
  where e.tallied_at is not null and e.world_id in (select game.current_world_ids());
$$;
revoke all on function game.hegemon_election_results() from public;
grant execute on function game.hegemon_election_results() to authenticated;

do $$
begin
  -- L'hégémon du moment se lit dans `public.leagues` : l'élue a pu partir depuis.
  if to_regclass('public.hegemon_elections') is null then
    create view public.hegemon_elections with (security_invoker = true) as
      select id, world_id, league_id, voting_opens_at, voting_closes_at, term_ends_at, tallied_at, ballots, outcome,
             hegemon_city_id
      from game.hegemon_elections;
  end if;
  if to_regclass('public.hegemon_election_results') is null then
    create view public.hegemon_election_results with (security_invoker = true) as
      select election_id, city_id, votes from game.hegemon_election_results();
  end if;
  -- « Ma cité a voté » : les bulletins des cités du joueur, sans la cité choisie.
  if to_regclass('public.my_city_hegemon_ballots') is null then
    create view public.my_city_hegemon_ballots with (security_invoker = true) as
      select election_id, city_id, cast_at from game.hegemon_ballots;
  end if;
end $$;
revoke all on public.hegemon_elections, public.hegemon_election_results, public.my_city_hegemon_ballots from public, anon;
grant select on public.hegemon_elections, public.hegemon_election_results, public.my_city_hegemon_ballots to authenticated;
