-- Modèles de décret des conflits (docs/specs/06-cites-politique-communaute.md, 6.3 et 6.5 ; ticket 741) : déclaration
-- (`conflict_declare`) et paix (`conflict_peace`), fermés par la configuration initiale. Leur règlement vient avec les
-- migrations 701 et 702 ; jusque-là, un tel décret ne se propose pas (`DECREE_MODEL_CLOSED`).
-- Rejouable : la contrainte garde son nom (un test d'intégration la compare à `DECREE_MODELS`) et n'est remplacée que si
-- elle ignore ces modèles. Le code précédent ne propose aucun de ces modèles.

do $$
begin
  if not exists (select 1 from pg_constraint
                 where conrelid = 'game.decrees'::regclass and conname = 'decrees_model_check'
                   and pg_get_constraintdef(oid) like '%''conflict_peace''%') then
    alter table game.decrees drop constraint if exists decrees_model_check;
    alter table game.decrees add constraint decrees_model_check
      check (model in ('market_tax_rate', 'port_dues', 'public_works', 'festival', 'ostracism',
                       'league_found', 'league_join', 'league_admit', 'league_leave', 'league_contribution',
                       'conflict_declare', 'conflict_peace'));
  end if;
end $$;
