-- Banques de joueurs : le déposant lit la couverture de sa banque (docs/specs/05-economie.md, 5.4 ; 12-modele-donnees.md ;
-- ticket 1402).
-- La couverture est le coffre rapporté aux dépôts que la banque doit, intérêts crédités compris, en points de base,
-- arrondie à l'inférieur et bornée à 10 000 (100 %) : au-delà, le coffre couvre tous les dépôts, et le déposant n'apprend
-- pas de combien, donc rien du capital du banquier.
-- Seul un déposant la lit, pour une banque où il garde un dépôt non vide : `game.my_deposit_coverage()`, au nom du
-- propriétaire, puisque le déposant ne voit ni le coffre ni les autres dépôts, ne rend que les dépôts non vides des
-- maisons de l'appelant ; `my_deposits` la lit à côté de chaque dépôt (`coverage_bps`), nulle pour un dépôt soldé.
-- Ni le coffre, ni le total des dépôts, ni les prêts ne se lisent : ils restent au banquier (`my_bank`).
-- Rejouable (fonction créée une fois, droits recréés, colonne ajoutée à la vue une fois, ADR 0006) ; compatible avec le
-- code précédent, qui lit les mêmes colonnes de `my_deposits`, la nouvelle venant en dernier.

do $do$
begin
  if to_regprocedure('game.my_deposit_coverage()') is null then
    create function game.my_deposit_coverage()
    returns table (house_id uuid, bank_id uuid, coverage_bps integer)
    language sql stable security definer
    set search_path = ''
    as $body$
      select d.house_id, d.bank_id,
             least(10000, floor(v.balance::numeric * 10000 / k.owed))::integer
      from game.bank_deposits d
      join game.accounts v on v.bank_id = d.bank_id
      cross join lateral (select sum(x.balance) as owed from game.bank_deposits x where x.bank_id = d.bank_id) k
      where d.house_id in (select game.current_house_ids()) and d.balance > 0;
    $body$;
  end if;
end $do$;
revoke all on function game.my_deposit_coverage() from public, anon, oikos_service;
grant execute on function game.my_deposit_coverage() to authenticated;

-- Dépôts de la maison (migration 9993), plus la couverture de leur banque, en fin de colonnes, une fois.
do $do$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'my_deposits' and column_name = 'coverage_bps') then
    create or replace view public.my_deposits with (security_invoker = true) as
      select d.id, d.world_id, d.bank_id, b.name as bank_name, b.city_id, b.deposit_rate_bps, d.house_id, d.balance,
             d.created_at, c.coverage_bps
      from game.bank_deposits d
      join game.banks b on b.id = d.bank_id
      left join game.my_deposit_coverage() c on c.house_id = d.house_id and c.bank_id = d.bank_id;
  end if;
end $do$;
revoke all on public.my_deposits from public, anon;
grant select on public.my_deposits to authenticated;
