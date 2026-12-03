-- Jeux de l'Olympiade : classement provisoire écrit à la clôture (docs/specs/06-cites-politique-communaute.md, 6.6 ;
-- 12-modele-donnees.md ; ticket 1270, partie 1). La migration 1600 calcule le classement à chaque lecture d'un joueur, en
-- relançant `games_scores` sur tout son monde. Ici, la clôture quotidienne l'écrit, une fois par monde et par jour, dans
-- `game.games_standings` : rang et nombre de concurrents de chaque maison ou cité classable, jamais de score ; la
-- migration suivante (1270, partie 2) y fait lire `my_games_standing`. `games_rules` ne rend plus la section `events`
-- telle quelle, mais ses seuls champs prévus.
-- Rejouable (`if not exists`, `create or replace` à signatures et colonnes égales, règles et droits recréés) ; compatible
-- avec le code précédent : `games_rules` garde ses colonnes et les champs qu'il lit, la table est nouvelle.

-- Classement provisoire d'un monde, écrit par la clôture du jour `day` : pour chaque épreuve, chaque concurrent classable
-- sur les jours `first_day` à `day - 1` de l'Olympiade, son rang (1 : le premier) et le nombre de concurrents classables.
-- Une épreuve sans concurrent n'a pas de ligne. Le classement d'un monde est remplacé en entier à chaque écriture.
create table if not exists game.games_standings (
  world_id uuid not null references game.worlds (id),
  day integer not null,
  olympiad integer not null,
  first_day integer not null,
  last_day integer not null,
  event text not null
    check (event in ('operating_result', 'sea_hours', 'liturgy_spending', 'festival_spending')),
  house_id uuid,
  city_id uuid,
  rank integer not null check (rank >= 1),
  competitors integer not null,
  created_at timestamptz not null default now(),
  constraint games_standings_rank_within check (rank <= competitors),
  -- Des jours déjà écoulés de l'Olympiade : au moins le premier, au plus la veille de son dernier jour.
  constraint games_standings_days check (first_day < day and day <= last_day),
  -- L'Olympiade et ses jours se répondent, comme au palmarès (`games_results_olympiad_days`).
  constraint games_standings_olympiad_days check (first_day = 4 + olympiad * (last_day - first_day + 1)),
  constraint games_standings_holder check (
    (event = 'festival_spending') = (city_id is not null) and (house_id is null) = (city_id is not null)),
  constraint games_standings_house_same_world foreign key (house_id, world_id) references game.houses (id, world_id),
  constraint games_standings_city_same_world foreign key (city_id, world_id) references game.cities (id, world_id)
);
create unique index if not exists games_standings_rank_once on game.games_standings (world_id, event, rank);
create unique index if not exists games_standings_house_once on game.games_standings (world_id, event, house_id)
  where house_id is not null;
create unique index if not exists games_standings_city_once on game.games_standings (world_id, event, city_id)
  where city_id is not null;
create index if not exists games_standings_house_idx on game.games_standings (house_id) where house_id is not null;

-- Seule la fonction d'écriture, au nom du propriétaire, écrit ; le service lit ; aucun client ne lit ni n'écrit la table.
alter table game.games_standings enable row level security;
revoke all on game.games_standings from public, anon, authenticated, oikos_service;
grant select on game.games_standings to oikos_service;
drop policy if exists service_all on game.games_standings;
create policy service_all on game.games_standings for all to oikos_service using (true) with check (true);

