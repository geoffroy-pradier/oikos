-- Jeux de l'Olympiade (docs/specs/06-cites-politique-communaute.md, 6.6 ; 04-systemes-gestion.md, 4.1 ;
-- 12-modele-donnees.md ; ticket 748) : vues publiques du palmarès et des titres, et scores des épreuves d'une
-- Olympiade, que lit la clôture qui la conclut. Rejouable (`create or replace` aux signatures inchangées, vues créées
-- une fois, règles et droits recréés) ; le code précédent ne lit ni ces vues ni cette fonction.

-- Un joueur lit le palmarès et les titres des mondes où il a une maison, jamais le score (les comptes d'une maison
-- sont à elle seule, 4.1) ni l'écriture d'une récompense ; il n'écrit rien.
grant select (id, world_id, olympiad, first_day, last_day, concluded_day, event, rank, house_id, city_id, reward,
              created_at) on game.games_results to authenticated;
grant select (id, world_id, result_id, title, created_at) on game.titles to authenticated;
drop policy if exists games_results_same_world on game.games_results;
create policy games_results_same_world on game.games_results for select to authenticated
  using (world_id in (select game.current_world_ids()));
drop policy if exists titles_same_world on game.titles;
create policy titles_same_world on game.titles for select to authenticated
  using (world_id in (select game.current_world_ids()));

do $do$
begin
  if to_regclass('public.games_results') is null then
    create view public.games_results with (security_invoker = true) as
      select id, world_id, olympiad, first_day, last_day, concluded_day, event, rank, house_id, city_id, reward
      from game.games_results;
  end if;
  if to_regclass('public.titles') is null then
    create view public.titles with (security_invoker = true) as
      select t.id, t.world_id, r.house_id, r.city_id, t.title, r.olympiad, r.event, r.rank, r.concluded_day
      from game.titles t
      join game.games_results r on r.id = t.result_id;
  end if;
end $do$;
revoke all on public.games_results, public.titles from public, anon;
grant select on public.games_results, public.titles to authenticated;

-- Scores d'une Olympiade (jours de jeu `p_first_day` à `p_last_day`, bornes comprises, lus avec l'horloge en vigueur
-- comme les comptes de la maison, 4.1), un par concurrent qui a marqué : le résultat d'exploitation de chaque maison
-- (`my_income_statement`), les heures de mer de ses voyages arrivés (départ à l'arrivée prévue, sommées puis arrondies
-- à l'heure inférieure), sa dépense de liturgies (nature `liturgies` de `my_cash_flows`), et la dépense de fêtes du
-- trésor de chaque cité (écritures `city.festival`). Avec, pour le classement, le rang d'ancienneté dans le monde (0 :
-- la plus ancienne ; création, puis identifiant) et, pour une maison, si elle est PNJ ou son compte exclu (exclusion
-- validée en vigueur à l'heure de l'instruction). Au nom du propriétaire, qui lit les comptes de toutes les maisons ;
-- le service seul l'exécute. Le classement est l'affaire de l'appelant (`rankGamesEvent`).
create or replace function game.games_scores(p_world uuid, p_first_day integer, p_last_day integer)
returns table (event text, house_id uuid, city_id uuid, score bigint, seniority integer, npc boolean, excluded boolean)
language sql stable security definer
set search_path = ''
as $$
  with houses as (
    select h.id, h.kind = 'npc' as npc,
           (row_number() over (order by h.created_at, h.id) - 1)::integer as seniority,
           exists (select 1 from admin.sanctions x
                   where x.user_id = h.user_id and x.kind = 'ban' and x.validated_by is not null
                     and x.starts_at <= statement_timestamp()
                     and (x.ends_at is null or x.ends_at > statement_timestamp())) as excluded
    from game.houses h where h.world_id = p_world
  ), cities as (
    select c.id, (row_number() over (order by c.created_at, c.id) - 1)::integer as seniority
    from game.cities c where c.world_id = p_world
  ), scores as (
    select 'operating_result' as event, s.house_id, null::uuid as city_id, sum(s.operating_result)::bigint as score
    from public.my_income_statement s
    where s.house_id in (select id from houses) and s.game_day between p_first_day and p_last_day
    group by s.house_id
    union all
    select 'sea_hours', v.house_id, null,
           floor(sum(extract(epoch from v.arrives_at - v.departed_at)) / 3600)::bigint
    from game.voyages v
    where v.world_id = p_world and v.arrived_at is not null
      and game.game_day_at(v.arrived_at) between p_first_day and p_last_day
    group by v.house_id
    union all
    select 'liturgy_spending', f.house_id, null, -sum(f.amount)::bigint
    from public.my_cash_flows f
    where f.house_id in (select id from houses) and f.nature = 'liturgies' and f.game_day between p_first_day and p_last_day
    group by f.house_id
    union all
    select 'festival_spending', null, a.city_id, -sum(l.amount)::bigint
    from game.ledger_entries e
    join game.ledger_lines l on l.entry_id = e.id
    join game.accounts a on a.id = l.account_id
    where e.world_id = p_world and e.kind = 'city.festival' and a.kind = 'treasury' and not a.npc_purse
      and a.bank_id is null and a.league_id is null
      and game.game_day_at(e.created_at) between p_first_day and p_last_day
    group by a.city_id
  )
  select s.event, s.house_id, s.city_id, s.score, coalesce(h.seniority, c.seniority), coalesce(h.npc, false),
         coalesce(h.excluded, false)
  from scores s
  left join houses h on h.id = s.house_id
  left join cities c on c.id = s.city_id
  where s.score <> 0
  order by s.event, s.house_id, s.city_id;
$$;
revoke all on function game.games_scores(uuid, integer, integer) from public, anon, authenticated;
grant execute on function game.games_scores(uuid, integer, integer) to oikos_service;
