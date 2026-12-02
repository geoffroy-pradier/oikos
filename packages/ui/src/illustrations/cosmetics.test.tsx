// @vitest-environment jsdom
import { COSMETIC_IDS, COSMETIC_SLOT } from '@oikos/config';
import { render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { COSMETIC_EMBLEM_IDS, COSMETIC_FRAME_IDS, CosmeticEmblem, CosmeticFrame } from '.';

const draw = {
  blazon: (id: string) => renderToStaticMarkup(<CosmeticEmblem cosmetic={id} />),
  frame: (id: string) => renderToStaticMarkup(<CosmeticFrame cosmetic={id} />),
};

describe('cosmétiques dessinés (#753)', () => {
  it('dessine chaque cosmétique du catalogue, à son emplacement, chacun autrement', () => {
    const of = (slot: 'blazon' | 'frame') =>
      COSMETIC_IDS.filter((id) => COSMETIC_SLOT[id] === slot);
    expect(COSMETIC_EMBLEM_IDS).toEqual(of('blazon'));
    expect(COSMETIC_FRAME_IDS).toEqual(of('frame'));
    for (const [slot, ids] of [
      ['blazon', COSMETIC_EMBLEM_IDS],
      ['frame', COSMETIC_FRAME_IDS],
    ] as const) {
      const markups = [...ids, 'unknown'].map(draw[slot]);
      expect(new Set(markups).size).toBe(ids.length + 1);
      // Un nom inconnu, même celui d'une propriété d'objet, donne le repli.
      expect(draw[slot]('constructor')).toBe(draw[slot]('unknown'));
    }
  });

  it('des tracés aux jetons du thème, décoratifs par défaut, nommés sur demande', () => {
    for (const markup of [
      ...COSMETIC_EMBLEM_IDS.map(draw.blazon),
      ...COSMETIC_FRAME_IDS.map(draw.frame),
    ]) {
      expect(markup).toMatch(/^<svg[^>]* aria-hidden="true"/);
      expect(markup).not.toMatch(/#[0-9a-f]{3,6}\b|rgb\(|<image|href|url\(/i);
      expect(markup).toContain('var(--accent-decorative)');
    }
    render(<CosmeticFrame cosmetic="frame_laurel" label="Laurier" />);
    expect(screen.getByRole('img', { name: 'Laurier' })).toBeTruthy();
  });
});
