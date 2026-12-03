begin;
select plan(15);

-- Nom d'un appareil abonné (#1295) : la contrainte nomme ses points de code, ceux que refuse le contrat (`\p{Cc}`,
-- `\p{Zl}`, `\p{Zp}`), quelle que soit la locale du serveur. Alice (a) et Bob (b), chacun un appareil.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-00000001295' || n)::uuid, 'push-1295-' || n || '@example.test' from unnest(array['a', 'b']) n;
create function pg_temp.as_service(statement text) returns setof text language plpgsql as $$
begin
  perform set_config('role', 'oikos_service', true);
  return query execute statement;
  perform set_config('role', 'none', true);
end $$;
create function pg_temp.as_user(id text, statement text) returns setof text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  return query execute statement;
  perform set_config('role', 'none', true);
end $$;
-- Abonne un appareil de Alice ou de Bob, au nom du service, sous ce nom.
create function pg_temp.subscribe(who text, endpoint text, device text) returns text language sql as $$
  select string_agg(x, ' ') from pg_temp.as_service(format(
    'insert into game.push_subscriptions (user_id, endpoint, p256dh, auth, device) values (%L, %L, %L, %L, %L) returning device',
    '00000000-0000-4000-8000-00000001295' || who, 'https://fcm.googleapis.com/fcm/send/1295-' || endpoint,
    'B' || repeat('A', 86), repeat('A', 22), device)) x
$$;

select is((select pg_get_constraintdef(oid) !~ 'cntrl' from pg_constraint where conname = 'push_subscriptions_device'
            and conrelid = 'game.push_subscriptions'::regclass), true, 'la contrainte ne dépend plus d''une classe de la locale');

select throws_ok(format('select pg_temp.subscribe(%L, %L, %L)', 'a', why, 'Fire' || chr(c) || 'fox'), '23514', null, why)
from (values
  (x'2028'::int, 'refuse le séparateur de ligne U+2028'),
  (x'2029'::int, 'refuse le séparateur de paragraphe U+2029'),
  (x'0001'::int, 'refuse U+0001, premier contrôle C0'),
  (x'0009'::int, 'refuse la tabulation'),
  (x'001f'::int, 'refuse U+001F, dernier contrôle C0'),
  (x'007f'::int, 'refuse U+007F'),
  (x'0085'::int, 'refuse U+0085, contrôle C1'),
  (x'009f'::int, 'refuse U+009F, dernier contrôle C1')
) v (c, why);

select is(pg_temp.subscribe('a', 'a1', 'Fire' || chr(x'00a0'::int) || 'fox'), 'Fire' || chr(x'00a0'::int) || 'fox',
  'admet U+00A0, juste après les contrôles C1');
select is(pg_temp.subscribe('a', 'a2', 'Safari ' || chr(x'2027'::int) || chr(x'202a'::int) || ' iOS'),
  'Safari ' || chr(x'2027'::int) || chr(x'202a'::int) || ' iOS', 'admet U+2027 et U+202A, qui encadrent les séparateurs');
select is(pg_temp.subscribe('b', 'b1', '  Chrome · Android ' || repeat('é', 45)), '  Chrome · Android ' || repeat('é', 45),
  'admet espaces et lettres, jusqu''à 64 caractères');
select throws_ok($$select pg_temp.subscribe('b', 'b2', repeat('é', 65))$$, '23514', null, 'pas au-delà de 64 caractères');

-- Règles par ligne inchangées : chacun ne lit que ses appareils, et n'en écrit aucun.
select is((select string_agg(x, ' ' order by x) from pg_temp.as_user('00000000-0000-4000-8000-00000001295b',
  'select device from public.my_push_subscriptions') x), '  Chrome · Android ' || repeat('é', 45), 'Bob ne lit que son appareil');
select throws_ok($$select * from pg_temp.as_user('00000000-0000-4000-8000-00000001295b', format(
  'insert into game.push_subscriptions (user_id, endpoint, p256dh, auth, device) values (%L, %L, %L, %L, %L) returning device',
  '00000000-0000-4000-8000-00000001295a', 'https://fcm.googleapis.com/fcm/send/1295-x', 'B' || repeat('A', 86), repeat('A', 22),
  'Volé'))$$, '42501', null, 'Bob n''abonne pas un appareil à Alice');

select * from finish();
rollback;
