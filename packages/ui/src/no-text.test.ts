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
/** Nom d'un paramètre qui porte un texte à lire. */
const TEXT_NAME = /(?:alt|caption|description|label|message|placeholder|text|title)$/i;
const LOGICAL = new Set([
  ts.SyntaxKind.QuestionQuestionToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.AmpersandAmpersandToken,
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
  /** Textes qu'une expression peut rendre : chaîne, gabarit (avec ou sans substitution), condition, repli. */
  const texts = (node: ts.Node | undefined): string[] => {
    if (!node) return [];
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
    if (ts.isTemplateExpression(node))
      return [[node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join('…')];
    if (ts.isParenthesizedExpression(node)) return texts(node.expression);
    if (ts.isConditionalExpression(node))
      return [...texts(node.whenTrue), ...texts(node.whenFalse)];
    if (ts.isBinaryExpression(node) && LOGICAL.has(node.operatorToken.kind))
      return [...texts(node.left), ...texts(node.right)];
    return [];
  };
  const check = (node: ts.Node, expression: ts.Node | undefined) => {
    for (const text of texts(expression)) if (hasLetter(text)) report(node, text);
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node) && hasLetter(node.text)) report(node, node.text);
    if (ts.isJsxExpression(node) && !ts.isJsxAttribute(node.parent)) check(node, node.expression);
    if (ts.isJsxAttribute(node) && TEXT_ATTRIBUTES.has(node.name.getText(source))) {
      const value = node.initializer;
      check(node, value && ts.isJsxExpression(value) ? value.expression : value);
    }
    // Paramètre par défaut d'un texte (`closeLabel = 'Fermer'`) : les autres (`tone = 'info'`) sont des valeurs.
    if (
      (ts.isParameter(node) || ts.isBindingElement(node)) &&
      ts.isIdentifier(node.name) &&
      TEXT_NAME.test(node.name.text)
    )
      check(node, node.initializer);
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
      "export const D = ({ open, n }: { open: boolean; n: number }) => <p title={open ? 'Ouvert' : label}>{n > 1 ? `${n} sites` : (x ?? 'Aucun')}</p>;",
      "export function E({ closeLabel = 'Fermer', tone = 'info', size = 2 }) { return <p className={tone}>{closeLabel}{size}</p>; }",
      "export function F(emptyText = `Rien`, variant = 'ghost') { return <p className={open ? 'block' : 'hidden'}>{emptyText}{variant}</p>; }",
    ].join('\n');
    expect(hardCodedTexts('x.tsx', code)).toEqual([
      'x.tsx:1 « Titre »',
      'x.tsx:1 « Bonjour »',
      'x.tsx:2 « Fermer »',
      'x.tsx:2 « Ok »',
      'x.tsx:4 « Ouvert »',
      'x.tsx:4 « … sites »',
      'x.tsx:4 « Aucun »',
      'x.tsx:5 « Fermer »',
      'x.tsx:6 « Rien »',
    ]);
  });
});
