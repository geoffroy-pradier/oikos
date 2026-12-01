-- Lectures des escales des marchands PNJ et natures de leurs marchés (docs/specs/08-ia.md, 8.1 ; 04-systemes-gestion.md,
-- 4.1 ; 12-modele-donnees.md ; ticket 744). Un joueur lit, dans les mondes de ses maisons, les escales en cours et leurs
-- offres, avec ce qui reste de chacune ; ni celles à venir, ni la graine, ni le jour de planification, ni qui a pris
-- quoi. Les comptes d'une maison rangent ses marchés avec un marchand en ventes (le marchand achète) et en achats (il
-- vend), comme ceux de l'agora, au montant de l'écriture, sans taxe.
-- Rejouable (règles et droits recréés, vues créées une fois, ADR 0006, `create or replace` à colonnes égales) ;
-- compatible avec le code précédent, qui lit les mêmes colonnes de `my_cash_flows`.

grant select (id, world_id, model, city_id, start_day, end_day, starts_at, ends_at) on game.merchant_visits
  to authenticated;
grant select (id, world_id, visit_id, good_id, side, quantity, price_oboles) on game.merchant_offers to authenticated;
drop policy if exists merchant_visits_in_port on game.merchant_visits;
create policy merchant_visits_in_port on game.merchant_visits for select to authenticated
  using (starts_at <= now() and now() < ends_at and world_id in (select game.current_world_ids()));
-- Une offre se lit avec son escale : la sous-requête passe par la règle des escales.
drop policy if exists merchant_offers_in_port on game.merchant_offers;
create policy merchant_offers_in_port on game.merchant_offers for select to authenticated
  using (exists (select 1 from game.merchant_visits v where v.id = visit_id));

-- Ce qu'une offre lisible a déjà servi, toutes maisons confondues, sans dire à qui ; nul pour une offre que le joueur
-- ne lit pas. Le journal des stocks reste fermé aux joueurs.
create or replace function game.merchant_offer_served(p_offer uuid) returns bigint
language sql stable security definer
set search_path = ''
as $$
  select case when exists (select 1 from game.merchant_offers o join game.merchant_visits v on v.id = o.visit_id
                          where o.id = p_offer and v.starts_at <= now() and now() < v.ends_at
                            and v.world_id in (select game.current_world_ids()))
    then (select coalesce(sum(s.quantity), 0)::bigint from game.stock_ledger s where s.merchant_offer_id = p_offer)
  end;
$$;
revoke all on function game.merchant_offer_served(uuid) from public, anon, oikos_service;
grant execute on function game.merchant_offer_served(uuid) to authenticated;

do $do$
begin
  if to_regclass('public.merchant_visits') is null then
    create view public.merchant_visits with (security_invoker = true) as
      select id, world_id, model, city_id, start_day, end_day, starts_at, ends_at from game.merchant_visits;
  end if;
  if to_regclass('public.merchant_offers') is null then
    create view public.merchant_offers with (security_invoker = true) as
      select o.id, o.world_id, o.visit_id, v.model, v.city_id, v.ends_at, o.good_id, o.side, o.price_oboles, o.quantity,
             o.quantity - game.merchant_offer_served(o.id) as remaining
      from game.merchant_offers o
      join game.merchant_visits v on v.id = o.visit_id;
  end if;
end $do$;
revoke all on public.merchant_visits, public.merchant_offers from public, anon;
grant select on public.merchant_visits, public.merchant_offers to authenticated;

-- Flux de trésorerie : la migration 304, plus les marchés avec un marchand PNJ (`merchant.trade`), en ventes ou en achats
-- selon le signe, au montant de la ligne (il n'y a pas de taxe).
create or replace view public.my_cash_flows with (security_invoker = true) as
  select house_id, account, game_day, nature, sum(amount)::bigint as amount
  from (
    select a.house_id,
           case a.kind when 'house' then 'treasury' else a.kind end as account,
           ((e.created_at at time zone c.timezone) - make_interval(hours => c.daily_close_hour))::date
             - date '1970-01-01' as game_day,
           f.nature, f.amount
    from game.accounts a
    join game.ledger_lines l on l.account_id = a.id
    join game.ledger_entries e on e.id = l.entry_id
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
    where a.kind in ('house', 'escrow') and f.amount <> 0
  ) flows
  group by house_id, account, game_day, nature
  having sum(amount) <> 0;
