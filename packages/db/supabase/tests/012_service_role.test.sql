begin;
select plan(59);

-- Jeu d'essai, posé par le propriétaire : une maison, son compte (500 oboles), son stock (100 blés), un ordre de vente.
insert into auth.users (id, email) values ('00000000-0000-4000-8000-00000000000a', 'alice@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values
  ('00000000-0000-7000-8000-0000000000a1', '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-00000000000a', 'Alcméonides', '{}');
insert into game.accounts (id, world_id, kind, house_id) values
  ('00000000-0000-7000-8000-0000000000aa', '01900000-0000-7000-8000-000000000001', 'house', '00000000-0000-7000-8000-0000000000a1');
insert into game.inventories (id, world_id, house_id, city_id, good_id) values
  ('00000000-0000-7000-8000-0000000001a1', '01900000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-0000000000a1', '01900000-0000-7000-8000-000000000101', 'wheat');

-- Le rôle : sans connexion, sans privilège d'instance, propriétaire de rien, sans droit de création.
select is((select rolcanlogin or rolsuper or rolcreaterole or rolcreatedb or rolbypassrls or rolreplication from pg_roles where rolname = 'oikos_service'),
  false, 'oikos_service : ni connexion, ni privilège d''instance');
select is(
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where pg_get_userbyid(c.relowner) = 'oikos_service' and n.nspname in ('game', 'config', 'telemetry', 'admin', 'public', 'auth')),
  0::bigint, 'oikos_service ne possède aucune table du jeu');
select is(
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where pg_get_userbyid(p.proowner) = 'oikos_service' and n.nspname in ('game', 'config', 'telemetry', 'admin', 'public', 'auth')),
  0::bigint, 'ni aucune fonction du jeu');
select ok(not has_schema_privilege('oikos_service', 'auth', 'usage'), 'le service n''entre pas dans le schéma des comptes');
select ok(not has_schema_privilege('oikos_service', s, 'create'), format('pas de création dans le schéma %s', s))
from unnest(array['game', 'config', 'telemetry', 'admin', 'public']) s;
select is(
  (select count(*) from pg_class c, unnest(array['delete', 'truncate', 'references', 'trigger']) p
   where c.relnamespace in ('game'::regnamespace, 'config'::regnamespace, 'telemetry'::regnamespace, 'admin'::regnamespace)
     and c.relkind = 'r' and has_table_privilege('oikos_service', c.oid, p)),
  0::bigint, 'ni suppression, ni vidage, ni déclencheur sur aucune table du jeu');
-- Liste exacte des tables modifiables : toute extension doit modifier ce test.
select is(
  (select count(*) from pg_class c
   where c.relnamespace = 'game'::regnamespace and c.relkind = 'r' and has_table_privilege('oikos_service', c.oid, 'update')),
  0::bigint, 'aucune table de game modifiable en entier par le service');
