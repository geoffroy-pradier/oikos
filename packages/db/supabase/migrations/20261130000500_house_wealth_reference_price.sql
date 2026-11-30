-- Fortune au prix de référence (docs/specs/04-systemes-gestion.md, 4.1 ; 05-economie.md, 5.3 ; 06, 6.4 ; ticket 1093).
-- Un seul échange d'une unité entre deux maisons complices fixe le prix observé d'un marché, et déplaçait la fortune
-- d'une tierce (liturgies, Hybris, Gini). Stocks et cargaisons valent désormais le prix de référence du bien dans la
-- version de configuration en vigueur à l'horloge de la base ; un bien hors du catalogue n'a pas de prix. Le reste est
-- celui de la migration 20261122000304. Rejouable (`create or replace` à colonnes égales, droits redonnés, ADR 0006) ;
-- compatible avec le code précédent, qui lit les mêmes colonnes.
create or replace function game.house_wealth(p_world uuid default null)
returns table (
  house_id uuid, world_id uuid, city_id uuid, npc boolean,
  treasury bigint, escrow bigint, stock_value bigint, unpriced_stocks integer, wealth bigint
)
language sql stable security definer
set search_path = ''
as $$
  with reference_prices as (
    -- Le premier élément d'un bien, comme `referencePrice` (packages/config) ; un prix illisible le laisse sans prix.
    select distinct on (r.good_id) r.good_id, r.price
    from (
      select g ->> 'id' as good_id, n,
             case when jsonb_typeof(g -> 'referencePriceOboles') = 'number' then (g ->> 'referencePriceOboles')::numeric end as price
      from config.versions v
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(v.payload -> 'goods') = 'array' then v.payload -> 'goods' else '[]'::jsonb end)
        with ordinality x (g, n)
      where v.id = config.active_version_at(now()) and jsonb_typeof(g -> 'id') = 'string'
    ) r
    where r.price > 0 and r.price % 1 = 0
    order by r.good_id, r.n
  )
  select h.id, h.world_id, c.city_id, h.kind = 'npc',
         coalesce(t.balance, 0), coalesce(e.balance, 0), s.stock_value, s.unpriced_stocks,
         coalesce(t.balance, 0) + coalesce(e.balance, 0) + s.stock_value - d.debt + coalesce(vt.balance, 0) - k.owed + k.held
           + d.lent
  from game.houses h
  left join game.citizenships c on c.house_id = h.id
  left join game.accounts t on t.house_id = h.id and t.kind = 'house'
  left join game.accounts e on e.house_id = h.id and e.kind = 'escrow'
  left join game.banks b on b.house_id = h.id
  left join game.accounts vt on vt.bank_id = b.id
  cross join lateral (
    -- En numérique jusqu'au total : seul un total hors des entiers de 64 bits échoue, jamais un produit.
    select coalesce(sum(g.quantity::numeric * p.price), 0)::bigint as stock_value,
           (count(*) filter (where p.price is null))::integer as unpriced_stocks
    from (
      select i.good_id, i.quantity
      from game.inventories i
      where i.house_id = h.id and i.quantity > 0
      union all
      select k.good_id, k.quantity
      from game.voyages v
      join game.voyage_cargo k on k.voyage_id = v.id
      where v.house_id = h.id and v.arrived_at is null
    ) g
    left join reference_prices p on p.good_id = g.good_id
  ) s
  cross join lateral (
    -- Prêts : ce que la maison doit, de tout prêteur ; ce que sa banque a prêté et qu'on lui doit encore.
    select coalesce(sum(o.outstanding) filter (where o.borrower_house_id = h.id), 0)::bigint as debt,
           coalesce(sum(o.outstanding) filter (where o.bank_id = b.id), 0)::bigint as lent
    from game.loans o
    where (o.borrower_house_id = h.id or o.bank_id = b.id) and o.status <> 'repaid'
  ) d
  cross join lateral (
    -- Dépôts : ceux de la maison, une créance ; ceux que sa banque doit, déduits de son coffre.
    select coalesce(sum(x.balance) filter (where x.house_id = h.id), 0)::bigint as held,
           coalesce(sum(x.balance) filter (where x.bank_id = b.id), 0)::bigint as owed
    from game.bank_deposits x
    where x.house_id = h.id or x.bank_id = b.id
  ) k
  where p_world is null or h.world_id = p_world
  order by h.world_id, h.id;
$$;
revoke all on function game.house_wealth(uuid) from public, anon, authenticated;
grant execute on function game.house_wealth(uuid) to oikos_service;
