-- Lectures des négociations avec les marchands PNJ (docs/specs/08-ia.md, 8.1 et 8.2 ; ticket 745). Un joueur lit les
-- contre-offres de ses maisons et ce que chaque marchand en retient, jamais la réserve du marchand, ni l'écriture, ni
-- les négociations des autres maisons.
-- Rejouable (règles et droits recréés, vues créées une fois, ADR 0006) ; le code précédent ne lit pas ces vues.

grant select (id, world_id, house_id, offer_id, game_day, round, quantity, price_oboles, outcome, reply_oboles,
              created_at)
  on game.merchant_counter_offers to authenticated;
grant select (id, world_id, house_id, model, offer_id, fact, game_day, created_at) on game.merchant_memories
  to authenticated;
drop policy if exists merchant_counter_offers_own on game.merchant_counter_offers;
create policy merchant_counter_offers_own on game.merchant_counter_offers for select to authenticated
  using (house_id in (select game.current_house_ids()));
drop policy if exists merchant_memories_own on game.merchant_memories;
create policy merchant_memories_own on game.merchant_memories for select to authenticated
  using (house_id in (select game.current_house_ids()));

do $do$
begin
  if to_regclass('public.my_merchant_counter_offers') is null then
    create view public.my_merchant_counter_offers with (security_invoker = true) as
      select id, world_id, house_id, offer_id, game_day, round, quantity, price_oboles, outcome, reply_oboles, created_at
      from game.merchant_counter_offers;
  end if;
  -- Une ligne par maison et par marchand : ce qu'il en retient.
  if to_regclass('public.my_merchant_memories') is null then
    create view public.my_merchant_memories with (security_invoker = true) as
      select house_id, world_id, model,
             count(*) filter (where fact = 'deal')::integer as deals,
             count(*) filter (where fact = 'abandoned')::integer as abandons,
             max(game_day) as last_day
      from game.merchant_memories
      group by house_id, world_id, model;
  end if;
end $do$;
revoke all on public.my_merchant_counter_offers, public.my_merchant_memories from public, anon;
grant select on public.my_merchant_counter_offers, public.my_merchant_memories to authenticated;
