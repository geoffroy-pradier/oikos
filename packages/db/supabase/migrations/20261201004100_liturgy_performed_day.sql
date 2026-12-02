-- Jour de jeu d'une liturgie accomplie (docs/specs/06-cites-politique-communaute.md, 6.4 ; ticket 1105, relecture
-- Fable D12). La garde du règlement (migration 9730) date l'instant du règlement (`settled_at`), et la clôture prouve
-- le jour d'un prélèvement (le sien, enregistré dans la même transaction) ; rien ne vérifiait le jour de jeu d'un
-- accomplissement, que le service pouvait écrire à sa guise. Une liturgie accomplie l'est le jour de jeu de l'instant
-- présent, à l'horloge de la configuration en vigueur, comme le calcule `liturgy.perform` (`gameDayAt`) : même règle
-- que le jour d'un emprunt (migration 9920).
-- Rejouable (`create or replace`, déclencheur recréé) ; compatible avec le code précédent, qui écrit déjà ce jour.
-- Un déclencheur à part, après la garde du règlement (ordre des noms) : celle-ci ne change pas.

create or replace function game.guard_liturgy_performed_day() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.settled_day is distinct from game.game_day_at(now()) then
    raise exception 'a liturgy is performed on the game day of now' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
revoke execute on function game.guard_liturgy_performed_day() from public, anon, authenticated, oikos_service;
drop trigger if exists liturgies_settle_day on game.liturgies;
create trigger liturgies_settle_day before update on game.liturgies
  for each row when (old.status = 'assigned' and new.status = 'performed')
  execute function game.guard_liturgy_performed_day();
