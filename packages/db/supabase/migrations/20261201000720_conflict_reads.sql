-- Lectures des conflits par les joueurs (docs/specs/06-cites-politique-communaute.md, 6.5 ; 12-modele-donnees.md ; ticket
-- 741). Les conflits et leurs camps, en cours et finis, sont publics dans le monde du joueur (`current_world_ids()`,
-- migration 8570) : un conflit d'un autre monde est invisible, un visiteur anonyme ne lit rien. Aucune écriture pour les
-- joueurs. Rejouable (règles recréées, droits redonnés) ; le code précédent ne lit pas ces vues, créées sous condition
-- pour que le ticket suivant (contributions et résolution) puisse les étendre (ADR 0006).

drop policy if exists conflicts_read on game.conflicts;
create policy conflicts_read on game.conflicts for select to authenticated
  using (world_id in (select game.current_world_ids()));
drop policy if exists conflict_sides_read on game.conflict_sides;
create policy conflict_sides_read on game.conflict_sides for select to authenticated
  using (world_id in (select game.current_world_ids()));
grant select (id, world_id, kind, declaration_decree_id, declaring_city_id, declaring_league_id, target_city_id,
              target_league_id, effect_bps, start_day, end_day, declared_at, ended_at, ended_day, outcome, peace_decree_id)
  on game.conflicts to authenticated;
grant select (conflict_id, world_id, city_id, side) on game.conflict_sides to authenticated;

do $$
begin
  if to_regclass('public.conflicts') is null then
    create view public.conflicts with (security_invoker = true) as
      select id, world_id, kind, declaration_decree_id, declaring_city_id, declaring_league_id, target_city_id,
             target_league_id, effect_bps, start_day, end_day, declared_at, ended_at, ended_day, outcome, peace_decree_id
      from game.conflicts;
  end if;
  if to_regclass('public.conflict_sides') is null then
    create view public.conflict_sides with (security_invoker = true) as
      select conflict_id, world_id, city_id, side from game.conflict_sides;
  end if;
end $$;
revoke all on public.conflicts, public.conflict_sides from public, anon;
grant select on public.conflicts, public.conflict_sides to authenticated;
