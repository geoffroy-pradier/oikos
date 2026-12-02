-- Abonnement Mécène (#752) : la garde des droits ne place une période après celle qui court qu'en lecture validée, où
-- la fin relue après son verrou est à jour. Toute autre isolation est refusée, même pour la commande payée maintenant.
begin transaction isolation level repeatable read;
select plan(2);

insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000752d1', 'isolation@example.test');
insert into game.shop_orders (id, user_id, offer_id, price_cents, grants, duration_days, provider)
values ('00000000-0000-7000-8000-0000000752d1', '00000000-0000-4000-8000-0000000752d1', 'patron_month', 499,
        array['patron'], 30, 'fake');
update game.shop_orders set status = 'paid' where id = '00000000-0000-7000-8000-0000000752d1';

select is(current_setting('transaction_isolation'), 'repeatable read', 'transaction en lecture répétable');
select throws_ok($$insert into game.entitlements (user_id, entitlement, ends_at, order_id)
  values ('00000000-0000-4000-8000-0000000752d1', 'patron', now() + interval '30 days', '00000000-0000-7000-8000-0000000752d1')$$,
  '25000', 'an entitlement is granted under read committed isolation only, not repeatable read',
  'la garde refuse d''accorder un droit hors de la lecture validée');

select * from finish();
rollback;
