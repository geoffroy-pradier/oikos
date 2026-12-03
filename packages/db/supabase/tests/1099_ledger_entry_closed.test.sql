begin;
select plan(12);

-- Une écriture validée est close (#1099) : une ligne du grand livre ne s'insère que dans une écriture créée par la même
-- transaction. Les cas par nature sont dans les fichiers de leur domaine : séquestre (017), dépense du trésor (140),
-- offrande (151), consultation (200), revenu public (580), prêts (724, 725). Ici, la mécanique : qui pose la transaction
-- d'une écriture, et ce qui reste permis.
-- Monde de test ; Alice (a) reçoit 1 000 oboles du robinet de départ.
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000001099aa', 'closed-1099-a@example.test');
insert into game.houses (id, world_id, user_id, name, blazon) values ('00000000-0000-7000-8000-0000001099a1',
  '01900000-0000-7000-8000-000000000001', '00000000-0000-4000-8000-0000001099aa', 'Alcméonides', '{}');
insert into game.accounts (world_id, kind, house_id) values ('01900000-0000-7000-8000-000000000001', 'house',
  '00000000-0000-7000-8000-0000001099a1');
create function pg_temp.acc(name text) returns uuid language sql as $$
  select id from game.accounts where (name = 'alice' and kind = 'house' and house_id = '00000000-0000-7000-8000-0000001099a1')
    or (world_id = '01900000-0000-7000-8000-000000000001' and system_key = name)
$$;
-- Écriture `kind` de `amount` oboles du robinet de départ à Alice, au nom du service si `service` ; rend son identifiant.
create function pg_temp.post(kind text, amount bigint, service boolean = true, xact text = null) returns uuid
language plpgsql as $$
declare entry uuid;
begin
  if service then perform set_config('role', 'oikos_service', true); end if;
  insert into game.ledger_entries (world_id, kind, created_xact)
  values ('01900000-0000-7000-8000-000000000001', kind, xact::xid8) returning id into entry;
  perform pg_temp.extend(entry, amount, service);
  return entry;
end $$;
-- Deux lignes ajoutées à l'écriture `entry` : `amount` oboles du robinet de départ à Alice, contrôles différés validés.
create function pg_temp.extend(entry uuid, amount bigint, service boolean = true) returns void language plpgsql as $$
begin
  if service then perform set_config('role', 'oikos_service', true); end if;
  insert into game.ledger_lines (entry_id, account_id, amount)
  values (entry, pg_temp.acc('alice'), amount), (entry, pg_temp.acc('faucet_starting_grant'), -amount);
  set constraints all immediate;
  set constraints all deferred;
  perform set_config('role', 'none', true);
end $$;
grant execute on function pg_temp.acc(text), pg_temp.extend(uuid, bigint, boolean) to oikos_service;
-- Écriture validée par une transaction antérieure : sa transaction de création est reculée, gardes levées.
create function pg_temp.close_entry(entry uuid) returns void language plpgsql as $$
begin
  set local session_replication_role = replica;
  update game.ledger_entries set created_xact = (pg_current_xact_id()::text::bigint - 1)::text::xid8 where id = entry;
  set local session_replication_role = origin;
end $$;
create table pg_temp.entries (name text primary key, id uuid);
create function pg_temp.entry(name text) returns uuid language sql as $$ select id from pg_temp.entries e where e.name = $1 $$;
insert into pg_temp.entries values ('grant', pg_temp.post('house.starting_grant', 1000));

-- La base pose la transaction de chaque écriture : le service n'en choisit pas une autre.
select is((select created_xact from game.ledger_entries where id = pg_temp.entry('grant')), pg_current_xact_id(),
  'une écriture porte la transaction qui la crée');
insert into pg_temp.entries values ('forged', pg_temp.post('house.starting_grant', 1, xact => '1'));
select is((select created_xact from game.ledger_entries where id = pg_temp.entry('forged')), pg_current_xact_id(),
  'le service n''en impose pas une autre à l''insertion');
select ok(not has_column_privilege('oikos_service', 'game.ledger_entries', 'created_xact', 'update')
  and not has_column_privilege('authenticated', 'game.ledger_entries', 'created_xact', 'select'),
  'ni ne la modifie ; un joueur ne la lit pas');

-- Dans la transaction de l'écriture, une ligne s'ajoute encore, même dans une autre sous-transaction.
select lives_ok($$select pg_temp.extend(pg_temp.entry('grant'), 5)$$, 'une ligne s''ajoute dans la même transaction');
do $$
begin
  begin
    insert into pg_temp.entries values ('nested', pg_temp.post('house.starting_grant', 7));
  exception when others then raise;
  end;
end $$;
select lives_ok($$select pg_temp.extend(pg_temp.entry('nested'), 3)$$,
  'y compris à une écriture créée dans une sous-transaction validée depuis');
select is((select count(*) from game.ledger_lines where entry_id = pg_temp.entry('nested')), 4::bigint,
  'l''écriture a ses quatre lignes');

-- Validée par une transaction antérieure, elle est close : pour le service comme pour le propriétaire, sans report.
select pg_temp.close_entry(pg_temp.entry('grant'));
select throws_ok(format('select pg_temp.extend(%L, 500)', pg_temp.entry('grant')), '23001',
  format('ledger entry %s is closed: a line joins only an entry of its own transaction', pg_temp.entry('grant')),
  'le service n''ajoute aucune ligne à une écriture validée');
select throws_ok(format('select pg_temp.extend(%L, 500, false)', pg_temp.entry('grant')), '23001', null,
  'le propriétaire non plus');
select is((select balance from game.accounts where id = pg_temp.acc('alice')), 1016::bigint, 'rien n''est passé');
select ok((select not tgdeferrable and tgconstraint = 0 and tgtype & 2 = 2 from pg_trigger
           where tgname = 'ledger_lines_open_entry' and tgrelid = 'game.ledger_lines'::regclass),
  'contrôle avant l''insertion de chaque ligne : `set constraints` ne le diffère pas');
select ok(not has_function_privilege(r, 'game.check_ledger_entry_open()', 'execute')
  and not has_function_privilege(r, 'game.stamp_ledger_entry_xact()', 'execute'), r || ' n''exécute pas les fonctions de la garde')
from unnest(array['oikos_service', 'authenticated']) r;

select * from finish();
rollback;
