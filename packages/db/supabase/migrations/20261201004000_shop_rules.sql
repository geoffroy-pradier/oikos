-- Boutique lue par le client (docs/specs/09-monetisation.md ; 12-modele-donnees.md ; ticket 1398) : `public.shop_rules`,
-- par `game.shop_rules()`, règles publiques comme `clock_rules`, rend une ligne pour la version en vigueur (aucune sans
-- elle) : ses offres, dans son ordre (identifiant, prix en centimes d'euro, droits, durée en jours), et les bornes du don,
-- nulles quand il est fermé. Rien d'autre de la configuration ; le fournisseur de paiement n'est pas en base.
-- Rejouable (fonction et vue créées une fois, ADR 0006, droits redonnés) ; le client précédent ne la lit pas.

-- Créée une fois, comme la vue qui la lit (ADR 0006) : une clé de plus s'ajoute aux objets de `offers` sans colonne
-- nouvelle. Chaque valeur est reconstruite et typée ici, jamais recopiée de la configuration : une clé inconnue d'une
-- offre ne passe pas ; un identifiant ou un droit qui n'est pas une chaîne est écarté (identifiant nul, droit ôté de la
-- liste), jamais rendu en texte ; un élément de la liste qui n'est pas un objet n'est pas une offre ; un prix, une durée
-- ou une borne ne sortent qu'en entiers, et une valeur décimale fait échouer la lecture (22P02) au lieu d'être
-- arrondie : le schéma de la configuration la refuse avant toute publication.
do $do$
begin
  if to_regprocedure('game.shop_rules()') is null then
    create function game.shop_rules()
    returns table (offers jsonb, donation_min_cents integer, donation_max_cents integer)
    language sql stable security definer rows 1
    set search_path = ''
    as $body$
      select coalesce(
               (select jsonb_agg(jsonb_build_object(
                         'id', case when jsonb_typeof(o.offer -> 'id') = 'string' then o.offer -> 'id' end,
                         'priceCents', (o.offer ->> 'priceCents')::integer,
                         'grants', coalesce(
                           (select jsonb_agg(g.grant_id order by g.position)
                            from jsonb_array_elements(
                                   case when jsonb_typeof(o.offer -> 'grants') = 'array' then o.offer -> 'grants' end
                                 ) with ordinality g (grant_id, position)
                            where jsonb_typeof(g.grant_id) = 'string'),
                           '[]'::jsonb),
                         'durationDays', (o.offer ->> 'durationDays')::integer)
                       order by o.position)
                from jsonb_array_elements(
                       case when jsonb_typeof(s.shop -> 'offers') = 'array' then s.shop -> 'offers' end
                     ) with ordinality o (offer, position)
                where jsonb_typeof(o.offer) = 'object'),
               '[]'::jsonb),
             (s.shop -> 'donation' ->> 'minCents')::integer,
             (s.shop -> 'donation' ->> 'maxCents')::integer
      from config.versions v
      cross join lateral (
        select case when jsonb_typeof(v.payload -> 'shop') = 'object' then v.payload -> 'shop' end as shop
      ) s
      where v.id = config.active_version_at(now());
    $body$;
  end if;
end $do$;
revoke all on function game.shop_rules() from public, anon, authenticated, oikos_service, service_role;
grant execute on function game.shop_rules() to authenticated;

do $do$
begin
  if to_regclass('public.shop_rules') is null then
    create view public.shop_rules with (security_invoker = true) as
      select offers, donation_min_cents, donation_max_cents from game.shop_rules();
  end if;
end $do$;
-- Les droits par défaut de Supabase donnent tout à `service_role` sur une vue de `public` : l'API ne lit pas celle-ci,
-- elle lit la configuration directement.
revoke all on public.shop_rules from public, anon, authenticated, oikos_service, service_role;
grant select on public.shop_rules to authenticated;
