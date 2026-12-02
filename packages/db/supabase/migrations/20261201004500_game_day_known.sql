-- Jour de jeu inconnu de la base (docs/specs/03-boucles-progression.md ; ticket 1111, relecture Fable D3).
-- Sans horloge en vigueur, ou avec un fuseau absent de `pg_timezone_names`, `game.game_day_at` rend nul. Les gardes d'un
-- emprunt (migrations 9920, 0301, 0600, 0502) et d'un remboursement de la maison (9921, 0503) le refusaient déjà, faute
-- d'égalité avec un jour nul, mais sous un message qui accusait le jour écrit. Ce déclencheur passe avant elles (ordre
-- des noms) et nomme la cause. Il ne refuse rien de plus : un prélèvement de la clôture porte le jour de la clôture, et
-- un dépôt ou un retrait reste permis sans jour de jeu (colonne nulle, que rien ne lit) : la clôture puise dans les
-- dépôts pour les liturgies (6.4), et elle doit continuer.
-- Rejouable (`create or replace`, déclencheurs recréés) ; compatible avec le code précédent : un fuseau connu ne change
-- rien, et un fuseau inconnu refusait déjà ces écritures.

create or replace function game.require_game_day() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if game.game_day_at(now()) is null then
    raise exception 'game day unknown: no clock in force, or its time zone is unknown to the database'
      using errcode = 'restrict_violation', hint = 'Give this time zone back to PostgreSQL (specification 03, Vigie).';
  end if;
  return new;
end;
$$;
revoke all on function game.require_game_day() from public, anon, authenticated;

drop trigger if exists loans_game_day_known on game.loans;
create trigger loans_game_day_known before insert on game.loans
  for each row execute function game.require_game_day();
drop trigger if exists loan_repayments_game_day_known on game.loan_repayments;
create trigger loan_repayments_game_day_known before insert on game.loan_repayments
  for each row when (new.kind = 'repay') execute function game.require_game_day();