-- Colonnes modifiables : celles qu'une commande ou le tick change, plus une colonne gardée par table à
-- verrouiller (solde, quantité : la garde refuse toute modification directe).
select is(
  (select string_agg(table_name || '.' || column_name, ' ' order by table_name collate "C", column_name collate "C")
   from information_schema.column_privileges
   where grantee = 'oikos_service' and table_schema in ('game', 'config', 'telemetry', 'admin') and privilege_type = 'UPDATE'),
  'account_locales.locale accounts.balance api_refusals.count bank_deposits.balance bank_loan_offers.status banks.deposit_rate_bps banks.loan_rate_bps '
    || 'birth_declarations.birth_month birth_declarations.birth_year birth_declarations.corrected_by candidacies.withdrawn_at citizenships.since citizenships.status city_ornaments.placed_at city_ornaments.removed_at '
    || 'conflicts.ended_at conflicts.ended_day conflicts.outcome conflicts.peace_decree_id decrees.applied_at decrees.electorate decrees.settled_day decrees.status decrees.tallied_at '
    || 'decrees.votes_against decrees.votes_for elections.tallied_at entitlements.revoked_at event_cursors.seq event_cursors.stuck_seq event_cursors.stuck_since favor.charis '
    || 'graces_used.consumed_at graces_used.saved_seconds graces_used.site_id graces_used.voyage_id '
    || 'hegemon_elections.ballots hegemon_elections.hegemon_city_id hegemon_elections.outcome hegemon_elections.tallied_at '
    || 'house_cosmetics.blazon house_cosmetics.frame houses.name inventories.quantity league_members.exit_decree_id league_members.exit_reason league_members.left_at '
    || 'leagues.dissolved_at leagues.hegemon_city_id leases.end_reason leases.end_requested_by leases.ended_day '
    || 'liturgies.charis_gained liturgies.god_id liturgies.ledger_entry_id liturgies.paid liturgies.settled_day liturgies.splendor '
    || 'liturgies.status loans.defaulted_day loans.status '
    || 'merchant_dialogues.price_oboles merchant_dialogues.quantity merchant_dialogues.refusal merchant_dialogues.reply merchant_dialogues.status merchant_dialogues.text '
    || 'messages.hidden_at '
    || 'nemesis_omens.inventory_id nemesis_omens.ledger_entry_id nemesis_omens.magnitude_bps nemesis_omens.oboles nemesis_omens.outcome '
    || 'nemesis_omens.quantity nemesis_omens.relief nemesis_omens.resumes_at nemesis_omens.settled_day nemesis_omens.site_id '
    || 'nemesis_omens.voyage_id notification_preferences.enabled notifications.push_id notifications.push_status npc_demand_carry.budget_carry npc_demand_carry.carry '
    || 'npc_demand_carry.updated_at npc_house_retreats.above_days npc_house_retreats.dissolved_at npc_house_retreats.game_day '
    || 'npc_house_retreats.sales npc_house_retreats.trade_seq npc_population.closed_day npc_population.coverage_bps npc_population.population '
    || 'npc_site_queues.config_version_id npc_site_queues.error_code npc_site_queues.rank npc_site_queues.refused '
    || 'npc_site_queues.rule_position npc_site_queues.tick_index npc_vital_coverage.demanded npc_vital_coverage.served observed_prices.observed_at observed_prices.price observed_prices.volume observed_prices.window_seconds '
    || 'offices.vacated_at oracles.rewrite_outcome oracles.rewritten_at oracles.source oracles.text_en oracles.text_fr '
    || 'orders.status ostracisms.ballots ostracisms.electorate ostracisms.ends_at ostracisms.ostracized_house_id '
    || 'ostracisms.outcome ostracisms.tallied_at price_candles.close price_candles.high price_candles.low price_candles.open '
    || 'price_candles.turnover price_candles.volume properties.condition properties.owner_house_id '
    || 'properties.upkeep_unpaid_since properties.worn_day property_listings.ledger_entry_id property_listings.outcome push_deliveries.attempts push_deliveries.next_attempt_at push_deliveries.status push_deliveries.updated_at rate_windows.count reports.resolved_by reports.state '
    || 'sanctions.appeal_body sanctions.appeal_decided_by sanctions.appeal_decision sanctions.lift_proposed_by sanctions.lifted_by sanctions.validated_by ships.docked_city_id ships.laid_up_at shop_orders.cancelled_at shop_orders.status '
    || 'simulations.error simulations.report simulations.state '
    || 'sites.closed_at sites.cycle_started_at sites.halted_at sites.recipe_id steward_instructions.status stewards.dismissed_at stewards.rules_revision stewards.unpaid_since voyages.arrived_at',
  'colonnes modifiables par le service, tous schémas du jeu : liste figée');
select is(
  (select count(*) from pg_class c
   where c.relnamespace in ('config'::regnamespace, 'telemetry'::regnamespace, 'admin'::regnamespace)
     and c.relkind = 'r' and has_table_privilege('oikos_service', c.oid, 'update')),
  0::bigint, 'aucune modification hors de game');
select ok(not has_table_privilege('oikos_service', 'admin.roles', 'insert'), 'le service n''inscrit aucun rôle à la main (seulement par admin.set_role, au nom d''un super-administrateur)');
-- Toute table à règles par ligne ouverte au service a sa règle : sinon il n'y verrait aucune ligne.
select is(
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname in ('game', 'config', 'telemetry', 'admin') and c.relkind = 'r' and c.relrowsecurity
     and not exists (select 1 from pg_policies p where p.schemaname = n.nspname and p.tablename = c.relname
                     and p.policyname = 'service_all' and p.roles = '{oikos_service}')),
  0::bigint, 'chaque table à règles par ligne a sa règle de service');
