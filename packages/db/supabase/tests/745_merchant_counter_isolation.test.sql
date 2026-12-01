-- Contre-offre à un marchand PNJ (#745) : la garde relit les tours du jour sous le verrou de l'offre, ce qu'un instantané
-- de début de transaction ne permettrait pas ; elle refuse donc une contre-offre hors de READ COMMITTED, avant tout
-- autre contrôle, en échec de sérialisation que l'appelant rejoue.
begin transaction isolation level repeatable read;
select plan(1);

select throws_ok($$insert into game.merchant_counter_offers (world_id, house_id, offer_id, game_day, round, quantity,
    price_oboles, reserve_oboles, outcome)
  values ('01900000-0000-7000-8000-000000000001', game.uuid_v7(), game.uuid_v7(), 0, 1, 1, 1, 1, 'accepted')$$,
  '40001', 'a counter-offer requires READ COMMITTED', 'pas de contre-offre en REPEATABLE READ');

select * from finish();
rollback;
