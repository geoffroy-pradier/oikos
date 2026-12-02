-- Appel d'une exclusion (docs/specs/15-back-office-olympe.md, 15.1 ; ticket 1102, relecture Fable D9) : une exclusion
-- proposée et pas encore validée ne s'appelle pas. Elle n'est ni annoncée au compte ni appliquée, et `moderation.appeal`
-- la tient déjà pour inconnue ; la garde de la migration 700 admettait pourtant son appel, écrit sous `oikos_service`,
-- que la décision pouvait ensuite accueillir sans rien lever : validée après, l'exclusion était en vigueur avec un appel
-- déjà accueilli. Une garde de plus le refuse, à côté de `admin.guard_sanction`, qu'elle ne change pas.
-- Rejouable (`create or replace`, déclencheur recréé) ; le code précédent n'écrit jamais un tel appel.

create or replace function admin.guard_sanction_appeal() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.appeal_body is distinct from old.appeal_body and old.kind = 'ban' and old.validated_by is null then
    raise exception 'an exclusion is appealed once confirmed'
      using errcode = 'check_violation', constraint = 'sanctions_appeal_confirmed';
  end if;
  return new;
end;
$$;

revoke execute on function admin.guard_sanction_appeal() from public, anon, authenticated, oikos_service;

drop trigger if exists sanctions_guard_appeal on admin.sanctions;
create trigger sanctions_guard_appeal before update on admin.sanctions
  for each row execute function admin.guard_sanction_appeal();
