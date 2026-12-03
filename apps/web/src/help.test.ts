import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HELP_SCREENS } from './help';
import en from './locales/en.json';
import fr from './locales/fr.json';

const glossary = readFileSync(new URL('../../../docs/glossary.md', import.meta.url), 'utf8');
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

describe('aide contextuelle (#1475)', () => {
  const terms = [...new Set(Object.values(HELP_SCREENS).flat())];

  it('chaque écran a son texte et chaque terme son nom et son texte, en fr et en en', () => {
    for (const lang of [fr, en]) {
      for (const screen of Object.keys(HELP_SCREENS)) {
        expect(lang.help.screens, screen).toHaveProperty(screen);
      }
      for (const term of terms) {
        const entry = (lang.help.terms as Record<string, { name: string; text: string }>)[term];
        expect(entry?.name, term).toBeTruthy();
        expect(entry?.text, term).toBeTruthy();
      }
    }
  });

  it("n'écrit aucun texte pour un écran ou un terme que l'aide ne montre pas", () => {
    expect(Object.keys(fr.help.screens).sort()).toEqual(Object.keys(HELP_SCREENS).sort());
    expect(Object.keys(fr.help.terms).sort()).toEqual([...terms].sort());
  });

  it('chaque terme français est une entrée du glossaire', () => {
    for (const term of terms) {
      const name = (fr.help.terms as Record<string, { name: string }>)[term]?.name ?? '';
      expect(glossary, name).toMatch(new RegExp(`^\\| ${escape(name)}( \\(| \\|)`, 'm'));
    }
  });

  it('aucun texte ne donne de chiffre, hors la conversion des oboles du glossaire', () => {
    // « 6 oboles font une drachme » est une conversion d'unité du glossaire, pas un réglage d'équilibrage.
    const CONVERSION = /6 oboles (font une drachme|make one drachma)/;
    for (const lang of [fr, en]) {
      const texts = [
        ...Object.entries(lang.help.screens),
        ...Object.entries(lang.help.terms).map(([term, entry]) => [term, entry.text] as const),
      ];
      for (const [key, text] of texts) {
        expect(text.replace(CONVERSION, ''), key).not.toMatch(/%|\d/);
      }
    }
  });

  it('les noms anglais suivent la graphie du jeu (Hubris, pas Hybris)', () => {
    expect(en.help.terms.hybris.name).toBe('Hubris');
    expect(JSON.stringify(en.help)).not.toContain('Hybris');
    expect(en.help.terms.honor.name).toBe('Timè (honor)');
  });
});
