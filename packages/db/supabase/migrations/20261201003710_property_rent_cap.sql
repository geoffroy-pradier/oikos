-- Plafond du loyer entre maisons (docs/specs/04-systemes-gestion.md, 4.5 ; 13-moteur-anti-triche.md ; 12-modele-donnees.md ;
-- ticket 1097, relecture #1093). Sans plafond, le loyer était un canal de transfert libre et non taxé entre maisons : un
-- compte secondaire louait un bien à un milliard d'oboles par jour, et la clôture virait ce montant.
-- La configuration en vigueur porte le plafond (`properties.maxDailyRentBps`, en points de base du prix d'achat de la
-- taille du bien, arrondi à l'obole inférieure, comme `maxDailyRentOboles` dans `packages/sim`) ; la base refuse une
-- offre de location au-dessus, et un bail signé au-dessus (une offre d'avant le plafond, ou d'avant sa baisse).
-- Sans version en vigueur, ou sans plafond dans la sienne, rien n'est borné ; une taille absente de la configuration,
-- qui ne loge personne, ne se loue plus (plafond nul).
-- La fonction s'exécute au nom de qui écrit l'offre ou le bail (le service, ou le propriétaire de la base), qui lit la
-- configuration et les biens : elle ne lit rien d'autre, et personne ne l'exécute directement.
-- Rejouable (`create or replace`, `drop ... if exists`) ; compatible avec le code précédent, qui ne connaît pas de plafond
-- : une offre ou un bail au-dessus est refusé avec la contrainte nommée, que l'API précédente rend en erreur interne.
-- Un déclencheur ne relit pas les offres ni les baux existants : un bail en cours garde son loyer (4.5).

create or replace function game.check_rent_cap() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  rules jsonb;
  cap_bps integer;
  price bigint;
  rent bigint;
begin
  if tg_relid = 'game.property_listings'::regclass then
    rent := new.price_oboles;
  elsif tg_relid = 'game.leases'::regclass then
    rent := new.rent_oboles;
  else
    raise exception '% only runs on game.property_listings and game.leases', tg_name using errcode = 'insufficient_privilege';
  end if;
  select v.payload -> 'properties' into rules from config.versions v where v.id = config.active_version_at(now());
  if jsonb_typeof(rules -> 'maxDailyRentBps') is distinct from 'number' then
    return new;
  end if;
  cap_bps := (rules ->> 'maxDailyRentBps')::integer;
  select coalesce(max((s ->> 'purchasePriceOboles')::bigint), 0) into price
    from game.properties p,
         jsonb_array_elements(case when jsonb_typeof(rules -> 'sizes') = 'array' then rules -> 'sizes' else '[]' end) s
    where p.id = new.property_id and s ->> 'id' = p.size_id;
  if rent > price * cap_bps / 10000 then
    raise exception 'a daily rent is at most % oboles for this property', price * cap_bps / 10000
      using errcode = 'check_violation',
            constraint = case when tg_relid = 'game.leases'::regclass then 'leases_rent_cap' else 'property_listings_rent_cap' end;
  end if;
  return new;
end;
$$;
revoke execute on function game.check_rent_cap() from public, anon, authenticated, oikos_service;

drop trigger if exists property_listings_rent_cap on game.property_listings;
create trigger property_listings_rent_cap before insert on game.property_listings
  for each row when (new.kind = 'lease') execute function game.check_rent_cap();
drop trigger if exists leases_rent_cap on game.leases;
create trigger leases_rent_cap before insert on game.leases
  for each row execute function game.check_rent_cap();
