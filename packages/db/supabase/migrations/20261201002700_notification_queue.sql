-- File et liste des notifications push (docs/specs/10-ux-ui.md, Exigences ; 11-architecture.md ; ticket 759).
-- Une notification naît d'un événement de domaine, pour un compte : le moteur la pose, une fois par événement et par
-- compte (`notifications_once`), même rejoué. Elle reste dans la liste du compte, lue ou non, jusqu'à la purge ; le
-- moteur la pousse ensuite à ses appareils, seule (`notification_pushes.notifications = 1`) ou regroupée avec d'autres.
-- Un envoi par appareil (`push_deliveries`) porte ses essais. Le curseur du moteur sur les événements est gardé dans
-- `event_cursors`. Ni le point d'envoi ni les clés ne sont copiés ici : l'envoi les relit dans l'abonnement.
-- Aucun client n'y écrit ; le compte lit sa liste par `public.my_notifications`, sous règle par ligne. Le service ne
-- supprime rien en direct : la purge passe par `game.purge_notifications`. Tout part avec le compte.
-- Rejouable (`if not exists`, `create or replace` à signature inchangée, règles recréées, vue créée une fois, curseur
-- posé une fois) ; le code précédent ne lit ni n'écrit ces tables.

-- Un envoi à un compte : une notification, ou plusieurs regroupées au-delà de `notifications.maxPerHour`.
create table if not exists game.notification_pushes (
  id uuid primary key default game.uuid_v7(),
  user_id uuid not null references auth.users (id) on delete cascade,
  notifications integer not null constraint notification_pushes_notifications check (notifications between 1 and 1000000),
  created_at timestamptz not null default now()
);
create index if not exists notification_pushes_user on game.notification_pushes (user_id, created_at);

-- Une notification : son type, l'événement qui l'a fait naître, les variables de ses textes (identifiants et nombres,
-- jamais un nom de joueur ni une donnée de compte), lue ou non, et où en est sa poussée : à faire (`pending`), faite
-- par un envoi (`pushed`), ou écartée (`skipped` : type coupé, aucun appareil, compte suspendu ou exclu).
create table if not exists game.notifications (
  id uuid primary key default game.uuid_v7(),
  user_id uuid not null references auth.users (id) on delete cascade,
  type text not null,
  event_id uuid not null,
  params jsonb not null,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  push_status text not null default 'pending',
  push_id uuid references game.notification_pushes (id),
  constraint notifications_once unique (event_id, user_id),
  constraint notifications_type check (
    type in ('order_executed', 'ship_arrived', 'vote_opened', 'liturgy_assigned', 'loan_due', 'omen')),
  constraint notifications_params check (jsonb_typeof(params) = 'object' and octet_length(params::text) <= 2048),
  constraint notifications_push_status check (push_status in ('pending', 'pushed', 'skipped')),
  constraint notifications_push_rule check ((push_status = 'pushed') = (push_id is not null))
);
create index if not exists notifications_user on game.notifications (user_id, created_at desc);
create index if not exists notifications_pending on game.notifications (user_id, created_at) where push_status = 'pending';
create index if not exists notifications_created on game.notifications (created_at);
create index if not exists notifications_push on game.notifications (push_id) where push_id is not null;

-- Un envoi vers un appareil : à faire, fait, abandonné après ses essais (`failed`), ou refusé sans requête parce que
-- son point d'envoi n'est pas d'un service push admis (`refused`). Retiré avec l'abonnement (expiré, désabonné).
create table if not exists game.push_deliveries (
  id uuid primary key default game.uuid_v7(),
  push_id uuid not null references game.notification_pushes (id) on delete cascade,
  subscription_id uuid not null references game.push_subscriptions (id) on delete cascade,
  status text not null default 'pending',
  attempts smallint not null default 0,
  next_attempt_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint push_deliveries_once unique (push_id, subscription_id),
  constraint push_deliveries_status check (status in ('pending', 'sent', 'failed', 'refused')),
  constraint push_deliveries_attempts check (attempts between 0 and 100)
);
create index if not exists push_deliveries_due on game.push_deliveries (next_attempt_at) where status = 'pending';
create index if not exists push_deliveries_subscription on game.push_deliveries (subscription_id);

