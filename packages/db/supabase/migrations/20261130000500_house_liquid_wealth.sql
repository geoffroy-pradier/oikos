-- Fortune liquide d'une maison, assiette des liturgies (docs/specs/06-cites-politique-communaute.md, 6.4 ;
-- 04-systemes-gestion.md, 4.1 ; ticket 1093). Sa trésorerie, son séquestre, ses dépôts en banque, intérêts compris, et
-- les fonds propres du coffre de sa banque (le coffre moins les dépôts qu'elle doit, jamais sous zéro) : verser sa
-- trésorerie au coffre avant la désignation n'y fait pas échapper. Ni stocks, ni cargaisons, ni biens, ni prêts consentis,
-- ni ses dettes. Aucun échange entre d'autres maisons ne la déplace (un dépôt reçu accroît d'autant coffre et dette), au
-- contraire de la valeur des stocks, qu'un seul échange d'une unité pouvait fixer. La fortune (`game.house_wealth`) sert à
-- l'Hybris, au Gini et aux lectures.
-- Mêmes droits que la fortune : au propriétaire, exécutable par le seul service. Rejouable (`create or replace`, droits
-- redonnés) ; le code précédent ne la lit pas.
create or replace function game.house_liquid_wealth(p_world uuid default null)
returns table (house_id uuid, world_id uuid, city_id uuid, npc boolean, liquid bigint)
language sql stable security definer
set search_path = ''
as $$
  select h.id, h.world_id, c.city_id, h.kind = 'npc',
         coalesce(t.balance, 0) + coalesce(e.balance, 0)
           + coalesce((select sum(x.balance) from game.bank_deposits x where x.house_id = h.id), 0)::bigint
           + greatest(coalesce(v.balance, 0)
               - coalesce((select sum(x.balance) from game.bank_deposits x where x.bank_id = b.id), 0)::bigint, 0)
  from game.houses h
  left join game.citizenships c on c.house_id = h.id
  left join game.banks b on b.house_id = h.id
  left join game.accounts v on v.bank_id = b.id
  left join game.accounts t on t.house_id = h.id and t.kind = 'house'
  left join game.accounts e on e.house_id = h.id and e.kind = 'escrow'
  where p_world is null or h.world_id = p_world
  order by h.world_id, h.id;
$$;
revoke all on function game.house_liquid_wealth(uuid) from public, anon, authenticated;
grant execute on function game.house_liquid_wealth(uuid) to oikos_service;
