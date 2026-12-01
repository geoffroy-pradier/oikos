-- Politique des cités lisible du seul monde du joueur (docs/specs/12-modele-donnees.md ; ticket 875, partie a).
-- Les règles `elections_read`, `candidacies_read`, `offices_read` et `decrees_read` (`using (true)`) laissaient un
-- joueur connecté lire, par `public.elections`, `election_candidates`, `offices` et `decrees`, le calendrier, les
-- candidatures, les charges et les décrets des cités de tous les mondes ; `game.election_results()`, exécutée au nom
-- du propriétaire, rendait les voix de toutes les élections dépouillées.
--
-- Même forme que `houses_same_world` (migration 8570, #857) : une règle restrictive s'ajoute à chaque règle
-- permissive, sans la remplacer. Les migrations qui créent les règles permissives, rejouées, les recréent sans
-- condition (ADR 0004) mais ne touchent pas à celles-ci. Le monde du joueur est celui de ses maisons,
-- `game.current_world_ids()` : un compte sans maison ne lit rien, un compte de plusieurs mondes (#604) lit chacun.
-- Une candidature n'a pas de monde : elle suit celui de son élection, relu ici sans dépendre de la règle des élections.
--
-- Colonnes des vues et type rendu de la fonction inchangés (ADR 0006), vues non recréées : le code précédent lit les
-- mêmes colonnes, filtrées déjà par cité. Le service (`service_all`) n'est pas concerné. Rejouable.

drop policy if exists elections_same_world on game.elections;
create policy elections_same_world on game.elections as restrictive for select to authenticated
  using (world_id in (select game.current_world_ids()));

drop policy if exists candidacies_same_world on game.candidacies;
create policy candidacies_same_world on game.candidacies as restrictive for select to authenticated
  using (election_id in (select e.id from game.elections e where e.world_id in (select game.current_world_ids())));

drop policy if exists offices_same_world on game.offices;
create policy offices_same_world on game.offices as restrictive for select to authenticated
  using (world_id in (select game.current_world_ids()));

drop policy if exists decrees_same_world on game.decrees;
create policy decrees_same_world on game.decrees as restrictive for select to authenticated
  using (world_id in (select game.current_world_ids()));

-- Voix des élections dépouillées des seuls mondes du joueur (corps de la migration 72, plus le filtre du monde).
create or replace function game.election_results()
returns table (election_id uuid, candidacy_id uuid, house_id uuid, votes bigint)
language sql stable security definer
set search_path = ''
as $$
  select c.election_id, c.id, c.house_id, count(b.id)
  from game.elections e
  join game.candidacies c on c.election_id = e.id and c.withdrawn_at is null
  left join game.ballots b on b.candidacy_id = c.id
  where e.tallied_at is not null and e.world_id in (select game.current_world_ids())
  group by c.election_id, c.id, c.house_id;
$$;
revoke all on function game.election_results() from public;
grant execute on function game.election_results() to authenticated;
