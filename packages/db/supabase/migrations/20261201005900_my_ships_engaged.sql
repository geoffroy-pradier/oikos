-- Galères engagées lues par leur joueur (docs/specs/06-cites-politique-communaute.md, 6.5 ; 12-modele-donnees.md ; ticket
-- 1327). `my_ships` gagne `engaged_conflict_id`, en dernière colonne : pour une galère engagée dans un conflit en cours
-- (fin non écrite, comme la garde des engagements et le départ, migration 1310), ce conflit ; nul sinon. La feuille de
-- contribution ne propose plus une galère que l'API refuserait (`SHIP_ENGAGED`).
-- La vue s'exécute au nom du joueur : il ne lit que les engagements de ses maisons (`conflict_galleys_read_own`), et de
-- ces lignes seulement le conflit, la galère et la maison ; ni le monde, ni la contribution, ni la classe, ni la valeur.
-- Les conflits sont déjà publics dans son monde (migration 720). Aucune écriture pour les joueurs.
-- Rejouable (ADR 0006) : règle recréée, droits redonnés, colonne ajoutée à la vue, en fin de liste, seulement si elle n'y
-- est pas ; la migration 51, rejouée après elle, ne recrée pas la vue. Compatible avec le code précédent, qui nomme les
-- colonnes qu'il lit et ne lit ni celle-ci ni la table des engagements.

drop policy if exists conflict_galleys_read_own on game.conflict_galleys;
create policy conflict_galleys_read_own on game.conflict_galleys for select to authenticated
  using (house_id in (select game.current_house_ids()));
grant select (conflict_id, ship_id, house_id) on game.conflict_galleys to authenticated;

do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'my_ships' and column_name = 'engaged_conflict_id') then
    -- Une galère n'est engagée que dans un conflit en cours à la fois (garde de la migration 1310, sous le verrou de
    -- sa ligne) ; l'ordre et la limite gardent la vue lisible même si cette garantie venait à manquer.
    create or replace view public.my_ships with (security_invoker = true) as
      select s.id, s.house_id, s.class_id, s.docked_city_id, s.laid_up_at,
             (select g.conflict_id
              from game.conflict_galleys g
              join game.conflicts c on c.id = g.conflict_id and c.ended_at is null
              where g.ship_id = s.id
              order by g.conflict_id
              limit 1) as engaged_conflict_id
      from game.ships s;
  end if;
end $$;
revoke all on public.my_ships from public, anon;
grant select on public.my_ships to authenticated;
