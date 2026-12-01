import { LOCALES, translationGaps } from '@oikos/contracts';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Gabarits du moteur (#756) : chaque dossier `locales` du moteur, trouvé sur le disque, a un catalogue par langue, aux
 * mêmes clés et aux mêmes variables. Un gabarit ajouté plus tard (répliques des marchands, par exemple) est ainsi
 * couvert sans qu'il faille l'inscrire ici.
 */
const SOURCE = new URL('./', import.meta.url);

function localeDirectories(): string[] {
  return readdirSync(SOURCE, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name === 'locales')
    .map((entry) => `${relative(fileURLToPath(SOURCE), join(entry.parentPath, entry.name))}/`)
    .sort();
}
const read = (directory: string, file: string) =>
  JSON.parse(readFileSync(new URL(`${directory}${file}`, SOURCE), 'utf8')) as unknown;

describe('gabarits du moteur en français et en anglais (#756)', () => {
  const directories = localeDirectories();

  it('trouve la chronique, les oracles de repli et les présages', () => {
    expect(directories).toEqual(
      expect.arrayContaining(['chronicle/locales/', 'nemesis/locales/', 'oracle/locales/']),
    );
  });

  it.each(directories)('%s : un catalogue par langue, et rien d’autre', (directory) => {
    expect(readdirSync(new URL(directory, SOURCE)).sort()).toEqual(
      LOCALES.map((locale) => `${locale}.json`).sort(),
    );
  });

  it.each(directories)('%s : mêmes clés et mêmes variables, chaque écart nommé', (directory) => {
    const catalogues = Object.fromEntries(
      LOCALES.map((locale) => [locale, read(directory, `${locale}.json`)]),
    ) as Record<(typeof LOCALES)[number], unknown>;
    expect(translationGaps(catalogues)).toEqual([]);
  });
});
