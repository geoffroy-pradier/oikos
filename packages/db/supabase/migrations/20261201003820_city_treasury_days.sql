-- Flux du trésor des cités tenus à l'écriture (docs/specs/05-economie.md, 5.6 ; ticket 1101, point 7).
-- `game.city_treasury_flows()` (migrations 171 et 8220) agrégeait à chaque lecture toutes les lignes de tous les trésors
-- du monde du joueur, puis la vue en gardait une cité : la fonction, exécutée au nom du propriétaire, n'est pas dépliée
-- et le filtre de la cité n'y descend pas. Sur un monde de démonstration d'une année de jeu (12 cités, 28 jours,
-- 3 300 écritures au trésor par cité et par jour, 1,1 million de lignes), une lecture de l'écran Trésor prenait 1,3 s.
--
-- Les flux sont désormais tenus par le grand livre dans `game.city_treasury_days` : par cité, jour de jeu et nature, le
-- net des lignes du trésor de la cité, avec l'horloge en vigueur à l'écriture. L'horloge ne change pas d'une version à
-- l'autre (03, `config.cancel_clock_changing_activations`) : c'est celle de la lecture. Sans horloge en vigueur à
-- l'écriture, la ligne compte sans jour, comme le calcul d'avant le faisait sans horloge à la lecture. La fonction lit
-- ce cumul, une ligne par jour et par nature au lieu d'une par écriture.
--
-- Le déclencheur part une fois par instruction, sur les lignes qu'elle a écrites (table de transition) : une écriture
-- groupée, comme la demande des PNJ d'un tick, ne relit l'horloge et ne touche chaque cumul qu'une fois. Il passe après
-- les déclencheurs par ligne, dont `ledger_lines_apply`, qui a verrouillé le compte de chaque trésor écrit : un cumul
-- n'est modifié que sous le verrou de son trésor, si bien qu'il n'ajoute ni attente ni interblocage.
-- Les lignes du grand livre ne changent jamais (migration 4) : un cumul ne se défait pas.
--
-- Rejouable : table, index et fonctions créés ou remplacés, déclencheur recréé ; le cumul est vidé puis recalculé depuis
-- le grand livre, avec l'horloge en vigueur au rejeu, dans la transaction qui crée le déclencheur, dont le verrou
-- suspend les écritures du grand livre jusqu'à la validation. Compatible avec le code précédent : la fonction garde son type (ADR 0006), et le moteur
-- et l'API d'avant écrivent des lignes que le déclencheur cumule. Les joueurs ne lisent la table que par la fonction ;
-- le service la lit sans l'écrire.

create table if not exists game.city_treasury_days (
  city_id uuid not null,
  world_id uuid not null,
  game_day integer,
  nature text not null check (nature in ('market_tax', 'port_dues', 'public_works', 'festival', 'other')),
  amount bigint not null,
  constraint city_treasury_days_city_same_world foreign key (city_id, world_id) references game.cities (id, world_id),
  constraint city_treasury_days_key unique nulls not distinct (city_id, game_day, nature)
);
create index if not exists city_treasury_days_world_idx on game.city_treasury_days (world_id);
alter table game.city_treasury_days enable row level security;
revoke all on game.city_treasury_days from public, anon, authenticated, oikos_service;
-- Le service la lit comme les comptes (règle de service de chaque table à règles par ligne), sans l'écrire.
grant select on game.city_treasury_days to oikos_service;
drop policy if exists service_all on game.city_treasury_days;
create policy service_all on game.city_treasury_days for all to oikos_service using (true) with check (true);

-- Nature d'une écriture pour les comptes publics ; `other` pour toute nature qu'une mécanique ajouterait.
create or replace function game.city_treasury_nature(p_kind text) returns text
language sql immutable
set search_path = ''
as $$
  select case
    when p_kind in ('market.trade', 'npc.purchase', 'property.sale') then 'market_tax'
    when p_kind = 'voyage.departure' then 'port_dues'
    when p_kind = 'city.public_works' then 'public_works'
    when p_kind = 'city.festival' then 'festival'
    else 'other'
  end;
$$;
revoke execute on function game.city_treasury_nature(text) from public, anon, authenticated, oikos_service;

-- Les lignes d'une instruction au trésor d'une cité (ni bourse des PNJ, ni coffre de banque, ni trésor de ligue)
-- s'ajoutent au cumul de leur jour de jeu et de leur nature.
create or replace function game.apply_city_treasury_flows() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_relid <> 'game.ledger_lines'::regclass then
    raise exception '% only runs on game.ledger_lines', tg_name using errcode = 'insufficient_privilege';
  end if;
  -- La plupart des instructions n'écrivent aucune ligne de trésor : sortie avant de lire l'horloge.
  if not exists (select 1 from new_lines l join game.accounts a on a.id = l.account_id
                 where a.kind = 'treasury' and not a.npc_purse and a.bank_id is null and a.league_id is null
                   and a.city_id is not null) then
    return null;
  end if;
  insert into game.city_treasury_days (city_id, world_id, game_day, nature, amount)
  select a.city_id, a.world_id,
         ((e.created_at at time zone c.timezone) - make_interval(hours => c.daily_close_hour))::date - date '1970-01-01',
         game.city_treasury_nature(e.kind), sum(l.amount)::bigint
  from new_lines l
  join game.accounts a on a.id = l.account_id
  join game.ledger_entries e on e.id = l.entry_id
  left join game.clock_rules() c on true
  where a.kind = 'treasury' and not a.npc_purse and a.bank_id is null and a.league_id is null and a.city_id is not null
  group by 1, 2, 3, 4
  on conflict on constraint city_treasury_days_key
  do update set amount = game.city_treasury_days.amount + excluded.amount;
  return null;
end;
$$;
revoke execute on function game.apply_city_treasury_flows() from public, anon, authenticated, oikos_service;
drop trigger if exists ledger_lines_city_treasury_flows on game.ledger_lines;
create trigger ledger_lines_city_treasury_flows after insert on game.ledger_lines
  referencing new table as new_lines
  for each statement execute function game.apply_city_treasury_flows();

-- Cumul des lignes déjà écrites, recalculé en entier : vidé d'abord, pour qu'aucune ligne d'un calcul précédent (jour
-- compté sans horloge, par exemple) ne reste à côté du nouveau.
delete from game.city_treasury_days;
insert into game.city_treasury_days (city_id, world_id, game_day, nature, amount)
select a.city_id, a.world_id,
       ((e.created_at at time zone c.timezone) - make_interval(hours => c.daily_close_hour))::date - date '1970-01-01',
       game.city_treasury_nature(e.kind), sum(l.amount)::bigint
from game.accounts a
join game.ledger_lines l on l.account_id = a.id
join game.ledger_entries e on e.id = l.entry_id
left join game.clock_rules() c on true
where a.kind = 'treasury' and not a.npc_purse and a.bank_id is null and a.league_id is null and a.city_id is not null
group by 1, 2, 3, 4;

-- Lecture des joueurs connectés : le cumul des cités de leurs mondes, un net nul sans ligne (type inchangé).
create or replace function game.city_treasury_flows()
returns table (city_id uuid, game_day integer, nature text, amount bigint)
language sql stable security definer
set search_path = ''
as $$
  select d.city_id, d.game_day, d.nature, d.amount
  from game.city_treasury_days d
  where d.amount <> 0 and d.world_id in (select game.current_world_ids());
$$;
revoke all on function game.city_treasury_flows() from public, anon, oikos_service;
grant execute on function game.city_treasury_flows() to authenticated;
