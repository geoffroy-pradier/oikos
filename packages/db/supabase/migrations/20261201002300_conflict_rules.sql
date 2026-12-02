-- Règles publiques des conflits (docs/specs/06-cites-politique-communaute.md, 6.5 ; ticket 1287).
-- La commande `conflict.contribute` exige la valeur vue : le client doit savoir quels biens sont des vivres et ce que
-- chacun vaut, sans porter de constante d'équilibrage (règle 1). Même montage que `liturgy_rules` (migration 9900) et
-- `good_tiers` (migration 8730) : le schéma `config` reste fermé ; `game.conflict_rules()`, exécutée au nom du
-- propriétaire, ne rend de la version en vigueur que la part du tribut, la Timè gagnée et les vivres acceptés, chacun
-- avec son prix de référence, celui qui fixe sa valeur (6.5). Aucun autre prix de référence ne sort.
-- Une ligne au plus ; aucune sans version en vigueur ou sans section `conflicts` (objet), comme `liturgy_rules`.
-- Les vivres suivent l'ordre de `supplyGoodIds`, chacun une fois ; un vivre absent du catalogue, ou sans prix
-- numérique, est écarté, comme l'API le refuse (`GOOD_NOT_SUPPLY`) ; un bien en double prend le premier prix, comme
-- l'API (`find`). La configuration publiée les interdit déjà (`conflictsIssues`).
-- Rejouable : fonction et vue créées sous condition (ADR 0006), droits redonnés ; le code précédent ne les lit pas.
do $do$
begin
  if to_regprocedure('game.conflict_rules()') is null then
    create function game.conflict_rules()
    returns table (tribute_share_bps integer, honor_gain integer, supplies jsonb)
    language sql stable security definer
    set search_path = ''
    as $$
      select (c ->> 'tributeShareBps')::integer, (c ->> 'honorGain')::integer,
        coalesce((
          select jsonb_agg(jsonb_build_object('goodId', s.good_id, 'referencePriceOboles', p.price) order by s.n)
          from (
            select i.id #>> '{}' as good_id, min(i.n) as n
            from jsonb_array_elements(
              case when jsonb_typeof(c -> 'supplyGoodIds') = 'array' then c -> 'supplyGoodIds' else '[]'::jsonb end)
              with ordinality i(id, n)
            where jsonb_typeof(i.id) = 'string'
            group by i.id #>> '{}'
          ) s
          cross join lateral (
            select g -> 'referencePriceOboles' as price
            from jsonb_array_elements(
              case when jsonb_typeof(v.payload -> 'goods') = 'array' then v.payload -> 'goods' else '[]'::jsonb end)
              with ordinality x(g, m)
            where x.g ->> 'id' = s.good_id
            order by x.m
            limit 1
          ) p
          where jsonb_typeof(p.price) = 'number'), '[]'::jsonb)
      from config.versions v
      cross join lateral (select v.payload -> 'conflicts' as c) k
      where v.id = config.active_version_at(now()) and jsonb_typeof(k.c) = 'object';
    $$;
  end if;
  if to_regclass('public.conflict_rules') is null then
    create view public.conflict_rules with (security_invoker = true) as
      select tribute_share_bps, honor_gain, supplies from game.conflict_rules();
  end if;
end $do$;
revoke all on function game.conflict_rules() from public, anon, authenticated, oikos_service, service_role;
grant execute on function game.conflict_rules() to authenticated;
-- Les droits par défaut de Supabase donnent tout à `service_role` sur une vue de `public` : l'API ne lit pas celle-ci.
revoke all on public.conflict_rules from public, anon, authenticated, oikos_service, service_role;
grant select on public.conflict_rules to authenticated;
