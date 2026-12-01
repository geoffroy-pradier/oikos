begin;
select plan(5);

-- Prélèvement d'un prêt maritime à l'arrivée (#731) : une écriture `bank.loan_repay` par prêt et par voyage. Les écritures
-- sont posées seules, sans lignes : la transaction est annulée avant leurs contrôles différés.
create function pg_temp.entry(kind text, meta jsonb) returns text language sql as $$
  select format('insert into game.ledger_entries (world_id, kind, meta) values (%L, %L, %L)',
    '01900000-0000-7000-8000-000000000001', kind, meta)
$$;
create function pg_temp.meta(loan text, voyage text = null) returns jsonb language sql as $$
  select jsonb_strip_nulls(jsonb_build_object('loanId', '00000000-0000-7000-8000-0000000731' || loan,
    'voyageId', '00000000-0000-7000-8000-0000000731' || voyage, 'bankId', '00000000-0000-7000-8000-000000073100'))
$$;

select lives_ok(pg_temp.entry('bank.loan_repay', pg_temp.meta('f1', 'f2')), 'l''arrivée prélève le prêt de son voyage');
select throws_ok(pg_temp.entry('bank.loan_repay', pg_temp.meta('f1', 'f2')), '23505', null,
  'une seconde fois, jamais, même rejouée ou concurrente');
select lives_ok(pg_temp.entry('bank.loan_collect', pg_temp.meta('f1', 'f2')), 'la clôture prélève ensuite le reste');
select lives_ok(pg_temp.entry('bank.loan_repay', pg_temp.meta('f1')) || ';' || pg_temp.entry('bank.loan_repay', pg_temp.meta('f1')),
  'la maison rembourse le même prêt autant de fois qu''elle veut');
select lives_ok(pg_temp.entry('bank.loan_repay', pg_temp.meta('f3', 'f2')), 'un autre prêt a son propre prélèvement');

select * from finish();
rollback;
