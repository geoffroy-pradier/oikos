import type { SupabaseClient } from '@supabase/supabase-js';

/** Colonnes de la maison du compte que lit le client à l'ouverture. */
const HOUSE_COLUMNS = 'id, name, city_id, citizenship_status, blazon';

/**
 * La maison du compte (vue `houses`, `is_mine`) : celle pour laquelle l'API agit, la plus ancienne, puis le plus
 * petit identifiant (`accountHouseId`, #604). Un compte qui a hérité, d'avant #604, de maisons de plusieurs mondes les
 * lit toutes : sans ordre ni limite, `maybeSingle` échouait sur deux lignes, et le client ne chargeait plus (#1102).
 */
export const readMyHouse = (client: Pick<SupabaseClient, 'from'>) =>
  client
    .from('houses')
    .select(HOUSE_COLUMNS)
    .eq('is_mine', true)
    .order('created_at')
    .order('id')
    .limit(1)
    .maybeSingle();
