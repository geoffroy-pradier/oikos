-- Export des comptes de la maison, réservé au Mécène (docs/specs/09-monetisation.md ; ticket 752). `public.my_ledger_export`
-- rend les lignes du grand livre des comptes de la maison (trésorerie, séquestre) : écriture, ligne, date, jour de jeu,
-- nature de l'écriture et marqueur de la ligne, montant en oboles. Elle ne rend rien sans droit `patron` en cours. Vue
-- `security_invoker` sous les règles par ligne de la migration 32 : ni les autres lignes d'une écriture (contrepartie,
-- taxe), ni les comptes d'une autre maison, ni le droit d'un autre compte ne sont lisibles. Les flux par nature et le
-- compte de résultat de l'export viennent de `my_cash_flows` et `my_income_statement`, déjà lisibles par le compte.
-- Rejouable : vue créée une fois (ADR 0006), droits reposés. Le code précédent ne la lit pas.

do $do$
begin
  if to_regclass('public.my_ledger_export') is null then
    create view public.my_ledger_export with (security_invoker = true) as
      select a.house_id, e.id as entry_id, l.id as line_id, e.created_at,
             ((e.created_at at time zone c.timezone) - make_interval(hours => c.daily_close_hour))::date
               - date '1970-01-01' as game_day,
             e.kind, case a.kind when 'house' then 'treasury' else a.kind end as account, l.nature, l.amount
      from game.ledger_lines l
      join game.accounts a on a.id = l.account_id
      join game.ledger_entries e on e.id = l.entry_id
      left join game.clock_rules() c on true
      where a.kind in ('house', 'escrow')
        and exists (select 1 from game.entitlements p
                    where p.entitlement = 'patron' and p.starts_at <= now() and (p.ends_at is null or p.ends_at > now()));
  end if;
end $do$;
-- Identifiant de la ligne, lisible sur les seules lignes du compte : il achève l'ordre des pages de l'export, qu'une
-- écriture à plusieurs lignes sur un même compte (entretien et salaires) laisserait sinon partiel.
grant select (id) on game.ledger_lines to authenticated;
revoke all on public.my_ledger_export from public, anon, authenticated, oikos_service, service_role;
grant select on public.my_ledger_export to authenticated;
