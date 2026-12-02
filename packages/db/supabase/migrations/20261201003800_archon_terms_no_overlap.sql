-- Mandats de l'archonte sans recouvrement (docs/specs/06-cites-politique-communaute.md, 6.2 ; ticket 1101, point 1).
-- La garde des élections (migration 71) fixe l'ordre des dates d'une élection, et celle des charges (migrations 71 et
-- 9222) aligne une charge sur le calendrier de son élection ; rien ne bornait une élection par rapport aux autres de sa
-- cité : sous le service, deux élections aux mandats recouvrants pouvaient pourvoir deux archontes en même temps.
-- Une contrainte d'exclusion le refuse désormais : dans une cité et pour une charge, les périodes d'exercice de deux
-- charges ne se recouvrent pas, si bien qu'un seul archonte au plus est en charge à chaque instant. Une période va du
-- début du mandat (inclus) à sa fin, ou à l'instant où la charge est quittée (ostracisme, `vacated_at`), exclus : le
-- mandat suivant commence à la fin du précédent sans le recouvrir, et une charge quittée garde la période qu'elle a
-- exercée. Le moteur ne pourvoit pas une charge quittée avant la fin de son mandat (6.2) ; la base admettrait une charge
-- qui commence à l'instant où l'autre est quittée. La contrainte porte sur les charges : une élection seule ne fait pas
-- d'archonte. Quitter une charge raccourcit sa période et ne peut pas créer de recouvrement.
--
-- Données existantes : le moteur ouvre chaque élection à la fin du mandat de la précédente ou plus tard
-- (`archonOpening`), et l'horloge ne change pas (03, `config.cancel_clock_changing_activations`) ; une base en service
-- n'a donc aucun recouvrement, que la création de la contrainte vérifie. Rejouable : extension et contrainte créées une
-- fois. Compatible avec le code précédent, qui n'écrit jamais de mandat recouvrant.

-- Égalité des identifiants dans un index GiST : extension de confiance, livrée avec Postgres, dans le schéma des
-- extensions de Supabase (créé s'il manque, comme sur une base neuve hors Supabase).
create schema if not exists extensions;
create extension if not exists btree_gist schema extensions;

do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'game.offices'::regclass and conname = 'offices_terms_disjoint') then
    alter table game.offices add constraint offices_terms_disjoint
      exclude using gist (city_id with =, office with =, tstzrange(starts_at, coalesce(vacated_at, ends_at)) with &&);
  end if;
end $$;
