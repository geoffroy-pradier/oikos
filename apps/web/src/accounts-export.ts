import { z } from 'zod';
import { INCOME_COLUMNS } from './accounts';
import { supabase } from './supabase';

/** Lignes lues par page : sous la limite de lignes d'une réponse de l'API de données. */
const PAGE = 500;
const obols = z.number().int();
const day = z.number().int().nullable();
const entrySchema = z.object({
  entry_id: z.string(),
  created_at: z.string(),
  game_day: day,
  kind: z.string(),
  account: z.string(),
  nature: z.string().nullable(),
  amount: obols,
});
const flowSchema = z.object({
  game_day: day,
  account: z.string(),
  nature: z.string(),
  amount: obols,
});
const incomeSchema = z.object({
  game_day: day,
  ...Object.fromEntries(INCOME_COLUMNS.map((c) => [c, obols])),
});

/** Ce que l'export lit, ses colonnes dans l'ordre du fichier, et l'ordre stable de ses pages. */
const SECTIONS = [
  {
    id: 'entries',
    view: 'my_ledger_export',
    columns: ['entry_id', 'created_at', 'game_day', 'kind', 'account', 'nature', 'amount'],
    // L'identifiant de ligne achève l'ordre : deux lignes d'une écriture sur un même compte ne sont jamais ex aequo.
    order: ['created_at', 'entry_id', 'line_id'],
    schema: entrySchema,
  },
  {
    id: 'flows',
    view: 'my_cash_flows',
    columns: ['game_day', 'account', 'nature', 'amount'],
    order: ['game_day', 'account', 'nature'],
    schema: flowSchema,
  },
  {
    id: 'income',
    view: 'my_income_statement',
    columns: ['game_day', ...INCOME_COLUMNS],
    order: ['game_day'],
    schema: incomeSchema,
  },
] as const;
export type ExportSection = (typeof SECTIONS)[number]['id'];
/** Clé de traduction de l'en-tête d'une colonne : celle de l'écran des comptes quand il la nomme déjà. */
const header = (column: string) =>
  column === 'game_day'
    ? 'accounts.flows.columns.day'
    : (INCOME_COLUMNS as readonly string[]).includes(column)
      ? `accounts.income.${column}`
      : `accounts.export.columns.${column}`;
export type ExportData = Record<ExportSection, Record<string, string | number | null>[]>;

/** Lit toutes les lignes d'une vue pour la maison, page par page ; `null` si une page échoue ou est illisible. */
async function readAll(section: (typeof SECTIONS)[number], houseId: string) {
  const rows: Record<string, string | number | null>[] = [];
  for (let from = 0; ; from += PAGE) {
    let query = supabase
      .from(section.view)
      .select(section.columns.join(', '))
      .eq('house_id', houseId);
    for (const column of section.order) query = query.order(column, { ascending: true });
    const { data, error } = await query.range(from, from + PAGE - 1);
    const page = z.array(section.schema).safeParse(data);
    if (error || !page.success) return null;
    rows.push(...(page.data as Record<string, string | number | null>[]));
    if (page.data.length < PAGE) return rows;
  }
}

/** Les trois parties de l'export de la maison ; `null` si l'une manque : jamais un fichier tronqué. */
export async function readAccountsExport(houseId: string): Promise<ExportData | null> {
  const [entries, flows, income] = await Promise.all(SECTIONS.map((s) => readAll(s, houseId)));
  return entries && flows && income ? { entries, flows, income } : null;
}

/** Une cellule CSV (RFC 4180) ; un texte qui commencerait une formule de tableur est neutralisé. */
function cell(value: string | number | null): string {
  if (value === null) return '';
  if (typeof value === 'number') return String(value);
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Fichier CSV des comptes (9, #752) : écritures, flux par nature et compte de résultat, chacun sous son titre et ses
 * en-têtes traduits, séparés d'une ligne vide. Montants en oboles entières, dates ISO, natures telles que la base les
 * nomme : un tableur les relit sans perte.
 */
export function accountsCsv(data: ExportData, label: (key: string) => string): string {
  const lines: string[] = [];
  for (const section of SECTIONS) {
    if (lines.length > 0) lines.push('');
    lines.push(cell(label(`accounts.export.${section.id}`)));
    lines.push(section.columns.map((column) => cell(label(header(column)))).join(','));
    for (const row of data[section.id])
      lines.push(section.columns.map((column) => cell(row[column] ?? null)).join(','));
  }
  // Marque d'ordre des octets : un tableur lit l'UTF-8 sans se tromper d'encodage.
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/**
 * Délai avant de libérer l'adresse du fichier : le navigateur lit le téléchargement après le clic, pas pendant. Réglage
 * technique, pas une valeur d'équilibrage.
 */
export const REVOKE_DELAY_MS = 60_000;

/** Remet le fichier au navigateur, qui l'enregistre sous `name`, puis libère son adresse après `REVOKE_DELAY_MS`. */
export function saveFile(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
}
