-- Hégémon membre de sa ligue, à la validation (docs/specs/06-cites-politique-communaute.md, 6.5 ; ticket 1101, point 2).
-- Les gardes des ligues (migrations 500 et 1010) contrôlent chaque écriture seule : une entrée, une sortie, un passage de
-- l'hégémonie, une dissolution. Qu'à la fin d'une transaction l'hégémon d'une ligue en activité en soit membre, et
-- qu'une ligue sans membre soit dissoute, n'était tenu que par le moteur : une sortie de l'hégémon sans passage de
-- l'hégémonie, ou du dernier membre sans dissolution, était admise.
--
-- Contrôle différé, à la validation, après une fondation ou une sortie, seules écritures qui le rompraient (une entrée
-- ajoute un membre ; un passage de l'hégémonie et une dissolution ont leur garde) : une ligue en activité a son
-- hégémon parmi ses membres présents, donc au moins un membre. Qu'une ligue dissoute n'en ait aucun, les gardes le
-- tiennent déjà : une dissolution sans membre, sous le verrou de la ligue, qu'une entrée prend aussi. Une fondation
-- écrit la ligue puis sa fondatrice dans la même transaction, un départ de l'hégémon fait passer l'hégémonie dans la
-- même transaction (`leagueDecrees`) : rien de ce que le moteur écrit n'est refusé. Les deux tables sont relues à la
-- validation, sous READ COMMITTED (le niveau du service) ; les écritures concurrentes d'une même ligue s'ordonnent
-- déjà par le verrou de sa ligne (garde des membres) ou par celui de la clôture du monde.
--
-- Rejouable : fonction remplacée, déclencheurs recréés. Compatible avec le code précédent, qui écrit déjà ces
-- invariants ; les lignes existantes ne sont pas relues, la création d'un déclencheur ne vérifiant rien.

create or replace function game.check_league_hegemon_member() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  league game.leagues;
begin
  if tg_table_name = 'leagues' then
    select * into league from game.leagues l where l.id = new.id;
  else
    select * into league from game.leagues l where l.id = new.league_id;
  end if;
  if league.dissolved_at is null and not exists (
       select 1 from game.league_members m
       where m.league_id = league.id and m.city_id = league.hegemon_city_id and m.left_at is null) then
    raise exception 'an active league has its hegemon among its members'
      using errcode = 'check_violation', constraint = 'leagues_hegemon_member';
  end if;
  return null;
end;
$$;
revoke execute on function game.check_league_hegemon_member() from public, anon, authenticated, oikos_service;

drop trigger if exists leagues_hegemon_member on game.leagues;
create constraint trigger leagues_hegemon_member after insert on game.leagues
  deferrable initially deferred for each row execute function game.check_league_hegemon_member();
drop trigger if exists league_members_hegemon_member on game.league_members;
create constraint trigger league_members_hegemon_member after update of left_at on game.league_members
  deferrable initially deferred for each row when (new.left_at is not null)
  execute function game.check_league_hegemon_member();