-- Écrit le classement provisoire du monde `p_world` à la clôture du jour `p_day`, pour des Olympiades de
-- `p_olympiad_days` jours (la configuration lue par cette clôture) : celui de `rankGamesEvent` sur les jours déjà écoulés
-- de l'Olympiade du jour `p_day` (du premier à la veille de `p_day`), au-delà des rangs récompensés aussi. Ni maison PNJ,
-- ni compte exclu, ni score nul ou négatif ; par score décroissant, à égalité le plus ancien, puis le plus petit
-- identifiant. Le premier jour d'une Olympiade, rien. Remplace le classement précédent du monde et rend le nombre de
-- lignes écrites. Refusé pour un jour à venir, après le jour de jeu présent à l'horloge en vigueur, ou si cette horloge
-- est inconnue : la clôture d'un jour ne se joue pas avant son heure. Sous le verrou de clôture du monde ; refusé si une
-- clôture plus récente est enregistrée, ou un classement d'un jour plus récent écrit : un classement ne recule pas. Le
-- service seul l'exécute.
create or replace function game.write_games_standing(p_world uuid, p_day integer, p_olympiad_days integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_olympiad integer;
  v_first integer;
  v_written integer := 0;
begin
  if p_world is null or p_day is null or p_day < 0 or p_olympiad_days is null or p_olympiad_days < 1 then
    raise exception 'a games standing needs a world, a game day and a positive olympiad length'
      using errcode = 'invalid_parameter_value';
  end if;
  if p_day > coalesce(game.game_day_at(now()), -1) then
    raise exception 'a games standing is not written for a day to come' using errcode = 'restrict_violation';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('close:' || p_world::text, 0));
  if exists (select 1 from game.daily_closes c where c.world_id = p_world and c.game_day > p_day)
     or exists (select 1 from game.games_standings s where s.world_id = p_world and s.day > p_day) then
    raise exception 'a games standing is not written for a day older than the last close or standing'
      using errcode = 'restrict_violation';
  end if;
  -- Des Olympiades de `p_olympiad_days` jours depuis le jour 4, lundi 5 janvier 1970, comme `olympiadOfGameDay`.
  v_olympiad := floor((p_day - 4)::numeric / p_olympiad_days)::integer;
  v_first := 4 + v_olympiad * p_olympiad_days;
  delete from game.games_standings s where s.world_id = p_world;
  if p_day > v_first then
    insert into game.games_standings (world_id, day, olympiad, first_day, last_day, event, house_id, city_id, rank,
                                      competitors)
    select p_world, p_day, v_olympiad, v_first, v_first + p_olympiad_days - 1, s.event, s.house_id, s.city_id,
           row_number() over (partition by s.event order by s.score desc, s.seniority, coalesce(s.house_id, s.city_id)),
           count(*) over (partition by s.event)
    from game.games_scores(p_world, v_first, p_day - 1) s
    where not s.npc and not s.excluded and s.score > 0;
    get diagnostics v_written = row_count;
  end if;
  return v_written;
end;
$$;
revoke all on function game.write_games_standing(uuid, integer, integer) from public, anon, authenticated;
grant execute on function game.write_games_standing(uuid, integer, integer) to oikos_service;

-- Règles des Jeux en vigueur : la durée d'une Olympiade et, pour chaque épreuve ouverte, son identifiant et ses rangs,
-- chacun avec sa récompense et son titre. Aucun autre champ de la section `games` : un champ ajouté plus tard à la
-- configuration ne devient pas lisible par tout joueur. Sans section, aucune ligne.
create or replace function game.games_rules()
returns table (olympiad_days integer, events jsonb)
language sql stable security definer
set search_path = ''
as $body$
  select (section.g ->> 'olympiadDays')::integer,
         case when jsonb_typeof(section.g -> 'events') = 'array' then (
           select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                    'id', e.item -> 'id',
                    'ranks', case when jsonb_typeof(e.item -> 'ranks') = 'array' then (
                      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                               'rewardOboles', r.item -> 'rewardOboles', 'title', r.item -> 'title') order by r.position),
                             '[]'::jsonb)
                      from jsonb_array_elements(e.item -> 'ranks') with ordinality r (item, position)) end)
                    order by e.position), '[]'::jsonb)
           from jsonb_array_elements(section.g -> 'events') with ordinality e (item, position)) end
  from config.versions v
  cross join lateral (select v.payload -> 'games' as g) section
  where v.id = config.active_version_at(now()) and jsonb_typeof(section.g) = 'object';
$body$;
revoke all on function game.games_rules() from public, anon, oikos_service;
grant execute on function game.games_rules() to authenticated;
