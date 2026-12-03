-- Modèle de décret de la contribution du trésor d'une ligue à un conflit (docs/specs/06-cites-politique-communaute.md, 6.3
-- et 6.5 ; ticket 1230) : `league_conflict_contribution`, proposé par l'archonte de la cité hégémon, qui désigne sa ligue,
-- un conflit et un montant. Son règlement, sans jour de règlement comme les décrets de ligue et de conflit, vient avec la
-- migration 5010 ; jusque-là, un tel décret adopté reste adopté (la garde des décrets n'admet encore ni son application
-- ni sa caducité).
-- Rejouable : les contraintes gardent leur nom (un test d'intégration compare la première à `DECREE_MODELS`) et ne sont
-- remplacées que si elles ignorent ce modèle. Le code précédent ne propose pas ce modèle.

do $$
begin
  if not exists (select 1 from pg_constraint
                 where conrelid = 'game.decrees'::regclass and conname = 'decrees_model_check'
                   and pg_get_constraintdef(oid) like '%''league_conflict_contribution''%') then
    alter table game.decrees drop constraint if exists decrees_model_check;
    alter table game.decrees add constraint decrees_model_check
      check (model in ('market_tax_rate', 'port_dues', 'public_works', 'festival', 'ostracism',
                       'league_found', 'league_join', 'league_admit', 'league_leave', 'league_contribution',
                       'conflict_declare', 'conflict_peace', 'league_conflict_contribution'));
  end if;
  -- Caduque sans jour de règlement, comme un décret de ligue ou de conflit.
  if not exists (select 1 from pg_constraint
                 where conrelid = 'game.decrees'::regclass and conname = 'decrees_settled'
                   and pg_get_constraintdef(oid) like '%''league_conflict_contribution''%') then
    alter table game.decrees drop constraint if exists decrees_settled;
    alter table game.decrees add constraint decrees_settled check (
      (settled_day is not null)
        = (model in ('public_works', 'festival', 'league_contribution') and status in ('applied', 'lapsed'))
      and (status <> 'lapsed'
           or model in ('public_works', 'festival', 'league_contribution',
                        'league_found', 'league_join', 'league_admit', 'league_leave',
                        'conflict_declare', 'conflict_peace', 'league_conflict_contribution')));
  end if;
end $$;
