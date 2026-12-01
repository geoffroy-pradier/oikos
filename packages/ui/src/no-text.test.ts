import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * `@oikos/ui` n'a pas de catalogue de traduction (#756, règle 7) : tout texte qu'un composant montre ou fait lire lui
 * vient de l'appelant, déjà traduit dans la langue du jeu ou d'Olympe, dont les catalogues sont tenus à parité. Ce test
 * le garde : aucun texte entre des balises, ni aucun attribut de texte écrit en dur dans les sources du paquet.
 */
const TEXT_ATTRIBUTES = new Set([
  'alt',
  'aria-description',
  'aria-label',
  'aria-placeholder',
  'aria-roledescription',
  'aria-valuetext',
  'label',
  'placeholder',
  'title',
]);
const SOURCE = fileURLToPath(new URL('./', import.meta.url));
const hasLetter = (text: string) => /\p{L}/u.test(text);

function sources(): string[] {
  return readdirSync(SOURCE, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name).slice(SOURCE.length))
    .sort();
}

/** Textes écrits en dur dans une source : `fichier:ligne « texte »`. */
function hardCodedTexts(file: string, code: string): string[] {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const report = (node: ts.Node, text: string) => {
    const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
    found.push(`${file}:${line} « ${text.trim()} »`);
  };
  const literal = (node: ts.Node | undefined) =>
    node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
      ? node.text
      : null;
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node) && hasLetter(node.text)) report(node, node.text);
    if (ts.isJsxExpression(node) && !ts.isJsxAttribute(node.parent)) {
      const text = literal(node.expression);
      if (text !== null && hasLetter(text)) report(node, text);
    }
    if (ts.isJsxAttribute(node) && TEXT_ATTRIBUTES.has(node.name.getText(source))) {
      const value = node.initializer;
      const text = value && ts.isJsxExpression(value) ? literal(value.expression) : literal(value);
      if (text !== null && hasLetter(text)) report(node, text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe('aucun texte en dur dans @oikos/ui (#756)', () => {
  it('lit bien des composants', () => {
    expect(sources()).toEqual(expect.arrayContaining(['components/Stepper.tsx', 'index.ts']));
  });

  it('aucun texte ni attribut de texte écrit en dur : l’appelant les donne, traduits', () => {
    const found = sources().flatMap((file) =>
      hardCodedTexts(file, readFileSync(join(SOURCE, file), 'utf8')),
    );
    expect(found).toEqual([]);
  });

  it('reconnaît un texte en dur, entre balises, en expression ou en attribut', () => {
    const code = [
      'export const A = () => <p title="Titre">Bonjour</p>;',
      "export const B = () => <button aria-label={'Fermer'}>{'Ok'}</button>;",
      'export const C = ({ label }: { label: string }) => <p aria-label={label} className="p-2">{label} 3</p>;',
    ].join('\n');
    expect(hardCodedTexts('x.tsx', code)).toEqual([
      'x.tsx:1 « Titre »',
      'x.tsx:1 « Bonjour »',
      'x.tsx:2 « Fermer »',
      'x.tsx:2 « Ok »',
    ]);
  });
});
