-- Négociation des marchands lue par le client (docs/specs/08-ia.md, 8.1 ; 10-ux-ui.md ; ticket 1233).
-- `public.merchant_negotiation_rules`, par `game.merchant_negotiation_rules()`, règles publiques comme `clock_rules`,
-- rend une ligne pour la version en vigueur (aucune sans elle) : si le dialogue avec les marchands est ouvert, et le
-- nombre de tours de contre-offre par offre et par jour de jeu (nul sans section de négociation).
-- Rien d'autre de la configuration de l'IA : ni modèle, ni prix, ni budget, ni quota, ni les autres usages.
-- `public.my_merchant_rounds` rend, par maison du joueur et par offre, les tours qu'elle y a déjà joués ce jour de jeu.
-- Rejouable (fonction et vues créées une fois, ADR 0006, droits redonnés) ; le client précédent ne les lit pas.

-- Dialogue ouvert : l'interrupteur de l'usage `merchant` et un quota par maison non nul, ce dont l'API juge avant tout
-- message (`merchant.submitDialogue`) ; absents d'une version publiée avant le dialogue, l'usage est coupé, comme
-- `DEFAULT_AI`. Le plafond du mois, qui dépend de la dépense, n'en fait pas partie : l'API le dit par son refus.
-- Chaque valeur est typée ici : un booléen qui n'est pas `true` ferme, un quota qui n'est pas un nombre ferme, et un
-- nombre de tours qui n'est pas un nombre est nul ; un nombre décimal fait échouer la lecture (22P02) au lieu d'être
-- arrondi, comme `shop_rules` : le schéma de la configuration le refuse avant toute publication.
do $do$
begin
  if to_regprocedure('game.merchant_negotiation_rules()') is null then
    create function game.merchant_negotiation_rules()
    returns table (dialogue_open boolean, rounds_per_day integer)
    language sql stable security definer rows 1
    set search_path = ''
    as $body$
      select coalesce(v.payload #> '{ai,usages,merchant,enabled}' = 'true'::jsonb, false)
               and case when jsonb_typeof(v.payload #> '{ai,merchantDailyQuotaPerHouse}') = 'number'
                        then (v.payload #>> '{ai,merchantDailyQuotaPerHouse}')::numeric > 0
                        else false end,
             case when jsonb_typeof(v.payload #> '{merchants,negotiation,roundsPerDay}') = 'number'
                  then (v.payload #>> '{merchants,negotiation,roundsPerDay}')::integer end
      from config.versions v
      where v.id = config.active_version_at(now());
    $body$;
  end if;
end $do$;
revoke all on function game.merchant_negotiation_rules() from public, anon, authenticated, oikos_service, service_role;
grant execute on function game.merchant_negotiation_rules() to authenticated;

-- Tours du jour : les contre-offres de la maison sur l'offre, au jour de jeu de maintenant, à l'horloge en vigueur
-- (`game.clock_rules()`, la même que `game.game_day_at`, qui les compte pour `merchant.counterOffer`). Lues au nom du
-- joueur : la règle `merchant_counter_offers_own` (migration 0810) ne lui rend que celles de ses maisons. Sans horloge
-- ou sous un fuseau inconnu de la base, aucune ligne : l'API refuse alors toute contre-offre.
do $do$
begin
  if to_regclass('public.merchant_negotiation_rules') is null then
    create view public.merchant_negotiation_rules with (security_invoker = true) as
      select dialogue_open, rounds_per_day from game.merchant_negotiation_rules();
  end if;
  if to_regclass('public.my_merchant_rounds') is null then
    create view public.my_merchant_rounds with (security_invoker = true) as
      select c.house_id, c.world_id, c.offer_id, c.game_day, count(*)::integer as rounds
      from game.merchant_counter_offers c
      join game.clock_rules() k
        on c.game_day = ((now() at time zone k.timezone) - make_interval(hours => k.daily_close_hour))::date
                        - date '1970-01-01'
      group by c.house_id, c.world_id, c.offer_id, c.game_day;
  end if;
end $do$;
-- Les droits par défaut de Supabase donnent tout à `service_role` sur une vue de `public` : l'API ne lit pas celles-ci,
-- elle lit la configuration et les contre-offres directement.
revoke all on public.merchant_negotiation_rules, public.my_merchant_rounds
  from public, anon, authenticated, oikos_service, service_role;
grant select on public.merchant_negotiation_rules, public.my_merchant_rounds to authenticated;