select is((select count(*) from pg_policies where policyname = 'service_all' and roles <> '{oikos_service}'), 0::bigint,
  'la règle de service ne vaut que pour le service');
-- Fonctions exécutées au nom du propriétaire : liste figée, toute extension doit modifier ce test.
select is(
  (select string_agg(n.nspname || '.' || p.proname, ' ' order by n.nspname, p.proname collate "C")
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where (n.nspname in ('game', 'config', 'telemetry', 'admin')
          or (n.nspname = 'public' and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')))
    and p.prosecdef),
  'admin.set_role config.cancel_clock_changing_activations game.accept_bank_loan_offer game.apply_bank_deposit_movement game.apply_city_treasury_flows game.apply_favor_movement game.apply_honor_movement game.apply_hubris_movement game.apply_ledger_line game.apply_loan_cancellation game.apply_loan_repayment game.apply_loan_seizure game.apply_order_reservation game.apply_stock_movement game.apply_trade game.auth_user_exists game.bank_borrower_ships game.bank_rules game.bank_vaults game.broadcast_message '
    || 'game.check_bank_capital_equity game.check_bank_chartered game.check_bank_entry game.check_bank_vault_line game.check_conflict_contribution_entry game.check_conflict_contribution_settled game.check_conflict_supply_movement game.check_conflict_tribute_line game.check_conflict_tribute_paid '
    || 'game.check_decree_settled_on_close game.check_entry_balanced game.check_escrow_debit game.check_escrow_matches_orders game.check_games_reward_entry game.check_grace_settled game.check_league_dissolution game.check_league_treasury_line game.check_ledger_entry_open game.check_liturgy_entry game.check_loan_disbursed game.check_loan_entry game.check_loan_entry_lines game.check_loan_repayment game.check_merchant_stock_movement game.check_merchant_trade_entry game.check_nemesis_fine game.check_nemesis_omen_effects game.check_nemesis_omen_fine game.check_nemesis_omen_on_close game.check_nemesis_stock_movement game.check_npc_purse_credit game.check_npc_purse_payer game.check_offering_settled game.check_property_listing_settled game.check_ship_not_engaged '
    || 'game.check_trade_settled game.check_trade_settlement game.check_treasury_debit '
    || 'game.check_voyage_cargo_loaded game.check_voyage_settled game.check_voyage_stock_movement '
    || 'game.city_charis game.city_embargo_in_force game.city_identity game.city_league_rates_in_force game.city_properties game.city_rates_in_force game.city_treasuries game.city_treasury_flows '
    || 'game.clock_rules game.conflict_rules game.create_bank_vault game.create_city_channel game.create_city_npc_purse game.create_city_treasury game.create_direct_channel_members game.create_kind_system_accounts game.create_league_treasury game.create_world_system_accounts game.current_house_ids game.current_world_ids '
    || 'game.decree_rules game.election_results game.forbid_pledged_property game.game_day_at game.games_rules game.games_scores game.good_tiers game.guard_conflict_contribution game.guard_conflict_galley game.guard_conflict_resolution game.guard_lease game.guard_loan_cancellation game.guard_loan_seizure game.guard_merchant_counter_offer game.guard_merchant_memory game.guard_nemesis_desertion game.guard_property game.guard_property_listing game.guard_ship game.guard_stock_change_of_hands game.guard_voyage game.guard_voyage_cargo game.hegemon_election_results game.house_dishonor game.house_liquid_wealth game.house_wealth game.league_treasuries game.league_treasury_flows game.league_vaults game.liturgy_rules game.lock_bank_vault game.lock_league_treasury game.lock_npc_purses game.market_rules game.merchant_negotiation_rules game.merchant_offer_served game.moderation_rules game.my_appeal_decisions game.my_bank game.my_bank_loans game.my_deposit_coverage game.my_games_standing game.my_hubris_tier game.my_liturgies game.my_omens game.my_sanctions game.my_workforce game.npc_purses game.order_book game.ostracism_results game.pledge_bank_loan_collateral '
    || 'game.politics_rules game.property_offers game.property_offers_upkeep game.property_pledged game.property_rules game.purge_messages game.purge_notifications game.purge_steward_instructions game.purge_steward_operations game.rank_voyage game.readable_channel_ids game.release_bank_loan_collateral game.remove_push_subscription game.ship_rules game.shop_rules game.site_rules game.temple_graces game.temple_oracle game.temple_rules game.temple_treasury_rules game.voyage_cargo_lost game.write_conflict_sides game.write_games_standing telemetry.prune_rate_windows telemetry.purge_ai_calls telemetry.purge_runs',
  'fonctions SECURITY DEFINER : liste figée');
-- Une fonction exécutée au nom du propriétaire ne cherche ses objets dans aucun schéma implicite.
select is(
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('game', 'config', 'telemetry', 'admin', 'public') and p.prosecdef
     and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
     and not coalesce(p.proconfig, '{}') @> array['search_path=""']),
  0::bigint, 'toute fonction SECURITY DEFINER fixe un search_path vide');
-- Le droit d'exécuter une fonction de déclencheur suffit à l'attacher à une table qu'on possède.
select is(
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where (n.nspname in ('game', 'config', 'telemetry', 'admin')
          or (n.nspname = 'public' and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')))
    and p.prorettype = 'trigger'::regtype
     and has_function_privilege('oikos_service', p.oid, 'execute')),
  0::bigint, 'le service n''exécute aucune fonction de déclencheur');
select is(
  (select string_agg(n.nspname || '.' || p.proname, ' ' order by n.nspname, p.proname collate "C")
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where (n.nspname in ('game', 'config', 'telemetry', 'admin')
          or (n.nspname = 'public' and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')))
    and has_function_privilege('oikos_service', p.oid, 'execute')),
  'admin.iso_instant admin.moderation_queue admin.set_role config.active_version_at config.cancel_clock_changing_activations game.auth_user_exists game.bank_vaults game.city_rates game.city_rates game.conflict_camps game.conflict_obstacle game.conflict_target_league game.game_day_at game.games_scores game.hegemon_votes game.house_banned game.house_liquid_wealth game.house_ostracized game.house_wealth game.launch_indicators game.league_vaults game.lock_bank_vault game.lock_league_treasury game.lock_npc_purses game.npc_purses game.opposing_conflict game.purge_messages game.purge_notifications game.purge_steward_instructions game.purge_steward_operations game.remove_push_subscription game.uuid_v7 '
    || 'game.write_games_standing game.written_by_owner_trigger telemetry.prune_rate_windows telemetry.purge_ai_calls telemetry.purge_runs',
  'fonctions exécutables par le service : liste figée');
select ok(not has_database_privilege('oikos_service', current_database(), 'create'), 'le service ne crée pas de schéma dans la base');
-- Échanges : le service ne choisit ni le rang d'exécution ni la date, qui décident des chandeliers de prix.
select is(
  (select string_agg(column_name, ' ' order by column_name) from information_schema.column_privileges
   where table_schema = 'game' and table_name = 'trades' and grantee = 'oikos_service' and privilege_type = 'INSERT'),
  'buy_order_id id ledger_entry_id price quantity sell_order_id world_id', 'colonnes d''un échange écrites par le service : liste figée, sans seq ni created_at');
select is((select indisunique from pg_index where indexrelid = 'game.trades_seq_unique'::regclass), true, 'le rang d''exécution d''un échange est unique');
-- Activations : le service ne choisit ni la date de création ni le rang (ticket 130).
select is(
  (select string_agg(column_name, ' ' order by column_name) from information_schema.column_privileges
   where table_schema = 'config' and table_name = 'activations' and grantee = 'oikos_service' and privilege_type = 'INSERT'),
  'activate_at created_by id version_id', 'colonnes d''une activation écrites par le service : liste figée, sans seq ni created_at');

-- Le service au travail : les journaux passent, et mettent à jour soldes, stocks, réservations.
-- Chaque instruction ci-dessous est exécutée sous le rôle de service (les assertions restent au propriétaire).
create function pg_temp.as_service(statement text) returns text language plpgsql as $$
declare
  seen text;
begin
  perform set_config('role', 'oikos_service', true);
  seen := current_user;
  execute statement;
  perform set_config('role', 'none', true);
  return seen;
end $$;
select is(pg_temp.as_service('select 1'), 'oikos_service', 'le propriétaire prend le rôle de service');
select is(current_user::text, session_user::text, 'et le rend');
select lives_ok($$select pg_temp.as_service($s$
  with entry as (insert into game.ledger_entries (world_id, kind) values ('01900000-0000-7000-8000-000000000001', 'house.starting_grant') returning id)
  insert into game.ledger_lines (entry_id, account_id, amount)
  select entry.id, a.id, case when a.kind = 'house' then 500 else -500 end
  from entry, game.accounts a
  where a.id = '00000000-0000-7000-8000-0000000000aa'
     or (a.system_key = 'faucet_starting_grant' and a.world_id = '01900000-0000-7000-8000-000000000001')$s$)$$,
  'une écriture équilibrée passe');
select is((select balance from game.accounts where id = '00000000-0000-7000-8000-0000000000aa'), 500::bigint, 'le solde suit le journal');
select lives_ok($$select pg_temp.as_service($s$insert into game.stock_ledger (world_id, good_id, quantity, from_system, to_inventory_id, kind)
  values ('01900000-0000-7000-8000-000000000001', 'wheat', 100, 'production', '00000000-0000-7000-8000-0000000001a1', 'site.collect')$s$)$$,
  'un mouvement de stock passe');
select lives_ok($$select pg_temp.as_service($s$insert into game.orders (id, world_id, city_id, house_id, good_id, side, price, quantity, remaining)
  values ('00000000-0000-7000-8000-000000000301', '01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000101',
          '00000000-0000-7000-8000-0000000000a1', 'wheat', 'sell', 6, 60, 60)$s$)$$, 'un ordre de vente passe');
select is((select quantity || '/' || reserved from game.inventories where id = '00000000-0000-7000-8000-0000000001a1'), '100/60',
  'stock et réservation suivent les journaux');

-- Écritures directes : refusées par la garde (ou par les droits).
select throws_ok($$select pg_temp.as_service($s$update game.accounts set balance = balance + 1000000$s$)$$, '23001', null, 'pas de solde modifié à la main');
select throws_ok($$select pg_temp.as_service($s$update game.inventories set quantity = 1000000$s$)$$, '23001', null, 'pas de quantité modifiée à la main');
select throws_ok($$select pg_temp.as_service($s$update game.inventories set reserved = 0$s$)$$, '42501', null, 'pas de réservation modifiée à la main (colonne fermée)');
select throws_ok($$select pg_temp.as_service($s$update game.orders set remaining = 1$s$)$$, '42501', null, 'pas d''ordre servi à la main (colonne fermée)');
select throws_ok($$select pg_temp.as_service($s$update game.orders set status = 'filled'$s$)$$, '23001', null,
  'ni déclaré servi par son état');
select throws_ok($$select pg_temp.as_service($s$update game.houses set user_id = gen_random_uuid()$s$)$$, '42501', null,
  'pas de maison changée de compte');
select throws_ok($$select pg_temp.as_service($s$delete from game.ledger_lines$s$)$$, '42501', null, 'pas de suppression d''écriture');
select throws_ok($$select pg_temp.as_service($s$truncate game.stock_ledger$s$)$$, '42501', null, 'pas de vidage de journal');
select throws_ok($$select pg_temp.as_service($s$insert into admin.roles (user_id, role) values ('00000000-0000-4000-8000-00000000000a', 'super_admin')$s$)$$, '42501', null,
  'pas de rôle d''administration auto-accordé');
select throws_ok($$select pg_temp.as_service($s$create table game.backdoor (id int)$s$)$$, '42501', null, 'pas de table dans game');
select throws_ok($$select pg_temp.as_service($s$create trigger backdoor after insert on game.ticks for each row execute function game.apply_ledger_line()$s$)$$, '42501', null,
  'pas de déclencheur sur une table du jeu');

-- Contournement par son propre déclencheur : même profondeur que les journaux, mais pas au nom du propriétaire.
select lives_ok($$select pg_temp.as_service($s$
  create function pg_temp.forge() returns trigger language plpgsql as $f$
  begin
    execute new.statement;
    return null;
  end $f$;
  create temporary table forge (statement text);
  create trigger forge after insert on forge for each row execute function pg_temp.forge()$s$)$$,
  'le service crée sa table temporaire et son déclencheur');
select lives_ok($$select pg_temp.as_service($s$insert into forge values ('select 1')$s$)$$, 'qui s''exécute');
select throws_ok($$select pg_temp.as_service($s$insert into forge values ('update game.accounts set balance = balance + 1000000')$s$)$$, '23001',
  'account balance changes only through ledger lines', 'un déclencheur du service ne forge pas de solde');
select throws_ok($$select pg_temp.as_service($s$insert into forge values ('update game.inventories set quantity = quantity + 1000000')$s$)$$, '23001',
  'inventory quantity changes only through the stock ledger', 'ni de stock');
select throws_ok($$select pg_temp.as_service($s$insert into forge values ('update game.inventories set reserved = 0')$s$)$$, '42501',
  null, 'ni ne libère une réservation');
select throws_ok($$select pg_temp.as_service($s$insert into forge values ('update game.orders set status = ''filled''')$s$)$$, '23001',
  'an order is only filled by a trade or cancelled', 'ni ne sert un ordre');

-- Contournement par les fonctions du propriétaire : le service ne peut pas les attacher à sa table.
select lives_ok($$select pg_temp.as_service($s$
  create temporary table fake_lines (account_id uuid, amount bigint);
  create temporary table fake_moves (from_inventory_id uuid, to_inventory_id uuid, good_id text, quantity bigint);
  create temporary table fake_orders (house_id uuid, city_id uuid, good_id text, side text, status text, remaining bigint);
  create temporary table fake_trades (sell_order_id uuid, buy_order_id uuid, price bigint, quantity bigint)$s$)$$,
  'le service crée des tables à la forme des journaux');
select throws_ok(format($$select pg_temp.as_service($s$create trigger t after insert on %s for each row execute function game.%s()$s$)$$, target, fn),
  '42501', null, format('le service n''attache pas %s à sa table', fn))
from (values ('fake_lines', 'apply_ledger_line'), ('fake_moves', 'apply_stock_movement'),
             ('fake_orders', 'apply_order_reservation'), ('fake_trades', 'apply_trade')) as forged (target, fn);
-- Défense en profondeur : même attachées par le propriétaire à une autre table, elles refusent de s'exécuter.
create temporary table owner_lines (account_id uuid, amount bigint);
create trigger t after insert on owner_lines for each row execute function game.apply_ledger_line();
select throws_ok($$insert into owner_lines values ('00000000-0000-7000-8000-0000000000aa', 1000000)$$, '42501',
  't only runs on game.ledger_lines', 'apply_ledger_line ne s''exécute que sur son journal');
create temporary table owner_moves (from_inventory_id uuid, to_inventory_id uuid, good_id text, quantity bigint);
create trigger t after insert on owner_moves for each row execute function game.apply_stock_movement();
select throws_ok($$insert into owner_moves values (null, '00000000-0000-7000-8000-0000000001a1', 'wheat', 1000000)$$, '42501',
  't only runs on game.stock_ledger', 'apply_stock_movement ne s''exécute que sur son journal');
create temporary table owner_orders (house_id uuid, city_id uuid, good_id text, side text, status text, remaining bigint);
create trigger t after insert on owner_orders for each row execute function game.apply_order_reservation();
select throws_ok($$insert into owner_orders values ('00000000-0000-7000-8000-0000000000a1', '01900000-0000-7000-8000-000000000101', 'wheat', 'sell', 'open', -60)$$,
  '42501', 't only runs on game.orders', 'apply_order_reservation ne s''exécute que sur les ordres');
create temporary table owner_trades (sell_order_id uuid, buy_order_id uuid, price bigint, quantity bigint);
create trigger t after insert on owner_trades for each row execute function game.apply_trade();
select throws_ok($$insert into owner_trades values ('00000000-0000-7000-8000-000000000301', null, 6, 60)$$, '42501',
  't only runs on game.trades', 'apply_trade ne s''exécute que sur les échanges');
select is((select balance from game.accounts where id = '00000000-0000-7000-8000-0000000000aa'), 500::bigint, 'le solde n''a pas bougé');
select is((select quantity || '/' || reserved from game.inventories where id = '00000000-0000-7000-8000-0000000001a1'), '100/60',
  'ni le stock, ni la réservation');

select * from finish();
rollback;
