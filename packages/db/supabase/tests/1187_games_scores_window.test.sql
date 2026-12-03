begin;
select plan(14);

-- Scores des Jeux bornés à la fenêtre de l'Olympiade (#1187, migration 20261201004700). La fonction doit rendre, pour
-- toute fenêtre et toute horloge, exactement ce que rendait la lecture par les vues des maisons (migration 0910), recopiée
-- ici. Deux mondes : Jeux (j), avec Alice (a), Bob (b, qui a aussi un séquestre) et Eudore (e, PNJ), deux cités ; Ailleurs
-- (x), avec Dion (d) et deux cités. Une écriture toutes les demi-heures, et une autre une microseconde avant, autour des
-- changements d'heure de mars et d'octobre 2026 à Paris, de natures variées ; des voyages arrivés aux mêmes instants.
-- Toutes les cinq heures, des échanges taxés réglés par le séquestre, des ventes de biens et des remboursements avec
-- intérêt (#1531) : sans eux, omettre la taxe, l'intérêt ou le séquestre ne changeait aucun score comparé.
insert into game.worlds (id, slug, name) values
  ('01900000-0000-7000-8000-0000001187f0', 'fenetre', 'Fenêtre'), ('01900000-0000-7000-8000-0000001187f9', 'ailleurs-1187', 'Ailleurs');
insert into game.cities (id, world_id, slug, name, created_at) values
  ('01900000-0000-7000-8000-0000001187c1', '01900000-0000-7000-8000-0000001187f0', 'kalliste-1187', 'Kallistè', now() - interval '1 day'),
  ('01900000-0000-7000-8000-0000001187c2', '01900000-0000-7000-8000-0000001187f0', 'halos-1187', 'Halos', now()),
  ('01900000-0000-7000-8000-0000001187c3', '01900000-0000-7000-8000-0000001187f9', 'xenia-1187', 'Xénia', now()),
  ('01900000-0000-7000-8000-0000001187c4', '01900000-0000-7000-8000-0000001187f9', 'xanthe-1187', 'Xanthè', now());
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000001187a' || n)::uuid, 'fenetre-' || n || '@example.test' from unnest(array['a', 'b', 'd']) n;
insert into game.houses (id, world_id, user_id, name, blazon, kind, created_at)
select ('00000000-0000-7000-8000-0000001187' || n || '1')::uuid, ('01900000-0000-7000-8000-0000001187' || w)::uuid,
       case when kind = 'npc' then null else ('00000000-0000-4000-8000-0000001187a' || n)::uuid end, 'Maison ' || n, '{}', kind,
       now() - age * interval '1 day'
from (values ('a', 'f0', 'player', 9), ('b', 'f0', 'player', 5), ('e', 'f0', 'npc', 2), ('d', 'f9', 'player', 1)) h (n, w, kind, age);
insert into game.accounts (id, world_id, kind, house_id)
select ('00000000-0000-7000-8000-0000001187' || n || k)::uuid, ('01900000-0000-7000-8000-0000001187' || w)::uuid,
       case k when 'a' then 'house' else 'escrow' end, ('00000000-0000-7000-8000-0000001187' || n || '1')::uuid
from (values ('a', 'f0', 'a'), ('b', 'f0', 'a'), ('b', 'f0', 'b'), ('e', 'f0', 'a'), ('d', 'f9', 'a')) h (n, w, k);

-- Le jeu d'essai ne valide rien et ne vise que la lecture : les gardes et les soldes du grand livre ne jouent pas.
alter table game.ledger_entries disable trigger user;
alter table game.ledger_lines disable trigger user;
alter table game.ships disable trigger ships_guard;
alter table game.voyages disable trigger voyages_guard, disable trigger voyages_settled;

create function pg_temp.account(w text, key text) returns uuid language sql as $$
  select id from game.accounts where world_id = ('01900000-0000-7000-8000-0000001187' || w)::uuid and system_key = key
$$;
create function pg_temp.treasury(city text) returns uuid language sql as $$
  select id from game.accounts where kind = 'treasury' and not npc_purse and bank_id is null and league_id is null
    and city_id = ('01900000-0000-7000-8000-0000001187' || city)::uuid
$$;
-- Une écriture datée de deux lignes, `amount` oboles de `source` à `payee` ; ses métadonnées sont uniques à l'écriture.
create function pg_temp.post(w text, kind text, at timestamptz, source uuid, payee uuid, amount bigint, nature text default null)
returns void language sql as $$
  with entry as (insert into game.ledger_entries (world_id, kind, created_at, meta)
                 values (('01900000-0000-7000-8000-0000001187' || w)::uuid, kind, at,
                         jsonb_build_object('houseId', gen_random_uuid(), 'leaseId', gen_random_uuid(),
                                            'siteId', gen_random_uuid(), 'gameDay', 0)) returning id)
  insert into game.ledger_lines (entry_id, account_id, amount, nature)
  select id, payee, amount, case when nature = 'payee' then 'wages' end from entry
  union all select id, source, -amount, case when nature = 'source' then 'wages' end from entry
$$;

-- Écritures : la n-ième demi-heure de chaque bloc, et une microseconde avant ; nature, maison et montant tournent.
select pg_temp.post(w, kind, at, source, payee, amount, nature)
from (
  select n, at, 1 + (n * 37) % 500 as amount,
         case when n % 13 = 12 then 'f9' else 'f0' end as w,
         ('00000000-0000-7000-8000-0000001187' || (array['a', 'b', 'e'])[1 + n % 3] || 'a')::uuid as house,
         n % 12 as k
  from (
    select row_number() over (order by at) as n, at
    from (select generate_series(b, b + interval '6 days', interval '30 minutes') + d as at
          from unnest(array[timestamptz '2026-03-26 00:00+00', timestamptz '2026-10-22 00:00+00']) b,
               unnest(array[interval '0', interval '-1 microsecond']) d) t
  ) t
) g
cross join lateral (select
  case k when 0 then 'npc.purchase' when 1 then 'merchant.trade' when 2 then 'upkeep.daily' when 3 then 'lodging.daily'
         when 4 then 'lease.rent' when 5 then 'site.wages' when 6 then 'liturgy.perform' when 7 then 'liturgy.levy'
         when 8 then 'market.escrow_hold' when 9 then 'games.reward' when 10 then 'voyage.departure' else 'city.festival' end as kind,
  case when w = 'f9' then case when k = 11 then pg_temp.treasury('c3') else pg_temp.account('f9', 'sink_upkeep') end
       when k = 11 then pg_temp.treasury(case when g.n % 2 = 0 then 'c1' else 'c2' end)
       when k in (0, 9) or (k in (1, 4) and g.n % 2 = 0) then pg_temp.account(w, 'faucet_npc_purchases')
       else case when w = 'f9' then '00000000-0000-7000-8000-0000001187da'::uuid else g.house end end as source,
  case when w = 'f9' then case when k = 11 then pg_temp.account('f9', 'sink_festivals') else '00000000-0000-7000-8000-0000001187da'::uuid end
       when k = 8 then '00000000-0000-7000-8000-0000001187bb'::uuid
       when k = 11 then pg_temp.account(w, 'sink_festivals')
       when k in (0, 9) or (k in (1, 4) and g.n % 2 = 0) then g.house
       else pg_temp.account(w, 'sink_upkeep') end as payee,
  case when k = 5 then case when g.n % 2 = 0 then 'source' else 'payee' end end as nature
) p;
-- Une dotation ancienne, hors de toute fenêtre bornée.
select pg_temp.post('f0', 'house.starting_grant', '2025-01-01 00:00+00', pg_temp.account('f0', 'faucet_starting_grant'),
                    '00000000-0000-7000-8000-0000001187aa', 7000);

-- Les branches taxe, intérêt et séquestre des flux (#1531) : échanges `market.trade` avec leur ligne `game.trades`, ventes
-- de biens, remboursements de prêts du temple. Écritures équilibrées, sans ligne nulle ; gardes levées comme plus haut.
alter table game.orders disable trigger user;
alter table game.trades disable trigger user;
alter table game.properties disable trigger user;
alter table game.property_listings disable trigger user;
alter table game.loans disable trigger user;
alter table game.loan_repayments disable trigger user;
create function pg_temp.entry(w text, kind text, at timestamptz, meta jsonb, accounts uuid[], amounts bigint[])
returns uuid language sql as $$
  with entry as (insert into game.ledger_entries (world_id, kind, created_at, meta)
                 values (('01900000-0000-7000-8000-0000001187' || w)::uuid, kind, at, meta) returning id),
       lines as (insert into game.ledger_lines (entry_id, account_id, amount)
                 select entry.id, u.account, u.amount
                 from entry, unnest(accounts, amounts) u (account, amount) where u.amount <> 0)
  select id from entry
$$;
create function pg_temp.house(n text, k text) returns uuid language sql as $$
  select ('00000000-0000-7000-8000-0000001187' || n || k)::uuid
$$;
-- Un prêt du temple de 100 000 oboles à 5 % sur un an, versé le 1er juin 2025, pour Alice, Bob et Dion.
insert into game.loans (world_id, lender, borrower_house_id, principal, rate_bps, term_days, interest, borrowed_day, due_day,
                        due_at, outstanding, disbursement_entry_id, created_at)
select ('01900000-0000-7000-8000-0000001187' || w)::uuid, 'temple', pg_temp.house(n, '1'), 100000, 500, 365, 5000, 20240, 20605,
       '2026-06-01 12:00+00', 105000,
       pg_temp.entry(w, 'loan.temple_disburse', '2025-06-01 12:00+00', '{}',
                     array[pg_temp.account(w, 'faucet_temple_loans'), pg_temp.house(n, 'a')], array[-100000, 100000]),
       '2025-06-01 12:00+00'
from (values ('a', 'f0'), ('b', 'f0'), ('d', 'f9')) l (n, w);
-- La i-ième écriture de ces branches, à l'instant `at`. Selon i modulo 5 : un échange (0, 1), une vente (2), un
-- remboursement dans Fenêtre (3) ou dans Ailleurs (4).
create function pg_temp.special(i integer, at timestamptz) returns void language plpgsql as $$
declare
  f0 constant uuid := '01900000-0000-7000-8000-0000001187f0';
  c1 constant uuid := '01900000-0000-7000-8000-0000001187c1';
  units bigint := 1 + i % 5;
  unit_price bigint := 1 + (i * 13) % 40;
  seller text := (array['a', 'e', 'b'])[1 + (i / 5) % 3];
  buyer text := (array['e', 'b', 'a'])[1 + (i / 5) % 3];
  borrower text := case when i % 5 = 4 then 'd' when (i / 5) % 2 = 0 then 'a' else 'b' end;
  w text := case when i % 5 = 4 then 'f9' else 'f0' end;
  paid_interest bigint := case when i % 3 = 0 then 0 else 1 + (i * 7) % 40 end;
  paid_principal bigint := case when i % 3 = 1 then 0 else 1 + (i * 11) % 300 end;
  gross bigint;
  tax bigint;
  sell_order uuid;
  buy_order uuid;
  listing uuid := game.uuid_v7();
  property uuid;
begin
  if i % 5 in (0, 1) then
    -- Alice ou Eudore vend, Bob paie le brut depuis son séquestre ; taxe de 3 % arrondie vers le bas (nulle sous
    -- 34 oboles), partagée entre le puits et le trésor de Kallistè.
    seller := case when i % 5 = 0 then 'a' else 'e' end;
    gross := unit_price * units;
    tax := gross * 3 / 100;
    insert into game.orders (world_id, city_id, house_id, good_id, side, price, quantity, remaining, created_at)
    values (f0, c1, pg_temp.house(seller, '1'), 'wheat', 'sell', unit_price, units, units, at - interval '1 hour')
    returning id into sell_order;
    insert into game.orders (world_id, city_id, house_id, good_id, side, price, quantity, remaining, created_at)
    values (f0, c1, pg_temp.house('b', '1'), 'wheat', 'buy', unit_price, units, units, at - interval '1 hour')
    returning id into buy_order;
    insert into game.trades (world_id, sell_order_id, buy_order_id, price, quantity, ledger_entry_id, created_at)
    values (f0, sell_order, buy_order, unit_price, units,
            pg_temp.entry('f0', 'market.trade', at, '{}',
                          array[pg_temp.house('b', 'b'), pg_temp.house(seller, 'a'), pg_temp.account('f0', 'sink_market_tax'),
                                pg_temp.treasury('c1')],
                          array[-gross, gross - tax, tax / 2, tax - tax / 2]), at);
  elsif i % 5 = 2 then
    -- Vente d'un bien de Kallistè, taxe de 3 % arrondie vers le haut : la vente d'une obole est toute en taxe, et le
    -- vendeur n'a pas de ligne.
    gross := case when i % 8 = 2 then 1 else 50 + (i * 97) % 2000 end;
    tax := (gross * 3 + 99) / 100;
    insert into game.properties (world_id, city_id, size_id, lot, owner_house_id, acquired_at)
    values (f0, c1, 'townhouse', i, pg_temp.house(buyer, '1'), at) returning id into property;
    insert into game.property_listings (id, world_id, property_id, house_id, kind, price_oboles, created_at, closed_at, outcome,
                                        ledger_entry_id)
    values (listing, f0, property, pg_temp.house(seller, '1'), 'sale',
            gross, at - interval '1 day', at, 'sold',
            pg_temp.entry('f0', 'property.sale', at, jsonb_build_object('listingId', listing, 'propertyId', property),
                          array[pg_temp.house(buyer, 'a'), pg_temp.house(seller, 'a'), pg_temp.account('f0', 'sink_market_tax'),
                                pg_temp.treasury('c1')],
                          array[-gross, gross - tax, tax / 2, tax - tax / 2]));
  else
    -- Intérêt seul, principal seul, ou les deux ; l'intérêt au puits du temple, le principal à son robinet.
    insert into game.loan_repayments (world_id, loan_id, house_id, interest, principal, game_day, ledger_entry_id, created_at)
    select l.world_id, l.id, l.borrower_house_id, paid_interest, paid_principal, 20500,
           pg_temp.entry(w, 'loan.repay', at, '{}',
                         array[pg_temp.house(borrower, 'a'), pg_temp.account(w, 'sink_temple_interest'),
                               pg_temp.account(w, 'faucet_temple_loans')],
                         array[-paid_interest - paid_principal, paid_interest, paid_principal]), at
    from game.loans l where l.borrower_house_id = pg_temp.house(borrower, '1');
  end if;
end $$;
-- Toutes les cinq heures, et une microseconde avant, sur chaque bloc : les changements d'heure (29 mars et 25 octobre,
-- 01 h 00 UTC) en sont.
select count(*)
from (select row_number() over (order by at)::integer as i, at
      from (select generate_series(b + interval '3 hours', b + interval '6 days', interval '5 hours') + d as at
            from unnest(array[timestamptz '2026-03-26 00:00+00', timestamptz '2026-10-22 00:00+00']) b,
                 unnest(array[interval '0', interval '-1 microsecond']) d) t) s,
     pg_temp.special(s.i, s.at);

insert into game.ships (id, world_id, house_id, class_id, docked_city_id)
select ('00000000-0000-7000-8000-0000001187' || n || '5')::uuid, ('01900000-0000-7000-8000-0000001187' || w)::uuid,
       ('00000000-0000-7000-8000-0000001187' || n || '1')::uuid, 'bireme', null
from (values ('a', 'f0'), ('b', 'f0'), ('d', 'f9')) s (n, w);
insert into game.voyages (world_id, house_id, ship_id, from_city_id, to_city_id, departed_at, arrives_at, arrived_at)
select ('01900000-0000-7000-8000-0000001187' || w)::uuid, ('00000000-0000-7000-8000-0000001187' || n || '1')::uuid,
       ('00000000-0000-7000-8000-0000001187' || n || '5')::uuid, ('01900000-0000-7000-8000-0000001187' || c)::uuid,
       ('01900000-0000-7000-8000-0000001187' || to_c)::uuid, at - sea, at - (i % 4) * interval '1 minute', at
from (select i, at, (array['a', 'b', 'd'])[1 + i % 3] as n, case when i % 3 = 2 then 'f9' else 'f0' end as w,
             case when i % 3 = 2 then 'c3' else 'c1' end as c, case when i % 3 = 2 then 'c4' else 'c2' end as to_c, (i % 5) * interval '1 hour' + interval '13 minutes' as sea
      from (select row_number() over (order by at) as i, at
            from (select generate_series(b, b + interval '6 days', interval '7 hours') + d as at
                  from unnest(array[timestamptz '2026-03-26 00:00+00', timestamptz '2026-10-22 00:00+00']) b,
                       unnest(array[interval '0', interval '-1 microsecond']) d) t) t) v;

-- La lecture de la migration 0910, par les vues des maisons et le jour de jeu calculé.
create function pg_temp.scores_0910(p_world uuid, p_first_day integer, p_last_day integer)
returns table (event text, house_id uuid, city_id uuid, score bigint, seniority integer, npc boolean, excluded boolean)
language sql stable as $$
  with houses as (
    select h.id, h.kind = 'npc' as npc,
           (row_number() over (order by h.created_at, h.id) - 1)::integer as seniority,
           exists (select 1 from admin.sanctions x
                   where x.user_id = h.user_id and x.kind = 'ban' and x.validated_by is not null
                     and x.starts_at <= statement_timestamp()
                     and (x.ends_at is null or x.ends_at > statement_timestamp())) as excluded
    from game.houses h where h.world_id = p_world
  ), cities as (
    select c.id, (row_number() over (order by c.created_at, c.id) - 1)::integer as seniority
    from game.cities c where c.world_id = p_world
  ), scores as (
    select 'operating_result' as event, s.house_id, null::uuid as city_id, sum(s.operating_result)::bigint as score
    from public.my_income_statement s
    where s.house_id in (select id from houses) and s.game_day between p_first_day and p_last_day
    group by s.house_id
    union all
    select 'sea_hours', v.house_id, null,
           floor(sum(extract(epoch from v.arrives_at - v.departed_at)) / 3600)::bigint
    from game.voyages v
    where v.world_id = p_world and v.arrived_at is not null
      and game.game_day_at(v.arrived_at) between p_first_day and p_last_day
    group by v.house_id
    union all
    select 'liturgy_spending', f.house_id, null, -sum(f.amount)::bigint
    from public.my_cash_flows f
    where f.house_id in (select id from houses) and f.nature = 'liturgies' and f.game_day between p_first_day and p_last_day
    group by f.house_id
    union all
    select 'festival_spending', null, a.city_id, -sum(l.amount)::bigint
    from game.ledger_entries e
    join game.ledger_lines l on l.entry_id = e.id
    join game.accounts a on a.id = l.account_id
    where e.world_id = p_world and e.kind = 'city.festival' and a.kind = 'treasury' and not a.npc_purse
      and a.bank_id is null and a.league_id is null
      and game.game_day_at(e.created_at) between p_first_day and p_last_day
    group by a.city_id
  )
  select s.event, s.house_id, s.city_id, s.score, coalesce(h.seniority, c.seniority), coalesce(h.npc, false),
         coalesce(h.excluded, false)
  from scores s
  left join houses h on h.id = s.house_id
  left join cities c on c.id = s.city_id
  where s.score <> 0
  order by s.event, s.house_id, s.city_id;
$$;
create function pg_temp.now_scores(w uuid, f integer, l integer) returns text language sql as $$
  select coalesce(string_agg(format('%s:%s:%s:%s:%s:%s', event, coalesce(house_id, city_id), score, seniority, npc, excluded),
                             ' ' order by event, house_id, city_id), '')
  from game.games_scores(w, f, l)
$$;
create function pg_temp.old_scores(w uuid, f integer, l integer) returns text language sql as $$
  select coalesce(string_agg(format('%s:%s:%s:%s:%s:%s', event, coalesce(house_id, city_id), score, seniority, npc, excluded),
                             ' ' order by event, house_id, city_id), '')
  from pg_temp.scores_0910(w, f, l)
$$;

-- Fenêtres : chaque premier jour autour des deux blocs (jours 20538 à 20544 et 20748 à 20754), sur 1 et 3 jours dans
-- Fenêtre et sur 3 jours dans Ailleurs, plus des bornes nulles, inversées, lointaines ou extrêmes dans les deux mondes.
create temporary table windows as
select w, f, f + len - 1 as l
from (values ('01900000-0000-7000-8000-0000001187f0'::uuid, 1), ('01900000-0000-7000-8000-0000001187f0', 3),
             ('01900000-0000-7000-8000-0000001187f9', 3)) v (w, len),
     (select generate_series(20534, 20546) as f union all select generate_series(20744, 20756)) d
union all
select w, f, l
from unnest(array['01900000-0000-7000-8000-0000001187f0', '01900000-0000-7000-8000-0000001187f9']::uuid[]) w,
     (values (null::integer, 20540), (20540, null), (20541, 20540), (-2147483648, 2147483647), (-2000000, 20540),
             (20540, 2000000), (-1000001, 20540), (20540, 1000001), (2147483647, 2147483647)) b (f, l);
create temporary table compared (clock text, w uuid, f integer, l integer, now_scores text, old_scores text);
-- Les branches taxe, intérêt et séquestre que les vues lisent, par maison de Fenêtre, un jour d'une fenêtre d'un jour, à un
-- montant non nul : la fonction qui omettrait cette branche rendrait, pour cette maison et cette fenêtre, un résultat
-- d'exploitation différent de ce montant, et la comparaison échouerait.
create temporary table branches (clock text, branch text);
create function pg_temp.compare(clock text) returns void language sql as $$
  insert into compared select clock, w, f, l, pg_temp.now_scores(w, f, l), pg_temp.old_scores(w, f, l) from windows;
  insert into branches
  select distinct clock, b.branch
  from (select f.house_id, f.game_day,
               sum(f.amount) filter (where f.nature = 'taxes') as taxes,
               sum(f.amount) filter (where f.nature = 'interest') as interest,
               sum(f.amount) filter (where f.account = 'escrow' and f.nature in ('sales', 'purchases', 'taxes', 'upkeep',
                                                    'wages', 'lodging', 'transport', 'interest', 'rents')) as escrow
        from public.my_cash_flows f
        where f.house_id in (select id from game.houses where world_id = '01900000-0000-7000-8000-0000001187f0')
          and (f.game_day between 20534 and 20546 or f.game_day between 20744 and 20756)
        group by f.house_id, f.game_day) d
  cross join lateral (values ('taxes', d.taxes), ('interest', d.interest), ('escrow', d.escrow)) b (branch, amount)
  where b.amount <> 0;
$$;
-- Une horloge par version de configuration, activée maintenant : la dernière activée fait foi.
create function pg_temp.clock(id text, clock jsonb) returns void language sql as $$
  insert into config.versions (id, payload) values (id::uuid, jsonb_build_object('clock', clock));
  insert into config.activations (version_id, activate_at) values (id::uuid, now());
$$;

select pg_temp.clock('00000000-0000-7000-8000-00000011c701', '{"dailyCloseHour": 4, "timezone": "Europe/Paris", "seasonDays": 7}');
select pg_temp.compare('Paris, 4 h');
select pg_temp.clock('00000000-0000-7000-8000-00000011c702', '{"dailyCloseHour": 0, "timezone": "Pacific/Kiritimati", "seasonDays": 7}');
select pg_temp.compare('Kiritimati, 0 h');
select pg_temp.clock('00000000-0000-7000-8000-00000011c705', '{"dailyCloseHour": 23, "timezone": "Etc/GMT+12", "seasonDays": 7}');
select pg_temp.compare('UTC-12, 23 h');
select pg_temp.clock('00000000-0000-7000-8000-00000011c706', '{"dailyCloseHour": 0, "timezone": "America/St_Johns", "seasonDays": 7}');
select pg_temp.compare('Terre-Neuve, 0 h');
select pg_temp.clock('00000000-0000-7000-8000-00000011c707', '{"dailyCloseHour": 4, "timezone": "Nowhere/Atlantis", "seasonDays": 7}');
select pg_temp.compare('fuseau inconnu');

select is((select count(*) from compared), 5 * (select count(*) from windows), 'chaque fenêtre est lue sous chaque horloge');
select is((select string_agg(format('%s, %s, %s..%s : %s / %s', clock, w, f, l, now_scores, old_scores), E'\n')
           from compared where now_scores is distinct from old_scores), null,
  'pour toute horloge et toute fenêtre, les scores sont ceux de la lecture par les vues (0910)');
select ok((select bool_and(scored >= 50) from (select count(*) filter (where now_scores <> '') as scored
                                                from compared where clock <> 'fuseau inconnu' group by clock) c),
  'sous chaque horloge connue, au moins 50 fenêtres sur 96 ont des scores : la comparaison porte sur des données');
select ok((select bool_and(events = 'festival_spending liturgy_spending operating_result sea_hours')
           from (select string_agg(distinct split_part(x, ':', 1), ' ' order by split_part(x, ':', 1)) as events
                 from compared, regexp_split_to_table(now_scores, ' ') x
                 where clock <> 'fuseau inconnu' and x <> '' group by clock) c),
  'les quatre épreuves sont comparées sous chaque horloge connue');
select is((select count(*) from compared where clock = 'fuseau inconnu' and now_scores <> ''), 0::bigint,
  'sans jour de jeu connu, aucun score, comme avant');
select is((select string_agg(format('%s : %s', clock, branches), E'\n' order by clock)
           from (select clock, string_agg(branch, ' ' order by branch) as branches from branches group by clock) b),
  E'Kiritimati, 0 h : escrow interest taxes\nParis, 4 h : escrow interest taxes\nTerre-Neuve, 0 h : escrow interest taxes\n'
    || 'UTC-12, 23 h : escrow interest taxes',
  'sous chaque horloge connue, taxes, intérêts et achats par le séquestre pèsent sur un résultat comparé (#1531)');
select is((select string_agg(distinct e.kind, ' ' order by e.kind)
           from game.ledger_entries e
           where e.world_id = '01900000-0000-7000-8000-0000001187f0'
             and (exists (select 1 from game.trades t join game.ledger_lines l on l.entry_id = t.ledger_entry_id
                          join game.accounts a on a.id = l.account_id
                          where t.ledger_entry_id = e.id and e.kind = 'market.trade' and a.kind = 'escrow' and l.amount < 0)
                  or exists (select 1 from game.property_listings o where o.ledger_entry_id = e.id and o.outcome = 'sold')
                  or exists (select 1 from game.loan_repayments r where r.ledger_entry_id = e.id and r.interest > 0))),
  'loan.repay market.trade property.sale',
  'le jeu d''essai a des échanges réglés par le séquestre, des ventes de biens et des remboursements avec intérêt');
select is((select count(*) from (select e.id from game.ledger_entries e left join game.ledger_lines l on l.entry_id = e.id
                                 where e.world_id in ('01900000-0000-7000-8000-0000001187f0', '01900000-0000-7000-8000-0000001187f9')
                                 group by e.id having count(l.id) < 2 or coalesce(sum(l.amount), 0) <> 0) u),
  0::bigint, 'chaque écriture du jeu d''essai, dans les deux mondes, a au moins deux lignes et s''équilibre');
select is(pg_temp.now_scores('01900000-0000-7000-8000-0000001187f0', 20541, 20540), '', 'une fenêtre inversée est vide');
select is(pg_temp.now_scores('01900000-0000-7000-8000-0000001187f0', null, 20540), '', 'une borne nulle ne lit rien');

-- `game.games_scores` recopie les natures de `public.my_cash_flows` (migration 0120) et les natures d'exploitation de
-- `public.my_income_statement` (migration 9912). Si l'une de ces vues change, reportez le changement dans la fonction
-- (dans une migration nouvelle), puis mettez à jour l'empreinte ci-dessous : sans quoi les scores divergeraient du compte.
create function pg_temp.viewdef(v regclass) returns text language sql set search_path = '' as $$
  select pg_catalog.pg_get_viewdef(v)
$$;
select is(md5(pg_temp.viewdef('public.my_cash_flows')), 'a6ecc19222866c7b6cec8a34230e6a26',
  'les flux de trésorerie n''ont pas changé depuis la recopie de leurs natures dans games_scores');
select is(md5(pg_temp.viewdef('public.my_income_statement')), '1888632c88d3e8a5afecb9d6a9947648',
  'ni le compte de résultat, dont games_scores somme l''exploitation');

-- Les index qui bornent la lecture.
select has_index('game', 'ledger_entries', 'ledger_entries_world_created_idx', array['world_id', 'created_at'],
  'les écritures se lisent par monde et par date');
select has_index('game', 'voyages', 'voyages_world_arrived_idx', array['world_id', 'arrived_at'],
  'les voyages arrivés par monde et par date d''arrivée');

select * from finish();
rollback;
