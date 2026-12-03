import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { SHOP_RULES_COLUMNS } from '@oikos/contracts';
import { parseClockRules } from './clock-rules';
import { NEGOTIATION_RULES_COLUMNS, parseNegotiationRules } from './merchants';
import { isOnline, keptRead, recallRows, rememberRows } from './offline';
import { parseShipRules } from './ship-rules';
import { parseShopRules } from './shop';
import { parseSiteRules } from './site-rules';
import { supabase } from './supabase';
import { parseTempleRules } from './temple';

/**
 * Lit les lignes d'une vue de lecture (les règles par ligne ne rendent que celles du joueur).
 * `rows` vaut `null` tant que rien n'a été lu ; `failed` signale un échec, jamais pris pour « rien ».
 * Quand la vue ou le filtre change, les lignes de l'ancien filtre disparaissent aussitôt, et seule la
 * réponse de la lecture la plus récente est retenue : une réponse tardive ne s'affiche jamais sous un
 * autre filtre. `reload` rend les lignes qu'elle vient de lire, `null` en cas d'échec ou si une lecture
 * plus récente l'a remplacée. Un `reload` gardé d'un rendu sous un autre filtre (une minuterie, ou la
 * relecture qui suit une commande pendant laquelle le filtre a changé) relit le filtre courant et rend ses
 * lignes : il ne lit jamais l'ancien filtre, dont la réponse ne serait pas retenue, et ne laisse pas le
 * filtre courant sans relecture.
 */
export function useRows<T>(
  view: string,
  columns: string,
  order: string,
  /**
   * Égalité par colonne ; une liste : une valeur parmi celles-ci ; `{ gt }` : strictement après ; `{ neq }` :
   * toute autre valeur que celle-ci.
   */
  /** `null` : rien n'est lu tant que le filtre n'est pas connu (`rows` reste `null`, sans échec). */
  filters: Record<
    string,
    string | readonly string[] | { gt: string } | { neq: string }
  > | null = {},
  /** Les `limit` dernières lignes selon `order`, rendues de la plus récente à la plus ancienne. */
  latestOnly?: { limit: number },
) {
  const filterKey = JSON.stringify(filters);
  const limit = latestOnly?.limit;
  // Lignes et échec sont rangés sous la lecture qui les a produits : dès le rendu où le filtre change, ceux
  // de l'ancien filtre ne sont plus rendus, et un écran ne lance pas une lecture d'après eux (#441).
  const key = JSON.stringify([view, columns, order, filterKey, limit]);
  const [read, setRead] = useState<{ key: string; rows: T[] | null; failed: boolean } | null>(null);
  const rows = read?.key === key ? read.rows : null;
  const failed = read?.key === key && read.failed;
  const latest = useRef(0);
  // Clé et `reload` du dernier rendu affiché, posés avant les effets qui lancent la lecture de ce rendu.
  const current = useRef(key);
  const currentReload = useRef<(() => Promise<T[] | null>) | null>(null);
  const reload = useCallback(async (): Promise<T[] | null> => {
    if (key !== current.current) return currentReload.current?.() ?? null;
    const request = ++latest.current;
    const parsed = JSON.parse(filterKey) as Record<
      string,
      string | string[] | { gt: string } | { neq: string }
    > | null;
    if (parsed === null) return null;
    let query = supabase.from(view).select(columns);
    for (const [column, value] of Object.entries(parsed)) {
      if (value === null) throw new TypeError(`Null filter on ${column}`);
      query = Array.isArray(value)
        ? query.in(column, value)
        : typeof value === 'object'
          ? 'gt' in value
            ? query.gt(column, value.gt)
            : query.neq(column, value.neq)
          : query.eq(column, value);
    }
    let ordered = query.order(order, { ascending: limit === undefined });
    if (limit !== undefined) ordered = ordered.limit(limit);
    // Hors ligne, aucune requête : le client Supabase réessaie une lecture qui échoue (1 s, 2 s, 4 s), et l'écran
    // attendrait ces essais avant de montrer la dernière lecture gardée.
    const result = !isOnline()
      ? null
      : await ordered.then(
          (response) => response,
          () => null,
        );
    if (request !== latest.current || key !== current.current) return null;
    const fresh = result && !result.error ? ((result.data as T[] | null) ?? []) : null;
    if (fresh) rememberRows(key, fresh);
    // Hors ligne, une lecture en échec rend la dernière lecture réussie (le bandeau hors ligne le dit) ; en
    // ligne, un échec reste un échec et n'est jamais caché par d'anciennes lignes.
    const offline = fresh === null && !isOnline() ? recallRows<T>(key) : null;
    // Un échec garde les lignes déjà lues sous ce filtre.
    setRead((before) => ({
      key,
      rows: fresh ?? offline ?? (before?.key === key ? before.rows : null),
      failed: fresh === null && offline === null,
    }));
    return fresh;
  }, [key, view, columns, order, filterKey, limit]);
  useLayoutEffect(() => {
    current.current = key;
    currentReload.current = reload;
  }, [key, reload]);
  useEffect(() => void reload(), [reload]);
  return { rows, failed, reload };
}

