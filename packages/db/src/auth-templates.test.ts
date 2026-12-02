import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Courriels de connexion en français et en anglais (#757, docs/specs/14-infrastructure.md) : la configuration locale de
// Supabase Auth déclare un gabarit par type de courriel, et chacun porte les deux langues, choisies par `locale`.
const supabase = resolve(import.meta.dirname, '../supabase');
const config = readFileSync(resolve(supabase, 'config.toml'), 'utf8');

describe.each(['magic_link', 'confirmation'])('gabarit %s', (name) => {
  const declared = new RegExp(
    `\\[auth\\.email\\.template\\.${name}\\]\\s+subject = "[^"]+"\\s+content_path = "\\./supabase/templates/${name}\\.html"`,
  );
  it('est déclaré dans la configuration de Supabase Auth', () => {
    expect(config).toMatch(declared);
  });

  const html = readFileSync(resolve(supabase, `templates/${name}.html`), 'utf8');
  const [english, french] = html.split('{{ else }}');
  it('choisit l’anglais d’après la langue du compte, le français sinon', () => {
    expect(english).toContain(
      '{{ if and .Data .Data.locale (eq (printf "%v" .Data.locale) "en") }}',
    );
    expect(english).toContain('Sign in to OIKOS');
    expect(french).toContain('Connexion à OIKOS');
    expect(french?.trim().endsWith('{{ end }}')).toBe(true);
  });
  it('porte le lien de connexion dans les deux langues', () => {
    expect(english).toContain('{{ .ConfirmationURL }}');
    expect(french).toContain('{{ .ConfirmationURL }}');
  });
  it('ne mélange pas les langues', () => {
    expect(english).not.toMatch(/Suivez|Se connecter|courriel/);
    expect(french).not.toMatch(/Follow this link|ignore this email/);
  });
});
