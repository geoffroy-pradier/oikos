-- Âge déclaré (docs/specs/18-indicateurs-risques-conformite.md, Conformité ; 09-monetisation.md ; 12-modele-donnees.md ;
-- ticket 750). Le mois et l'année de naissance d'un compte, déclarés à la fondation de sa première maison, et rien de
-- plus : ni jour, ni pièce d'identité. Donnée personnelle : seul le compte lui-même la lit, par `public.my_birth`, sous
-- règle par ligne ; aucune vue publique, aucun événement ni aucun journal ne la porte. Une déclaration se corrige vers un
-- âge plus jeune par le joueur, vers un âge plus grand seulement par l'équipe (rôle `super_admin` ou `support`, jamais
-- pour son propre compte), ce que la base garde ici, comme les commandes. Elle part avec le compte (`on delete cascade`).
-- Rejouable (`if not exists`, `create or replace` à signature inchangée, déclencheur, règles et vue recréés ou créés
-- une fois) ; le code précédent ne lit ni n'écrit cette table.

create table if not exists game.birth_declarations (
  user_id uuid primary key references auth.users (id) on delete cascade,
  birth_year smallint not null,
  birth_month smallint not null,
  declared_at timestamptz not null default now(),
  -- Dernière correction, et le membre de l'équipe qui l'a faite quand elle vieillit la déclaration ; nul sinon.
  corrected_at timestamptz,
  corrected_by uuid references auth.users (id) on delete set null,
  constraint birth_declarations_month check (birth_month between 1 and 12),
  constraint birth_declarations_year check (birth_year between 1900 and 9999)
);

-- Une naissance n'est jamais postérieure au mois en cours, compté au fuseau le plus avancé (UTC+14) ; les commandes la
-- comparent exactement, au fuseau du jeu. Une déclaration naît maintenant, sans correction. Elle ne change ni de compte
-- ni de date de déclaration. Une correction est datée par la base ; vers une naissance plus ancienne (un âge plus grand),
-- elle est faite par un autre compte que celui qui déclare, qui porte le rôle `super_admin` ou `support` ; vers une
-- naissance plus tardive, par le compte, qui efface alors l'auteur d'une correction d'équipe précédente.
create or replace function game.guard_birth_declaration() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.birth_year, new.birth_month) > (extract(year from now() at time zone 'Etc/GMT-14')::int,
                                          extract(month from now() at time zone 'Etc/GMT-14')::int) then
    raise exception 'a birth is not in the future'
      using errcode = 'check_violation', constraint = 'birth_declarations_not_future';
  end if;
  if tg_op = 'INSERT' then
    if new.declared_at is distinct from now() or new.corrected_at is not null or new.corrected_by is not null then
      raise exception 'a birth is declared now, uncorrected' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  if new.user_id is distinct from old.user_id or new.declared_at is distinct from old.declared_at then
    raise exception 'a birth declaration keeps its account and date' using errcode = 'restrict_violation';
  end if;
  if (new.birth_year, new.birth_month) = (old.birth_year, old.birth_month) then
    -- Seul l'effacement du compte de l'équipe (`on delete set null`) touche une déclaration sans la corriger.
    if new.corrected_at is distinct from old.corrected_at
       or (new.corrected_by is distinct from old.corrected_by and new.corrected_by is not null) then
      raise exception 'a correction changes the birth' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  new.corrected_at := now();
  if (new.birth_year, new.birth_month) < (old.birth_year, old.birth_month) then
    if new.corrected_by is null or new.corrected_by = new.user_id or not exists (
      select 1 from admin.roles r where r.user_id = new.corrected_by and r.role in ('super_admin', 'support')
    ) then
      raise exception 'only the team declares an older birth'
        using errcode = 'check_violation', constraint = 'birth_declarations_older_by_team';
    end if;
  elsif new.corrected_by is not null then
    raise exception 'the account itself declares a younger birth'
      using errcode = 'check_violation', constraint = 'birth_declarations_younger_by_account';
  end if;
  return new;
end $$;
revoke execute on function game.guard_birth_declaration() from public, anon, authenticated, oikos_service;
drop trigger if exists birth_declarations_guard on game.birth_declarations;
create trigger birth_declarations_guard before insert or update on game.birth_declarations
  for each row execute function game.guard_birth_declaration();

-- Droits : le compte lit sa propre déclaration ; le service la déclare et la corrige, sans jamais la supprimer.
alter table game.birth_declarations enable row level security;
revoke all on game.birth_declarations from public, anon, authenticated, oikos_service;
grant select (user_id, birth_year, birth_month) on game.birth_declarations to authenticated;
grant select on game.birth_declarations to oikos_service;
grant insert (user_id, birth_year, birth_month) on game.birth_declarations to oikos_service;
grant update (birth_year, birth_month, corrected_by) on game.birth_declarations to oikos_service;
drop policy if exists birth_declarations_read_own on game.birth_declarations;
create policy birth_declarations_read_own on game.birth_declarations for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists service_all on game.birth_declarations;
create policy service_all on game.birth_declarations for all to oikos_service using (true) with check (true);

-- Lecture du compte : sa déclaration, sous la règle par ligne (vue créée une fois, ADR 0006).
do $do$
begin
  if to_regclass('public.my_birth') is null then
    create view public.my_birth with (security_invoker = true) as
      select birth_year, birth_month from game.birth_declarations;
  end if;
end $do$;
revoke all on public.my_birth from public, anon;
grant select on public.my_birth to authenticated;
