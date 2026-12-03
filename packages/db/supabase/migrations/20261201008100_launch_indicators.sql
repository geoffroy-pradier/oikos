-- Indicateurs de réussite d'Olympe (docs/specs/18-indicateurs-risques-conformite.md ; 15, ticket 1488).
-- Une seule fonction, lue par l'API de jeu pour la page Indicateurs : des agrégats (numérateur et dénominateur), jamais
-- un compte, une maison ni un identifiant. Elle ne lit que des tables existantes, sous les droits de l'appelant
-- (SECURITY INVOKER) : le service lit déjà ces tables, un joueur n'a aucun droit sur elles ni sur la fonction.
--   retention        : parmi les joueurs dont la première commande tombe dans les `p_window_days` jours UTC qui finissent
--                      `days` jours pleins avant `p_at`, ceux qui commandent de nouveau le jour `days` après la leur ;
--   voted_or_wrote   : parmi les joueurs actifs de la fenêtre, ceux dont une maison a voté (élection, décret, ostracisme)
--                      ou écrit un message dans la fenêtre. Le scrutin des cités pour l'hégémon n'y est pas : il est
--                      déposé au nom d'une cité, pas d'un joueur ;
--   contract         : parmi les joueurs actifs, ceux partie d'un bail ou d'un prêt de banque avec une maison d'un
--                      autre joueur, en vigueur dans la fenêtre (bail non fini avant elle ; prêt en cours ou accordé
--                      dans la fenêtre). Les maisons PNJ n'y comptent pas ;
--   paying           : parmi les joueurs actifs, ceux qui ont un droit de patron en vigueur à `p_at` ;
--   ai_cost          : coût IA estimé (millionièmes d'euro, `telemetry.ai_calls`) des `p_cost_days` jours, et joueurs
--                      actifs de ces jours.
-- Joueur actif : compte qui a passé une commande, hors opération d'intendant (comme la Vigie), dans la fenêtre.
-- Le jour est le jour UTC. Les sessions n'ont aucune source en base : aucun indicateur n'en est tiré.
-- Rejouable (`create or replace`, droits redonnés) ; aucune table ni colonne nouvelle.
create or replace function game.launch_indicators(
  p_at timestamptz, p_window_days integer, p_cost_days integer, p_retention_days integer[])
returns table (indicator text, days integer, numerator bigint, denominator bigint)
language sql stable security invoker
set search_path = ''
as $$
  with
  cmd as (
    select l.user_id, l.created_at, (l.created_at at time zone 'UTC')::date as d
    from game.command_log l
    where l.steward_id is null and l.created_at < p_at
  ),
  today as (select (p_at at time zone 'UTC')::date as d),
  first_seen as (select user_id, min(d) as d0 from cmd group by user_id),
  active as (
    select distinct user_id from cmd where created_at >= p_at - pg_catalog.make_interval(days => p_window_days)
  ),
  active_cost as (
    select distinct user_id from cmd where created_at >= p_at - pg_catalog.make_interval(days => p_cost_days)
  ),
  win as (select p_at - pg_catalog.make_interval(days => p_window_days) as since),
  actors as (
    select h.user_id from game.houses h join game.ballots b on b.house_id = h.id, win
      where b.cast_at >= win.since and b.cast_at < p_at
    union select h.user_id from game.houses h join game.decree_votes v on v.house_id = h.id, win
      where v.cast_at >= win.since and v.cast_at < p_at
    union select h.user_id from game.houses h join game.ostraca o on o.house_id = h.id, win
      where o.cast_at >= win.since and o.cast_at < p_at
    union select h.user_id from game.houses h join game.messages m on m.house_id = h.id, win
      where m.created_at >= win.since and m.created_at < p_at
  ),
  pairs as (
    select s.landlord_house_id as a, s.tenant_house_id as b
    from game.leases s, win
    where s.started_at < p_at and (s.ended_at is null or s.ended_at >= win.since)
    union all
    select bk.house_id, ln.borrower_house_id
    from game.loans ln join game.banks bk on bk.id = ln.bank_id, win
    where ln.created_at < p_at and (ln.status = 'active' or ln.created_at >= win.since)
  ),
  parties as (
    select ha.user_id from pairs p
      join game.houses ha on ha.id = p.a join game.houses hb on hb.id = p.b
      where ha.user_id is not null and hb.user_id is not null and ha.user_id <> hb.user_id
    union
    select hb.user_id from pairs p
      join game.houses ha on ha.id = p.a join game.houses hb on hb.id = p.b
      where ha.user_id is not null and hb.user_id is not null and ha.user_id <> hb.user_id
  ),
  payers as (
    select e.user_id from game.entitlements e
    where e.entitlement = 'patron' and e.starts_at <= p_at and (e.ends_at is null or e.ends_at > p_at)
      and (e.revoked_at is null or e.revoked_at > p_at)
  )
  select 'retention', n,
         count(f.user_id) filter (where exists (select 1 from cmd c where c.user_id = f.user_id and c.d = f.d0 + n))::bigint,
         count(f.user_id)::bigint
  from pg_catalog.unnest(p_retention_days) n cross join today t
  left join first_seen f on f.d0 between t.d - n - p_window_days and t.d - n - 1
  group by n
  union all
  select 'voted_or_wrote', p_window_days,
         (select count(*) from active where user_id in (select user_id from actors)),
         (select count(*) from active)
  union all
  select 'contract', p_window_days,
         (select count(*) from active where user_id in (select user_id from parties)),
         (select count(*) from active)
  union all
  select 'paying', p_window_days,
         (select count(*) from active where user_id in (select user_id from payers)),
         (select count(*) from active)
  union all
  select 'ai_cost', p_cost_days,
         (select coalesce(sum(c.cost_micro_euros), 0)::bigint from telemetry.ai_calls c
          where c.called_at >= p_at - pg_catalog.make_interval(days => p_cost_days) and c.called_at < p_at),
         (select count(*) from active_cost);
$$;

-- Par défaut, toute fonction est exécutable par tous : seule l'API de jeu (rôle de service) appelle celle-ci, pour les
-- rôles d'Olympe qu'elle a vérifiés.
revoke all on function game.launch_indicators(timestamptz, integer, integer, integer[]) from public, anon, authenticated, service_role;
grant execute on function game.launch_indicators(timestamptz, integer, integer, integer[]) to oikos_service;
