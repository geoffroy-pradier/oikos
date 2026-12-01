-- Dialogue avec les marchands PNJ (docs/specs/08-ia.md, 8.1 et 8.4 ; ticket 746). Le joueur écrit au marchand d'une offre
-- en escale ; le moteur fait lire ce texte par la passerelle IA, hors de toute transaction, et inscrit la réplique du
-- marchand avec la contre-offre qu'elle y lit (prix par unité en oboles, quantité), ou un code de refus. Rien ici ne
-- conclut un marché : le joueur envoie ensuite `merchant.counterOffer`, que le moteur seul décide. Le texte du joueur
-- n'est gardé que le temps d'attendre le moteur : il est effacé par la réponse, dans la même écriture.
-- Rejouable (`if not exists`, `create or replace`, règles et déclencheurs recréés, vue créée une fois, ADR 0006) ; le
-- code précédent ne lit ni n'écrit cette table ni cette vue.

create table if not exists game.merchant_dialogues (
  id uuid primary key default game.uuid_v7(),
  world_id uuid not null,
  house_id uuid not null,
  offer_id uuid not null,
  text text check (char_length(text) between 1 and 500 and text ~ '\S'),
  status text not null default 'pending' check (status in ('pending', 'answered')),
  reply text check (char_length(reply) between 1 and 500),
  price_oboles bigint check (price_oboles > 0),
  quantity bigint check (quantity > 0 and quantity <= 1000000),
  refusal text check (refusal in ('AI_UNAVAILABLE', 'INVALID_PROPOSAL', 'AMBIGUOUS', 'NO_OFFER')),
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  constraint merchant_dialogues_offer_same_world foreign key (offer_id, world_id)
    references game.merchant_offers (id, world_id),
  constraint merchant_dialogues_house_same_world foreign key (house_id, world_id)
    references game.houses (id, world_id),
  -- En attente : le texte, rien d'autre. Répondu : le texte effacé, et soit une réplique avec sa contre-offre, soit un refus.
  constraint merchant_dialogues_state check (
    (status = 'pending' and text is not null and answered_at is null
       and reply is null and price_oboles is null and quantity is null and refusal is null)
    or (status = 'answered' and text is null and answered_at is not null
       and ((refusal is null and reply is not null and price_oboles is not null and quantity is not null)
         or (refusal is not null and reply is null and price_oboles is null and quantity is null)))
  )
);
-- Un seul dialogue en attente par maison et par offre.
create unique index if not exists merchant_dialogues_one_pending_idx on game.merchant_dialogues (house_id, offer_id)
  where status = 'pending';
create index if not exists merchant_dialogues_house_idx on game.merchant_dialogues (house_id, created_at desc);

-- Un dialogue s'écrit maintenant, en attente. Ensuite, une seule fois, il est répondu : seuls l'état, la réplique, la
-- contre-offre ou le refus changent, le texte s'efface, la date de réponse est posée par la base. Rien ne le supprime.
create or replace function game.guard_merchant_dialogue() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'a merchant dialogue is never removed' using errcode = 'restrict_violation';
  end if;
  if tg_op = 'INSERT' then
    if new.created_at is distinct from now() or new.status <> 'pending' then
      raise exception 'a dialogue is written now, pending' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  if (new.id, new.world_id, new.house_id, new.offer_id, new.created_at)
     is distinct from (old.id, old.world_id, old.house_id, old.offer_id, old.created_at) then
    raise exception 'a merchant dialogue is immutable' using errcode = 'restrict_violation';
  end if;
  if old.status <> 'pending' then
    raise exception 'a dialogue is answered once' using errcode = 'restrict_violation';
  end if;
  new.answered_at := now();
  return new;
end;
$$;
revoke execute on function game.guard_merchant_dialogue() from public, anon, authenticated, oikos_service;
drop trigger if exists merchant_dialogues_guard on game.merchant_dialogues;
create trigger merchant_dialogues_guard before insert or update or delete on game.merchant_dialogues
  for each row execute function game.guard_merchant_dialogue();
drop trigger if exists merchant_dialogues_no_truncate on game.merchant_dialogues;
create trigger merchant_dialogues_no_truncate before truncate on game.merchant_dialogues
  for each statement execute function game.forbid_change();

-- Le service lit, inscrit un dialogue (sans choisir ni l'identifiant, ni l'état, ni les dates), puis le répond. Un
-- joueur lit les dialogues de ses propres maisons, sans le texte ; il n'écrit rien.
alter table game.merchant_dialogues enable row level security;
revoke all on game.merchant_dialogues from public, anon, authenticated, oikos_service;
grant select on game.merchant_dialogues to oikos_service;
grant insert (world_id, house_id, offer_id, text) on game.merchant_dialogues to oikos_service;
grant update (status, text, reply, price_oboles, quantity, refusal) on game.merchant_dialogues to oikos_service;
drop policy if exists service_all on game.merchant_dialogues;
create policy service_all on game.merchant_dialogues for all to oikos_service using (true) with check (true);
drop policy if exists merchant_dialogues_own on game.merchant_dialogues;
create policy merchant_dialogues_own on game.merchant_dialogues for select to authenticated
  using (house_id in (select game.current_house_ids()));
grant select (id, world_id, house_id, offer_id, status, reply, price_oboles, quantity, refusal, created_at, answered_at)
  on game.merchant_dialogues to authenticated;

do $do$
begin
  if to_regclass('public.my_merchant_dialogues') is null then
    create view public.my_merchant_dialogues with (security_invoker = true) as
      select id, world_id, house_id, offer_id, status, reply, price_oboles, quantity, refusal, created_at, answered_at
      from game.merchant_dialogues;
  end if;
end $do$;
revoke all on public.my_merchant_dialogues from public, anon;
grant select on public.my_merchant_dialogues to authenticated;
