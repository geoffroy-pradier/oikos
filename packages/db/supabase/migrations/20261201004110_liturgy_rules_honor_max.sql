-- Borne haute de la Timè dans les règles publiques des liturgies (docs/specs/06-cites-politique-communaute.md, 6.4 ;
-- ticket 1105, relecture Fable D12). La Timè gagnée par une liturgie est rognée à cette borne : l'écran
-- d'accomplissement annonçait le gain non rogné, et un faste payé par une maison à sa borne ne lui rapportait aucune
-- Timè sans qu'elle le sache. Il annonce désormais la Timè réellement gagnée, que la Timè de la maison (`house_honor`) et
-- cette borne suffisent à calculer. Un cinquième nombre sort, `honorMax` (JSON `null` sans section `honor`, où aucune
-- Timè n'est gagnée) ; rien de ce qui suivrait la fortune (4.1).
-- Rejouable (`create or replace` à signature égale, droits redonnés) ; compatible avec le code précédent, dont l'écran
-- ignore une clé de plus.

create or replace function game.liturgy_rules() returns table (rules jsonb)
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'honorGain', v.payload -> 'liturgies' -> 'honorGain',
    'charisGain', v.payload -> 'liturgies' -> 'charisGain',
    'evasionHonorLoss', v.payload -> 'liturgies' -> 'evasionHonorLoss',
    'maxSplendorBps', coalesce(v.payload -> 'liturgies' -> 'maxSplendorBps', '0'::jsonb),
    'honorMax', v.payload -> 'honor' -> 'max')
  from config.versions v
  where v.id = config.active_version_at(now()) and jsonb_typeof(v.payload -> 'liturgies') = 'object';
$$;
revoke all on function game.liturgy_rules() from public, anon, authenticated, oikos_service, service_role;
grant execute on function game.liturgy_rules() to authenticated;
