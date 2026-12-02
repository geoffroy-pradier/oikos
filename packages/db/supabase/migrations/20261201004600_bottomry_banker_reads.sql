-- Prêt maritime : lecture du banquier (docs/specs/05-economie.md, 5.4 ; 12-modele-donnees.md ; #1147).
-- La maison de la banque lit, pour chaque prêt de sa banque, le voyage d'un prêt maritime (migration 0501), son navire
-- et sa cité d'arrivée (migration 0500), l'arrivée de ce voyage, nulle tant qu'il est en mer, et l'instant de son
-- annulation (migration 0502), nul pour un prêt remboursé : une annulation ne se lit plus au seul `principal_repaid`.
-- Pour offrir un prêt maritime, elle lit aussi (`bank_borrower_ships`) les navires des autres maisons de joueurs qui
-- pourraient partir de son port : à quai dans la cité de sa banque, armés, d'une classe qui porte une cargaison dans la
-- configuration en vigueur (pas de galère) et engagés dans aucun conflit en cours ; leur identifiant, leur maison, leur
-- classe et cette cité, rien d'autre. Limite connue : des lectures répétées montrent à peu près quand un navire arrive à
-- ce port ou en part, sans origine ni destination.
-- Rejouable : la fonction et la vue `my_bank_loans`, créées une fois par les migrations 0304 et 3600 (ADR 0006),
-- gagnent leurs colonnes une fois ; la fonction nouvelle est remplacée à signature égale, sa vue créée une fois ; droits
-- recréés.
-- Compatible avec le code précédent, qui lit les mêmes colonnes de `my_bank_loans` et ne lit pas la vue nouvelle.

do $do$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'my_bank_loans' and column_name = 'cancelled_at') then
    drop view if exists public.my_bank_loans;
    drop function if exists game.my_bank_loans();
    -- Prêts de la banque de la maison, au nom du propriétaire (migrations 0304 et 3600), plus, en fin de colonnes, le
    -- voyage d'un prêt maritime, son navire, sa cité d'arrivée, son arrivée et son annulation.
    create function game.my_bank_loans()
    returns table (
      id uuid, world_id uuid, bank_id uuid, borrower_house_id uuid, principal bigint, rate_bps integer, term_days integer,
      interest bigint, borrowed_day integer, due_day integer, due_at timestamptz, principal_repaid bigint,
      interest_repaid bigint, outstanding bigint, status text, defaulted_day integer, offer_id uuid,
      collateral_kind text, collateral_city_id uuid, collateral_good_id text, collateral_quantity bigint,
      collateral_property_id uuid, created_at timestamptz, written_off bigint, voyage_id uuid, collateral_ship_id uuid,
      collateral_to_city_id uuid, voyage_arrived_at timestamptz, cancelled_at timestamptz
    )
    language sql stable security definer
    set search_path = ''
    as $body$
      select o.id, o.world_id, o.bank_id, o.borrower_house_id, o.principal, o.rate_bps, o.term_days, o.interest,
             o.borrowed_day, o.due_day, o.due_at, o.principal_repaid, o.interest_repaid, o.outstanding, o.status,
             o.defaulted_day, o.offer_id, f.collateral_kind, f.collateral_city_id, f.collateral_good_id,
             f.collateral_quantity, f.collateral_property_id, o.created_at, o.written_off, o.voyage_id,
             f.collateral_ship_id, f.collateral_to_city_id, v.arrived_at, c.created_at
      from game.loans o
      join game.bank_loan_offers f on f.id = o.offer_id
      join game.banks b on b.id = o.bank_id
      left join game.voyages v on v.id = o.voyage_id
      left join game.loan_cancellations c on c.loan_id = o.id
      where b.house_id in (select game.current_house_ids());
    $body$;
    create view public.my_bank_loans with (security_invoker = true) as select * from game.my_bank_loans();
  end if;
end $do$;
revoke all on function game.my_bank_loans() from public, anon, oikos_service;
grant execute on function game.my_bank_loans() to authenticated;
revoke all on public.my_bank_loans from public, anon;
grant select on public.my_bank_loans to authenticated;

-- Navires que la banque de la maison peut nommer dans une offre de prêt maritime, au nom du propriétaire : la règle
-- par ligne des navires ne les montre qu'à leur maison. Seule une maison qui tient une banque les lit, et seulement
-- ceux qui pourraient partir de son port : à quai dans la cité de sa banque, armés, d'une classe dont la capacité est
-- positive dans la configuration en vigueur (une classe inconnue ne se lit pas) et engagés dans aucun conflit en cours ;
-- jamais ses propres navires ni ceux des maisons de PNJ, qui n'empruntent pas.
create or replace function game.bank_borrower_ships()
returns table (id uuid, house_id uuid, class_id text, docked_city_id uuid)
language sql stable security definer
set search_path = ''
as $body$
  select s.id, s.house_id, s.class_id, s.docked_city_id
  from game.ships s
  join game.houses h on h.id = s.house_id and h.kind = 'player'
  where s.laid_up_at is null
    and s.house_id not in (select game.current_house_ids())
    and exists (select 1 from game.banks b
                where b.world_id = s.world_id and b.city_id = s.docked_city_id
                  and b.house_id in (select game.current_house_ids()))
    and exists (select 1 from config.versions v, jsonb_array_elements(v.payload -> 'ships' -> 'classes') c
                where v.id = config.active_version_at(now())
                  and c ->> 'id' = s.class_id and (c ->> 'capacityUnits')::numeric > 0)
    and not exists (select 1 from game.conflict_galleys g
                    join game.conflicts f on f.id = g.conflict_id and f.ended_at is null
                    where g.ship_id = s.id);
$body$;
do $do$
begin
  if to_regclass('public.bank_borrower_ships') is null then
    create view public.bank_borrower_ships with (security_invoker = true) as
      select id, house_id, class_id, docked_city_id from game.bank_borrower_ships();
  end if;
end $do$;
revoke all on function game.bank_borrower_ships() from public, anon, oikos_service;
grant execute on function game.bank_borrower_ships() to authenticated;
revoke all on public.bank_borrower_ships from public, anon;
grant select on public.bank_borrower_ships to authenticated;
