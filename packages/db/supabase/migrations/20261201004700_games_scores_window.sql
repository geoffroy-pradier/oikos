-- Scores des Jeux bornés à la fenêtre de l'Olympiade (docs/specs/06-cites-politique-communaute.md, 6.6 ;
-- 11-architecture.md ; ticket 1187). La migration 0910 lisait le compte de résultat et les flux de trésorerie par les vues
-- des maisons, dont le jour de jeu est calculé : aucun filtre n'atteignait un index, et la clôture relisait tout
-- l'historique des maisons du monde, puis, pour les fêtes, les écritures de tous les mondes.
-- Ici, les écritures et les voyages lus sont d'abord bornés par leur date, sur un index du monde, à une fenêtre qui contient
-- à coup sûr les jours demandés ; le filtre exact sur le jour de jeu, à l'horloge en vigueur, reste celui de 0910.
-- Les flux d'une écriture sont ceux de `public.my_cash_flows` (migration 0120), recopiés ligne pour ligne : mêmes natures,
-- mêmes montants (brut, taxe, intérêt), mêmes comptes (trésorerie et séquestre).
-- Le compte de résultat (`my_income_statement`) range en exploitation les natures `sales`, `purchases`, `taxes`, `upkeep`,
-- `wages`, `lodging`, `transport`, `interest` et `rents` (positifs en ventes, négatifs en charges) : leur somme sur la
-- fenêtre est la somme de ses `operating_result`.
-- Une écriture et ses comptes sont d'un même monde (`check_entry_balanced`) : lire les écritures du monde, c'est lire tous
-- les flux de ses maisons.
-- Rejouable (`create index if not exists`, `create or replace` à signature et colonnes égales, droits recréés) ; compatible
-- avec le code précédent, qui appelle la même fonction et en lit les mêmes colonnes, aux mêmes résultats.

-- Écritures d'un monde par date : la clôture et le classement provisoire lisent une Olympiade, pas l'historique.
create index if not exists ledger_entries_world_created_idx on game.ledger_entries (world_id, created_at);
-- Voyages arrivés d'un monde par date d'arrivée.
create index if not exists voyages_world_arrived_idx on game.voyages (world_id, arrived_at) where arrived_at is not null;

