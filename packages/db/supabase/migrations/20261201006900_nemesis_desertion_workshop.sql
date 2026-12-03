-- Némésis : seul un atelier déserte, vérifié par la base (docs/specs/07-dieux-faveur-evenements.md, 7.2 ;
-- 12-modele-donnees.md ; ticket 1444, suite de 1104).
-- Le moteur de #1104 fait déserter le plus ancien atelier en marche de la maison, un site dont la recette est un atelier
-- (`siteType` `workshop`) dans la version de configuration de la clôture. À la validation, la base le vérifie désormais :
-- le site déserté a, dans la version que lit la clôture du jour de l'issue (`daily_closes.config_version_id`), une
-- recette d'atelier. Un champ, un verger ou un site dont la recette manque à cette version ne déserte pas.
-- Rejouable (`create or replace` d'une fonction à la signature inchangée ; déclencheur inchangé, migration 202).
-- Compatible avec le code précédent : le moteur de #1104, sur `main` avant cette migration et jamais précédé d'un
-- déploiement (#33), choisit déjà un atelier de la configuration qu'il inscrit à sa clôture, et ne nomme aucun site quand
-- la maison n'a aucun atelier ; le contrôle ne refuse donc aucune clôture qu'il joue.

-- Le reste de la fonction est celui de la migration 202.
create or replace function game.check_nemesis_omen_effects() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  omen game.nemesis_omens;
begin
  select * into omen from game.nemesis_omens o where o.id = new.id;
  if omen.inventory_id is not null and not exists (
       select 1 from game.stock_ledger l where l.nemesis_id = omen.id and l.from_inventory_id = omen.inventory_id
         and l.quantity = omen.quantity) then
    raise exception 'a fire destroys its share of the stock' using errcode = 'restrict_violation';
  end if;
  if omen.site_id is not null and not exists (
       select 1 from game.sites s where s.id = omen.site_id and s.halted_at >= omen.settled_at) then
    raise exception 'a deserted workshop halts with its sanction' using errcode = 'restrict_violation';
  end if;
  if omen.site_id is not null and not exists (
       select 1 from game.daily_closes c
       join config.versions v on v.id = c.config_version_id
       join game.sites s on s.id = omen.site_id
       cross join lateral jsonb_array_elements(case when jsonb_typeof(v.payload -> 'recipes') = 'array'
                                                 then v.payload -> 'recipes' else '[]' end) r
       where c.world_id = omen.world_id and c.game_day = omen.settled_day
         and r ->> 'id' = s.recipe_id and r ->> 'siteType' = 'workshop') then
    raise exception 'only a workshop of the close configuration deserts' using errcode = 'restrict_violation';
  end if;
  return null;
end;
$$;
revoke execute on function game.check_nemesis_omen_effects() from public, anon, authenticated, oikos_service;
