import { describe, expect, it } from 'vitest';
import { parseHubrisTier, tierWord } from './hubris';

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