-- La fenêtre : le jour de jeu d'un instant est la date locale (fuseau en vigueur, décalage de moins de 16 heures en valeur
-- absolue) moins l'heure de clôture (0 à 23). Un instant des jours `p_first_day` à `p_last_day` tombe donc, en temps
-- universel, après le début du jour `p_first_day - 1` et avant celui du jour `p_last_day + 3`. Au-delà de un million de
-- jours (an 4707), la borne s'ouvre, pour ne rien exclure d'un instant lointain ; une borne nulle ne lit rien, comme 0910.
create or replace function game.games_scores(p_world uuid, p_first_day integer, p_last_day integer)
returns table (event text, house_id uuid, city_id uuid, score bigint, seniority integer, npc boolean, excluded boolean)
language sql stable security definer
set search_path = ''
as $$
  with bounds as (
    select case when p_first_day < -1000000 then '-infinity'::timestamptz
                else pg_catalog.to_timestamp((least(p_first_day, 1000000) - 1)::float8 * 86400) end as lo,
           case when p_last_day > 1000000 then 'infinity'::timestamptz
                else pg_catalog.to_timestamp((greatest(p_last_day, -1000000) + 3)::float8 * 86400) end as hi
  ), houses as (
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
  ), entries as (
    select e.id, e.kind, e.created_at
    from game.ledger_entries e
    where e.world_id = p_world
      and e.created_at >= (select b.lo from bounds b) and e.created_at < (select b.hi from bounds b)
  ), flows as (
    -- `public.my_cash_flows`, ligne par ligne, sur les écritures de la fenêtre.
    select a.house_id,
           ((e.created_at at time zone c.timezone) - make_interval(hours => c.daily_close_hour))::date
             - date '1970-01-01' as game_day,
           f.nature, f.amount
    from entries e
    join game.ledger_lines l on l.entry_id = e.id
    join game.accounts a on a.id = l.account_id
    left join game.clock_rules() c on true
    left join lateral (
      select case when e.kind = 'property.sale'
        then (select o.price_oboles from game.property_listings o where o.ledger_entry_id = e.id)
        else (select sum(t.price * t.quantity) from game.trades t where t.ledger_entry_id = e.id)
      end as gross
    ) sale on l.nature is null and l.amount > 0 and e.kind in ('market.trade', 'npc.purchase', 'property.sale')
    left join game.loan_repayments rep
      on rep.ledger_entry_id = e.id and a.kind = 'house'
         and e.kind in ('loan.repay', 'loan.collect', 'bank.loan_repay', 'bank.loan_collect')
    cross join lateral (values
      (case
         when l.nature is not null then l.nature
         when e.kind in ('market.trade', 'npc.purchase', 'merchant.trade') then
           case when l.amount > 0 then 'sales' else 'purchases' end
         when e.kind in ('market.escrow_hold', 'market.escrow_release') then 'escrow'
         when e.kind in ('upkeep.daily', 'upkeep.restart', 'property.renovate') then 'upkeep'
         when e.kind in ('lodging.daily', 'lodging.restart') then 'lodging'
         when e.kind in ('site.acquire', 'ship.acquire', 'property.buy', 'property.sale') then 'acquisitions'
         when e.kind = 'lease.rent' then 'rents'
         when e.kind in ('temple.offering', 'temple.oracle') then 'offerings'
         when e.kind in ('liturgy.perform', 'liturgy.levy') then 'liturgies'
         when e.kind in ('loan.temple_disburse', 'loan.repay', 'loan.collect', 'bank.loan_disburse', 'bank.loan_repay',
                         'bank.loan_collect') then 'loans'
         when e.kind = 'bank.charter' then 'bank_charter'
         when e.kind in ('bank.capital_in', 'bank.capital_out') then 'bank_capital'
         when e.kind in ('bank.deposit', 'bank.withdraw') then 'bank_deposits'
         when e.kind = 'voyage.departure' then 'transport'
         when e.kind = 'house.starting_grant' then 'grant'
         else 'other'
       end, coalesce(sale.gross, l.amount + coalesce(rep.interest, 0))),
      ('taxes', l.amount - sale.gross),
      ('interest', -rep.interest)
    ) f (nature, amount)
    where a.kind in ('house', 'escrow') and a.house_id in (select id from houses) and f.amount <> 0
  ), scores as (
    select 'operating_result' as event, f.house_id, null::uuid as city_id, sum(f.amount)::bigint as score
    from flows f
    where f.game_day between p_first_day and p_last_day
      and f.nature in ('sales', 'purchases', 'taxes', 'upkeep', 'wages', 'lodging', 'transport', 'interest', 'rents')
    group by f.house_id
    union all
    select 'sea_hours', v.house_id, null,
           floor(sum(extract(epoch from v.arrives_at - v.departed_at)) / 3600)::bigint
    from game.voyages v
    where v.world_id = p_world and v.arrived_at is not null
      and v.arrived_at >= (select b.lo from bounds b) and v.arrived_at < (select b.hi from bounds b)
      and game.game_day_at(v.arrived_at) between p_first_day and p_last_day
    group by v.house_id
    union all
    select 'liturgy_spending', f.house_id, null, -sum(f.amount)::bigint
    from flows f
    where f.nature = 'liturgies' and f.game_day between p_first_day and p_last_day
    group by f.house_id
    union all
    select 'festival_spending', null, a.city_id, -sum(l.amount)::bigint
    from entries e
    join game.ledger_lines l on l.entry_id = e.id
    join game.accounts a on a.id = l.account_id
    where e.kind = 'city.festival' and a.kind = 'treasury' and not a.npc_purse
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
