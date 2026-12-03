-- Voyage escorté lu par son joueur (docs/specs/04-systemes-gestion.md, 4.6 ; 12-modele-donnees.md ; ticket 1152).
-- `my_voyages` gagne `escorted_voyage_id`, en dernière colonne : pour le voyage d'une galère d'escorte, le voyage
-- qu'elle escorte ; nul pour un voyage qui n'escorte rien. La vue s'exécute au nom du joueur : la règle
-- `voyages_read_own` (migration 81) et le droit sur la colonne (migration 20261130000700) ne lui laissent lire que les
-- voyages de ses maisons.
-- Rejouable (ADR 0006) : la colonne n'est ajoutée à la vue, en fin de liste, que si elle n'y est pas ; les migrations 81
-- et 9961, rejouées après elle, ne recréent pas la vue. Compatible avec le code précédent, qui nomme les colonnes qu'il
-- lit et ne lit pas celle-ci.

do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'my_voyages' and column_name = 'escorted_voyage_id') then
    create or replace view public.my_voyages with (security_invoker = true) as
      select v.id, v.house_id, v.ship_id, v.from_city_id, v.to_city_id, v.departed_at, v.arrives_at, v.arrived_at,
             coalesce((select jsonb_agg(jsonb_build_object('goodId', c.good_id, 'quantity', c.quantity)
                                        order by c.good_id collate "C")
                       from game.voyage_cargo c where c.voyage_id = v.id), '[]'::jsonb) as cargo,
             game.voyage_cargo_lost(v.id) as cargo_lost,
             v.escorted_voyage_id
      from game.voyages v;
  end if;
end $$;
grant select on public.my_voyages to authenticated;
