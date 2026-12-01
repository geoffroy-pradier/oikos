-- Marché d'un marchand PNJ (#744) : la garde relit le reste de l'offre sous son verrou, ce qu'un instantané de début de
-- transaction ne permettrait pas ; elle refuse donc un mouvement d'une offre hors de READ COMMITTED, avant tout autre
-- contrôle, en échec de sérialisation que l'appelant rejoue.
begin transaction isolation level repeatable read;
select plan(1);

select throws_ok($$insert into game.stock_ledger (world_id, good_id, quantity, from_system, to_inventory_id, kind,
    merchant_offer_id)
  values ('01900000-0000-7000-8000-000000000001', 'olive_oil', 1, 'merchant_import', game.uuid_v7(), 'merchant.trade',
    game.uuid_v7())$$,
  '40001', 'a merchant trade requires READ COMMITTED', 'pas de marché en REPEATABLE READ');

select * from finish();
rollback;
