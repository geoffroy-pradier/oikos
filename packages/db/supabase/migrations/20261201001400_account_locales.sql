-- Langue du compte (docs/specs/10-ux-ui.md, Exigences ; 01-vision.md, Cible ; 12-modele-donnees.md ; ticket 756). Le
-- français ou l'anglais, choisi à la première visite d'après le navigateur, changé dans les Réglages, et qui suit le
-- compte d'un appareil à l'autre ; le moteur la lit pour ses notifications et ses courriels. Seul le compte la lit, par
-- `public.my_locale`, sous règle par ligne ; il ne l'écrit que par la commande `account.setLocale`, au nom du service.
-- Aucune ligne : le compte n'a pas encore choisi. Elle part avec le compte (`on delete cascade`).
-- Rejouable (`if not exists`, règles recréées, vue créée une fois) ; le code précédent ne lit ni n'écrit cette table.

create table if not exists game.account_locales (
  user_id uuid primary key references auth.users (id) on delete cascade,
  locale text not null,
  constraint account_locales_locale check (locale in ('fr', 'en'))
);

-- Droits : le compte lit sa propre langue ; le service la pose et la change, sans jamais la supprimer ni changer de
-- compte.
alter table game.account_locales enable row level security;
revoke all on game.account_locales from public, anon, authenticated, oikos_service;
grant select (user_id, locale) on game.account_locales to authenticated;
grant select on game.account_locales to oikos_service;
grant insert (user_id, locale) on game.account_locales to oikos_service;
grant update (locale) on game.account_locales to oikos_service;
drop policy if exists account_locales_read_own on game.account_locales;
create policy account_locales_read_own on game.account_locales for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists service_all on game.account_locales;
create policy service_all on game.account_locales for all to oikos_service using (true) with check (true);

-- Lecture du compte : sa langue, sous la règle par ligne (vue créée une fois, ADR 0006).
do $do$
begin
  if to_regclass('public.my_locale') is null then
    create view public.my_locale with (security_invoker = true) as
      select locale from game.account_locales;
  end if;
end $do$;
-- Les droits par défaut de Supabase donnent tout à `service_role` sur une vue de `public` : l'API lit la table.
revoke all on public.my_locale from public, anon, authenticated, oikos_service, service_role;
grant select on public.my_locale to authenticated;