/**
 * Une ligne de règles de la configuration en vigueur (vue `site_rules` ou `ship_rules`), lue par `parse`.
 * `rules` vaut `null` tant que rien n'a été lu ; seule la réponse de la lecture la plus récente est
 * retenue. Aucune ligne (aucune configuration en vigueur) se lit comme une ligne vide : rien à proposer.
 */
function useRulesRow<T>(view: string, columns: string, parse: (row: unknown) => T | null) {
  const [rules, setRules] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const latest = useRef(0);
  const reload = useCallback(async () => {
    const request = ++latest.current;
    // Hors ligne, aucune requête (voir `useRows`) : la dernière ligne gardée, tout de suite.
    const result = !isOnline()
      ? null
      : await supabase
          .from(view)
          .select(columns)
          .limit(1)
          .then(
            (response) => response,
            () => null,
          );
    if (request !== latest.current) return;
    // Hors ligne, la dernière ligne lue sur cet appareil (`keptRead`), comme pour `useRows`.
    const row = keptRead(
      `rules.${view}`,
      result && !result.error ? [result.data?.[0] ?? null] : null,
    );
    const next = row ? parse(row[0]) : null;
    setFailed(next === null);
    if (next) setRules(next);
  }, [view, columns, parse]);
  useEffect(() => void reload(), [reload]);
  return { rules, failed, reload };
}

/** Horloge du monde de la configuration en vigueur (vue `clock_rules`, une ligne). */
export const useClockRules = () =>
  useRulesRow('clock_rules', 'daily_close_hour, timezone', parseClockRules);

/** Règles des sites de la configuration en vigueur (vue `site_rules`, une ligne). */
export const useSiteRules = () => useRulesRow('site_rules', 'recipes, sites', parseSiteRules);

/** Règles du transport de la configuration en vigueur (vue `ship_rules`, une ligne). */
export const useShipRules = () => useRulesRow('ship_rules', 'ships', parseShipRules);

/** Règles des temples de la configuration en vigueur (vue `temple_rules`, une ligne). */
export const useTempleRules = () =>
  useRulesRow('temple_rules', 'gods, graces, oracle', parseTempleRules);

/** Offres en vigueur et bornes du don (vue `shop_rules`, une ligne) ; une ligne refusée est une lecture en échec. */
export const useShopRules = () =>
  useRulesRow('shop_rules', SHOP_RULES_COLUMNS.join(', '), parseShopRules);

/** Dialogue ouvert et tours par jour de la négociation des marchands (vue `merchant_negotiation_rules`, une ligne). */
export const useMerchantNegotiationRules = () =>
  useRulesRow('merchant_negotiation_rules', NEGOTIATION_RULES_COLUMNS, parseNegotiationRules);
