import { readFile, writeFile } from 'node:fs/promises';
import type { LoadReport } from './report';
import { renderSummary } from './report';

/*
 * `tsx summary.ts <rapport> [<rapport précédent>] [<fichier de sortie>]` : écrit le résumé Markdown du passage, comparé
 * au précédent s'il existe, dans le fichier de sortie (le résumé du job `load`) ou sur la sortie standard.
 */
const [current, previous, output] = process.argv.slice(2);
if (!current) throw new Error('Usage: summary <rapport> [<rapport précédent>] [<sortie>]');
const read = async (file: string) => JSON.parse(await readFile(file, 'utf8')) as LoadReport;
const previousReport = previous ? await read(previous).catch(() => undefined) : undefined;
const report = await read(current);
// Le rapport précédent vient d'un artefact d'un autre passage, peut-être d'une forme plus ancienne : s'il ne se compare
// pas, le résumé paraît sans comparaison plutôt que de faire échouer l'étape et masquer le statut du banc.
let text: string;
try {
  text = renderSummary(report, previousReport);
} catch {
  text = renderSummary(report);
}
if (output) await writeFile(output, text, { flag: 'a' });
else process.stdout.write(text);
