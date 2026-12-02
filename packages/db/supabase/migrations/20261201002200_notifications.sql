-- Notifications push (docs/specs/10-ux-ui.md, Exigences ; 11-architecture.md ; 12-modele-donnees.md ; ticket 758) :
-- les abonnements push web d'un compte, un par appareil, et ses préférences par type de notification.
-- Données de l'appareil : seul le compte lit ses abonnements, sans le point d'envoi ni les clés, par
-- `public.my_push_subscriptions` ; ses préférences par `public.my_notification_preferences` ; tout sous règles par ligne.
-- Aucun client n'y écrit : le service les pose par les commandes `notifications.*`, et n'efface un abonnement que par
-- `game.remove_push_subscription` (le service ne supprime rien en direct dans `game`). Tout part avec le compte.
-- Rejouable (`if not exists`, `create or replace` à signature inchangée, règles recréées, vues créées une fois) ; le code
-- précédent ne lit ni n'écrit ces tables.

-- Un abonnement : le point d'envoi du service push du navigateur (une adresse https, unique : un appareil n'appartient
-- qu'au dernier compte qui l'a abonné), ses deux clés en base64url sans remplissage (`p256dh`, point P-256 non
-- compressé de 65 octets ; `auth`, 16 octets) et un nom court de l'appareil, choisi par le client.
create table if not exists game.push_subscriptions (
  id uuid primary key default game.uuid_v7(),
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  device text not null,
  created_at timestamptz not null default now(),
  constraint push_subscriptions_endpoint_unique unique (endpoint),
  constraint push_subscriptions_endpoint check (endpoint ~ '^https://[^/?#@:\s]+/\S*$' and octet_length(endpoint) <= 2048),
  constraint push_subscriptions_p256dh check (p256dh ~ '^B[A-Za-z0-9_-]{85}[AEIMQUYcgkosw048]$'),
  constraint push_subscriptions_auth check (auth ~ '^[A-Za-z0-9_-]{21}[AQgw]$'),
  constraint push_subscriptions_device check (char_length(device) between 1 and 64 and device !~ '[[:cntrl:]]')
);
create index if not exists push_subscriptions_user on game.push_subscriptions (user_id, created_at);

-- Préférences : une ligne par type que le compte a réglé ; un type sans ligne est actif. Les types sont ceux du contrat
-- (`NOTIFICATION_TYPES` de `@oikos/contracts`) ; un type ajouté change cette contrainte par une migration nouvelle.
create table if not exists game.notification_preferences (
  user_id uuid not null references auth.users (id) on delete cascade,
  type text not null,
  enabled boolean not null,
  primary key (user_id, type),
  constraint notification_preferences_type check (
    type in ('order_executed', 'ship_arrived', 'vote_opened', 'liturgy_assigned', 'loan_due', 'omen'))
);

-- Droits : le compte lit ses lignes, sans le point d'envoi ni les clés ; le service lit tout, pose un abonnement et
-- règle une préférence (colonne `enabled` seule), sans jamais changer une ligne de compte.
alter table game.push_subscriptions enable row level security;
alter table game.notification_preferences enable row level security;
revoke all on game.push_subscriptions, game.notification_preferences from public, anon, authenticated, oikos_service;
grant select (id, user_id, device, created_at) on game.push_subscriptions to authenticated;
grant select (user_id, type, enabled) on game.notification_preferences to authenticated;
grant select on game.push_subscriptions, game.notification_preferences to oikos_service;
grant insert (user_id, endpoint, p256dh, auth, device) on game.push_subscriptions to oikos_service;
grant insert (user_id, type, enabled) on game.notification_preferences to oikos_service;
grant update (enabled) on game.notification_preferences to oikos_service;
drop policy if exists push_subscriptions_read_own on game.push_subscriptions;
create policy push_subscriptions_read_own on game.push_subscriptions for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists service_all on game.push_subscriptions;
create policy service_all on game.push_subscriptions for all to oikos_service using (true) with check (true);
drop policy if exists notification_preferences_read_own on game.notification_preferences;
create policy notification_preferences_read_own on game.notification_preferences for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists service_all on game.notification_preferences;
create policy service_all on game.notification_preferences for all to oikos_service using (true) with check (true);

-- Retrait d'un abonnement, au nom du propriétaire : désabonnement, appareil repris par un autre compte, plus ancien
-- appareil au-delà de la limite, et (#759) point d'envoi expiré. Rend le compte de l'abonnement retiré, nul s'il
-- n'existait plus.
create or replace function game.remove_push_subscription(subscription_id uuid) returns uuid
language sql
security definer
set search_path = ''
as $$
  delete from game.push_subscriptions s where s.id = subscription_id returning s.user_id
$$;
revoke execute on function game.remove_push_subscription(uuid) from public, anon, authenticated;
grant execute on function game.remove_push_subscription(uuid) to oikos_service;

-- Lectures du compte, sous les règles par ligne (vues créées une fois, ADR 0006).
do $do$
begin
  if to_regclass('public.my_push_subscriptions') is null then
    create view public.my_push_subscriptions with (security_invoker = true) as
      select id, device, created_at from game.push_subscriptions;
  end if;
  if to_regclass('public.my_notification_preferences') is null then
    create view public.my_notification_preferences with (security_invoker = true) as
      select type, enabled from game.notification_preferences;
  end if;
end $do$;
-- Les droits par défaut de Supabase donnent tout à `service_role` sur une vue de `public` : l'API lit les tables.
revoke all on public.my_push_subscriptions, public.my_notification_preferences
  from public, anon, authenticated, oikos_service, service_role;
grant select on public.my_push_subscriptions, public.my_notification_preferences to authenticated;
