-- Rang des voyages dans leur monde (docs/specs/04-systemes-gestion.md, 4.6 ; ticket 1268).
-- Le tirage d'une perte en mer prenait la graine du monde et l'identifiant du voyage, un UUID que la graine ne fixe pas :
-- deux parties de même graine divergeaient dès une cargaison perdue (ADR 0012). Il prend désormais le rang du voyage
-- dans son monde : 1 pour le premier départ, puis un de plus à chaque voyage, escortes comprises, dans l'ordre des
-- départs. La base le pose à l'insertion, sous le verrou d'agora du monde que le départ tient déjà, et il ne change plus.
-- Rejouable (`if not exists`, `create or replace`, déclencheur recréé, rangs posés là où ils manquent). Compatible avec
-- le code précédent : il n'écrit pas la colonne, que la base remplit, et son moteur ne la lit pas.

-- Le rangement des voyages antérieurs verrouille la table : la migration échoue plutôt que d'attendre un tick en cours.
set local lock_timeout = '10s';

alter table game.voyages add column if not exists world_rank integer;

-- Rang d'un nouveau voyage, imposé par la base : un de plus que le plus grand de son monde. Le verrou d'agora du monde
-- (`market:<monde>`, celui du départ et de l'arrivée) rend deux départs concurrents successifs ; le départ le tient déjà,
-- si bien que l'ordre des verrous ne change pas. Les lignes déjà insérées par la même commande sont vues : un départ
-- en convoi range son voyage de tête, puis ses escortes. Un rang posé ne se change plus.
create or replace function game.rank_voyage() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtextextended('market:' || new.world_id::text, 0));
    new.world_rank := coalesce(
      (select max(v.world_rank) from game.voyages v where v.world_id = new.world_id), 0) + 1;
    return new;
  end if;
  if old.world_rank is not null and new.world_rank is distinct from old.world_rank then
    raise exception 'a voyage rank is immutable' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
revoke execute on function game.rank_voyage() from public, anon, authenticated, oikos_service;

drop trigger if exists voyages_world_rank on game.voyages;
create trigger voyages_world_rank before insert or update on game.voyages
  for each row execute function game.rank_voyage();

-- Voyages antérieurs : rangés par monde, dans l'ordre de leur départ puis de leur identifiant. Les gardes des voyages,
-- qui ne regardent pas le rang, sont coupées le temps de le poser, puis rétablies dans la même transaction.
alter table game.voyages disable trigger voyages_guard, disable trigger voyages_settled;
update game.voyages v set world_rank = r.world_rank
from (
  select u.id, coalesce((select max(w.world_rank) from game.voyages w where w.world_id = u.world_id), 0)
         + row_number() over (partition by u.world_id order by u.departed_at, u.id) as world_rank
  from game.voyages u where u.world_rank is null
) r
where v.id = r.id;
alter table game.voyages enable trigger voyages_guard, enable trigger voyages_settled;

alter table game.voyages alter column world_rank set not null;
create unique index if not exists voyages_world_rank_idx on game.voyages (world_id, world_rank);
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'voyages_world_rank_positive') then
    alter table game.voyages add constraint voyages_world_rank_positive check (world_rank > 0);
  end if;
end $$;

-- Droits : le service lit le rang (lecture de toute la table, migration 80) sans l'écrire ; un joueur ne le lit pas, car
-- il compterait les départs de tout le monde.
revoke insert (world_rank), update (world_rank) on game.voyages from oikos_service;
revoke select (world_rank) on game.voyages from authenticated;
