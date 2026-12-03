-- Jour de jeu de la Timè d'une liturgie accomplie (docs/specs/06-cites-politique-communaute.md, 6.4 ;
-- 12-modele-donnees.md ; ticket 1437, relecture sensible de #1105). La garde de la Timè (migration 1325) rattache une
-- ligne `liturgy_performed` à une liturgie de sa maison accomplie maintenant, puis la rend avant le contrôle des clôtures :
-- rien ne vérifiait son jour de jeu, que le service pouvait écrire à sa guise. Une liturgie accomplie l'est au jour de
-- jeu de l'instant présent (migration 4100), et sa Timè l'est au même jour, celui du règlement (`settled_day`).
-- Rejouable (`create or replace`, déclencheur recréé) ; compatible avec le code précédent, qui écrit déjà ce jour
-- (`liturgy.perform`). Un déclencheur à part, après la garde de la Timè (ordre des noms) : celle-ci ne change pas.

create or replace function game.guard_honor_liturgy_day() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform 1 from game.liturgies l
  where l.id = new.reference and l.status = 'performed' and l.settled_day = new.game_day;
  if not found then
    raise exception 'a performed liturgy is credited on the game day it is performed' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
revoke execute on function game.guard_honor_liturgy_day() from public, anon, authenticated, oikos_service;
drop trigger if exists honor_ledger_liturgy_day on game.honor_ledger;
create trigger honor_ledger_liturgy_day before insert on game.honor_ledger
  for each row when (new.reason = 'liturgy_performed')
  execute function game.guard_honor_liturgy_day();
