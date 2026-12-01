-- Mémoire des marchands PNJ (docs/specs/08-ia.md, 8.2 ; ticket 745) : des faits, un de chaque sorte au plus par maison
-- et par offre, un marché conclu par contre-offre ou une négociation abandonnée, sous le marchand de l'offre. Elle ne
-- change plus ensuite.
-- Rejouable (`if not exists`, `create or replace` aux signatures inchangées, déclencheurs et règles recréés) ; le code
-- précédent ne lit ni n'écrit cette table.

create table if not exists game.merchant_memories (
  id uuid primary key default game.uuid_v7(),
  world_id uuid not null,
  house_id uuid not null,
  model text not null,
  offer_id uuid not null,
  fact text not null check (fact in ('deal', 'abandoned')),
  game_day integer not null,
  created_at timestamptz not null default now(),
  constraint merchant_memories_once unique (house_id, offer_id, fact),
  constraint merchant_memories_offer_same_world foreign key (offer_id, world_id)
    references game.merchant_offers (id, world_id),
  constraint merchant_memories_house_same_world foreign key (house_id, world_id)
    references game.houses (id, world_id)
);
create index if not exists merchant_memories_house_model_idx on game.merchant_memories (house_id, model);

-- Un fait de mémoire naît maintenant, au jour de jeu courant, sous le marchand de son offre : un marché conclu suit une
-- contre-offre acceptée de cette maison sur cette offre ; une négociation abandonnée, une escale finie où la maison a
-- fait sur cette offre une contre-offre refusée après la dernière qu'il a acceptée (ou sans qu'aucune le soit) : un
-- marché symbolique au premier tour n'efface pas les refus qui le suivent. Un fait de chaque sorte par maison et par
-- offre : un marché conclu et un abandon peuvent coexister.
create or replace function game.guard_merchant_memory() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  visit game.merchant_visits;
begin
  if tg_relid <> 'game.merchant_memories'::regclass then
    raise exception '% only runs on game.merchant_memories', tg_name using errcode = 'insufficient_privilege';
  end if;
  select v.* into visit from game.merchant_offers o join game.merchant_visits v on v.id = o.visit_id
  where o.id = new.offer_id;
  if new.created_at is distinct from now() or new.game_day is distinct from game.game_day_at(now())
     or new.model is distinct from visit.model then
    raise exception 'a merchant remembers now, under his own name' using errcode = 'restrict_violation';
  end if;
  if (new.fact = 'deal' and not exists (
        select 1 from game.merchant_counter_offers c
        where c.house_id = new.house_id and c.offer_id = new.offer_id and c.outcome = 'accepted'))
     or (new.fact = 'abandoned' and (visit.ends_at > now()
        or not exists (select 1 from game.merchant_counter_offers c
                       where c.house_id = new.house_id and c.offer_id = new.offer_id and c.outcome = 'refused'
                         and not exists (select 1 from game.merchant_counter_offers a
                                         where a.house_id = new.house_id and a.offer_id = new.offer_id
                                           and a.outcome = 'accepted'
                                           and (a.game_day, a.round) > (c.game_day, c.round))))) then
    raise exception 'a merchant remembers what happened' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
revoke execute on function game.guard_merchant_memory() from public, anon, authenticated, oikos_service;
drop trigger if exists merchant_memories_guard on game.merchant_memories;
create trigger merchant_memories_guard before insert on game.merchant_memories
  for each row execute function game.guard_merchant_memory();

drop trigger if exists merchant_memories_immutable on game.merchant_memories;
create trigger merchant_memories_immutable before update or delete on game.merchant_memories
  for each row execute function game.forbid_change();
drop trigger if exists merchant_memories_no_truncate on game.merchant_memories;
create trigger merchant_memories_no_truncate before truncate on game.merchant_memories
  for each statement execute function game.forbid_change();

alter table game.merchant_memories enable row level security;
revoke all on game.merchant_memories from public, anon, authenticated, oikos_service;
grant select on game.merchant_memories to oikos_service;
grant insert (world_id, house_id, model, offer_id, fact, game_day) on game.merchant_memories to oikos_service;
drop policy if exists service_all on game.merchant_memories;
create policy service_all on game.merchant_memories for all to oikos_service using (true) with check (true);