-- Curseur d'une tâche du moteur sur `domain_events.seq` : tout événement de rang inférieur ou égal est traité. Un rang
-- manquant juste après (transaction pas encore validée, ou annulée) retient le curseur depuis `stuck_since` ;
-- `stuck_seq` est le plus haut rang lu à ce passage : l'attente écoulée, tout rang manquant en deçà est passé.
create table if not exists game.event_cursors (
  consumer text primary key constraint event_cursors_consumer check (consumer ~ '^[a-z][a-z_]{0,31}$'),
  seq bigint not null constraint event_cursors_seq check (seq >= 0),
  stuck_since timestamptz,
  stuck_seq bigint,
  constraint event_cursors_stuck check ((stuck_since is null) = (stuck_seq is null) and (stuck_seq is null or stuck_seq > seq))
);
-- Les notifications partent des événements émis après le déploiement, pas de tout l'historique.
insert into game.event_cursors (consumer, seq)
select 'notifications', coalesce(max(seq), 0) from game.domain_events
on conflict (consumer) do nothing;

-- Droits : le compte lit ses notifications ; le service lit tout, pose une notification, un envoi et ses envois par
-- appareil, puis n'en change que l'état ; il avance le curseur, sans en créer.
alter table game.notification_pushes enable row level security;
alter table game.notifications enable row level security;
alter table game.push_deliveries enable row level security;
alter table game.event_cursors enable row level security;
revoke all on game.notification_pushes, game.notifications, game.push_deliveries, game.event_cursors
  from public, anon, authenticated, oikos_service;
grant select (id, user_id, type, params, created_at, read_at) on game.notifications to authenticated;
grant select on game.notification_pushes, game.notifications, game.push_deliveries, game.event_cursors to oikos_service;
grant insert (user_id, notifications) on game.notification_pushes to oikos_service;
grant insert (user_id, type, event_id, params) on game.notifications to oikos_service;
grant update (push_status, push_id) on game.notifications to oikos_service;
grant insert (push_id, subscription_id) on game.push_deliveries to oikos_service;
grant update (status, attempts, next_attempt_at, updated_at) on game.push_deliveries to oikos_service;
grant update (seq, stuck_since, stuck_seq) on game.event_cursors to oikos_service;
drop policy if exists notifications_read_own on game.notifications;
create policy notifications_read_own on game.notifications for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists service_all on game.notifications;
create policy service_all on game.notifications for all to oikos_service using (true) with check (true);
drop policy if exists service_all on game.notification_pushes;
create policy service_all on game.notification_pushes for all to oikos_service using (true) with check (true);
drop policy if exists service_all on game.push_deliveries;
create policy service_all on game.push_deliveries for all to oikos_service using (true) with check (true);
drop policy if exists service_all on game.event_cursors;
create policy service_all on game.event_cursors for all to oikos_service using (true) with check (true);

-- Purge des notifications plus anciennes que la conservation (`notifications.retentionDays`), puis des envois qu'elles
-- ne retiennent plus et de leurs envois par appareil. Jamais celles du dernier jour. Rend le nombre de notifications.
create or replace function game.purge_notifications(before timestamptz) returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  purged bigint;
begin
  if before is null or before > pg_catalog.clock_timestamp() - interval '1 day' then
    raise exception 'notifications younger than one day cannot be purged'
      using errcode = 'check_violation', constraint = 'notifications_purge_keeps_one_day';
  end if;
  delete from game.notifications n where n.created_at < before;
  get diagnostics purged = row_count;
  delete from game.notification_pushes p
  where p.created_at < before and not exists (select 1 from game.notifications n where n.push_id = p.id);
  return purged;
end;
$$;
revoke execute on function game.purge_notifications(timestamptz) from public, anon, authenticated;
grant execute on function game.purge_notifications(timestamptz) to oikos_service;

-- Lecture du compte, sous la règle par ligne (vue créée une fois, ADR 0006).
do $do$
begin
  if to_regclass('public.my_notifications') is null then
    create view public.my_notifications with (security_invoker = true) as
      select id, type, params, created_at, read_at from game.notifications;
  end if;
end $do$;
-- Les droits par défaut de Supabase donnent tout à `service_role` sur une vue de `public` : l'API lit les tables.
revoke all on public.my_notifications from public, anon, authenticated, oikos_service, service_role;
grant select on public.my_notifications to authenticated;
