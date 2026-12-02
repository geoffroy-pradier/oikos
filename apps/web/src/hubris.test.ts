import { describe, expect, it } from 'vitest';
import {
  parseDesertions,
  parseHubrisTier,
  parseOmens,
  pendingOmen,
  settledOmens,
  tierWord,
} from './hubris';

const omen = (over: Record<string, unknown>) => ({
  id: 'o1',
  house_id: 'h1',
  text_fr: 'Une fumée',
  text_en: 'A smoke',
  omen_day: 10,
  due_day: 13,
  outcome: null,
  model: null,
  oboles: null,
  good_id: null,
  quantity: null,
  resumes_at: null,
  ...over,
});

describe('palier d’Hybris (#736)', () => {
  it('lit le palier de la maison, zéro sans ligne, et refuse une ligne illisible', () => {
    expect(parseHubrisTier([{ house_id: 'h1', tier: 2 }], 'h1')).toBe(2);
    expect(parseHubrisTier([{ house_id: 'h2', tier: 3 }], 'h1')).toBe(0);
    expect(parseHubrisTier([], 'h1')).toBe(0);
    expect(parseHubrisTier([{ house_id: 'h1', tier: 'x' }], 'h1')).toBeNull();
  });

  it('dit le palier en mots, le dernier mot au-delà du dernier rang', () => {
    expect(tierWord(0)).toBe('calm');
    expect(tierWord(2)).toBe('proud');
    expect(tierWord(4)).toBe('condemned');
    expect(tierWord(40)).toBe('condemned');
  });
});

describe('présages (#736)', () => {
  it('sépare le présage en attente des réglés, du plus récent au plus ancien', () => {
    const omens = parseOmens(
      [
        omen({ id: 'a', omen_day: 3, due_day: 6, outcome: 'averted' }),
        omen({ id: 'b', omen_day: 9, due_day: 12 }),
        omen({
          id: 'c',
          omen_day: 6,
          due_day: 9,
          outcome: 'struck',
          model: 'lawsuit',
          oboles: '120',
        }),
        omen({ id: 'd', house_id: 'h2' }),
      ],
      'h1',
    );
    expect(omens?.map((row) => row.id)).toEqual(['b', 'c', 'a']);
    expect(pendingOmen(omens ?? [])?.id).toBe('b');
    expect(settledOmens(omens ?? []).map((row) => row.id)).toEqual(['c', 'a']);
    expect(omens?.[1]?.oboles).toBe(120);
  });

  it('refuse une ligne illisible', () => {
    expect(parseOmens([omen({ outcome: 'maybe' })], 'h1')).toBeNull();
  });

  it('ateliers désertés (#1113) : sanction tombée qui nomme un site et un instant, de la maison, le plus tardif', () => {
    const row = (site_id: string | null, outcome: string | null, resumes_at: string | null) => ({
      id: 'o',
      house_id: 'h1',
      site_id,
      outcome,
      resumes_at,
    });
    const rows = [
      row('s1', 'struck', '2026-11-17T03:00:00Z'),
      row('s1', 'struck', '2026-11-18T03:00:00Z'),
      row('s2', 'averted', '2026-11-18T03:00:00Z'),
      row('s3', 'struck', null),
      row(null, 'struck', '2026-11-18T03:00:00Z'),
      { ...row('s4', 'struck', '2026-11-18T03:00:00Z'), house_id: 'h2' },
    ];
    expect([...(parseDesertions(rows, 'h1') ?? [])]).toEqual([
      ['s1', Date.parse('2026-11-18T03:00:00Z')],
    ]);
    expect(parseDesertions([row('s1', 'maybe', null)], 'h1')).toBeNull();
  });
});
