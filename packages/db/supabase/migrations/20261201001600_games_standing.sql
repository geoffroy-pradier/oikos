-- Jeux de l'Olympiade : règles lisibles et classement provisoire de sa maison (docs/specs/06-cites-politique-communaute.md,
-- 6.6 ; 12-modele-donnees.md ; ticket 1253). Tout joueur connecté lit les règles des Jeux (`games_rules`) ; une maison
-- lit son rang provisoire dans chaque épreuve de l'Olympiade en cours (`my_games_standing`), jamais un score.
-- Rejouable (fonctions et vues créées une fois, ADR 0006, droits recréés) ; le code précédent ne lit ni ces vues ni ces
-- fonctions.

do $do$
begin
  -- Règles des Jeux en vigueur, telles que la configuration les écrit : la durée d'une Olympiade et les épreuves
  -- ouvertes, chacune avec ses rangs (récompense et titre, publics comme le palmarès). Sans section, aucune ligne.
  if to_regprocedure('game.games_rules()') is null then
    create function game.games_rules()
    returns table (olympiad_days integer, events jsonb)
    language sql stable security definer
    set search_path = ''
    as $body$
      select (section.g ->> 'olympiadDays')::integer, section.g -> 'events'
      from config.versions v
      cross join lateral (select v.payload -> 'games' as g) section
      where v.id = config.active_version_at(now()) and jsonb_typeof(section.g) = 'object';
    $body$;
  end if;

  -- Classement provisoire des maisons du compte connecté : pour chacune, et pour chaque épreuve ouverte, dans l'ordre de
  -- la configuration, l'Olympiade en cours (celle du jour de jeu présent, à l'horloge en vigueur), son rang et le nombre
  -- de concurrents classables. Les scores sont ceux de `games_scores` sur les jours déjà écoulés de l'Olympiade (du
  -- premier à la veille du jour présent : aucun le premier jour), classés comme `rankGamesEvent` : ni maison PNJ, ni
  -- compte exclu, ni score nul ou négatif ; par score décroissant, à égalité le plus ancien, puis le plus petit
  -- identifiant. Le rang est la place parmi tous les concurrents classables, au-delà des rangs récompensés aussi ; nul
  -- pour une maison qui n'est pas classable. Pour une épreuve de cités, c'est le rang de la cité de la maison. Au nom du
  -- propriétaire, qui lit les scores de toutes les maisons, mais n'en rend aucun ; sans paramètre, il ne lit que les
  -- maisons de l'appelant. Un compte sans maison ne lit rien.
  if to_regprocedure('game.my_games_standing()') is null then
    create function game.my_games_standing()
    returns table (house_id uuid, world_id uuid, olympiad integer, first_day integer, last_day integer, event text,
                   city_id uuid, rank integer, competitors integer)
    language sql stable security definer
    set search_path = ''
    as $body$
      with rules as (
        select r.olympiad_days as days, e.item ->> 'id' as event, e.position
        from game.games_rules() r
        cross join lateral jsonb_array_elements(
          case when jsonb_typeof(r.events) = 'array' then r.events else '[]'::jsonb end) with ordinality e (item, position)
        where r.olympiad_days > 0
      ), period as (
        -- Des Olympiades de `days` jours depuis le jour 4, lundi 5 janvier 1970, comme `olympiadOfGameDay`.
        select d.today, o.olympiad, 4 + o.olympiad * r.days as first_day, 3 + (o.olympiad + 1) * r.days as last_day
        from (select distinct days from rules) r
        cross join (select game.game_day_at(now()) as today) d
        cross join lateral (select floor((d.today - 4)::numeric / r.days)::integer as olympiad) o
        where d.today is not null
      ), mine as (
        select h.id, h.world_id, c.city_id
        from game.houses h
        left join game.citizenships c on c.house_id = h.id
        where h.user_id = (select auth.uid())
      ), ranked as (
        select w.world_id, s.event, coalesce(s.house_id, s.city_id) as holder,
               row_number() over (partition by w.world_id, s.event
                                  order by s.score desc, s.seniority, coalesce(s.house_id, s.city_id))::integer as rank,
               count(*) over (partition by w.world_id, s.event)::integer as competitors
        from (select distinct world_id from mine) w
        cross join period p
        cross join lateral game.games_scores(w.world_id, p.first_day, p.today - 1) s
        where not s.npc and not s.excluded and s.score > 0
      )
      select m.id, m.world_id, p.olympiad, p.first_day, p.last_day, r.event,
             case when r.event = 'festival_spending' then m.city_id end, k.rank,
             coalesce((select max(c.competitors) from ranked c where c.world_id = m.world_id and c.event = r.event), 0)
      from mine m
      cross join period p
      cross join rules r
      left join ranked k on k.world_id = m.world_id and k.event = r.event
        and k.holder = case when r.event = 'festival_spending' then m.city_id else m.id end
      order by m.id, r.position;
    $body$;
  end if;
end $do$;
revoke all on function game.games_rules(), game.my_games_standing() from public, anon, oikos_service;
grant execute on function game.games_rules(), game.my_games_standing() to authenticated;

do $do$
begin
  if to_regclass('public.games_rules') is null then
    create view public.games_rules with (security_invoker = true) as
      select olympiad_days, events from game.games_rules();
  end if;
  if to_regclass('public.my_games_standing') is null then
    create view public.my_games_standing with (security_invoker = true) as
      select house_id, world_id, olympiad, first_day, last_day, event, city_id, rank, competitors
      from game.my_games_standing();
  end if;
end $do$;
revoke all on public.games_rules, public.my_games_standing from public, anon;
grant select on public.games_rules, public.my_games_standing to authenticated;
