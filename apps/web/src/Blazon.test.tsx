// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Blazon } from './Blazon';

// Blason animé du Mécène (#752) : une variante qui ne bouge que hors de `prefers-reduced-motion`.
const blazon = { shape: 'hoplon', tincture: 'aegean', emblem: 'owl' } as const;
const animations = (root: Element) =>
  [...root.querySelectorAll('[class]')].flatMap((node) =>
    (node.getAttribute('class') ?? '').split(/\s+/).filter((c) => c.includes('animate-')),
  );
/** Tracés de l'écu, hors de l'emblème. */
const shield = (root: Element) => root.querySelector('svg')?.querySelectorAll('path') ?? [];
afterEach(cleanup);

describe('Blazon (#752)', () => {
  it('immobile par défaut : ni animation, ni liseré', () => {
    const { container } = render(<Blazon blazon={blazon} />);
    expect(animations(container)).toEqual([]);
    expect(shield(container)).toHaveLength(1);
  });

  it('animé pour le Mécène, et seulement sous motion-safe : coupé sous prefers-reduced-motion', () => {
    const { container } = render(<Blazon blazon={blazon} animated />);
    expect(animations(container).sort()).toEqual([
      'motion-safe:animate-blazon',
      'motion-safe:animate-blazon-glow',
    ]);
    // Sans mouvement, le liseré reste éteint : il n'apparaît que par son animation.
    expect(shield(container)[1]?.getAttribute('class')).toMatch(/^opacity-0 /);
  });

  it('le thème définit les deux animations et leurs images clés', () => {
    const css = readFileSync(resolve(process.cwd(), '../../packages/ui/src/theme.css'), 'utf8');
    for (const name of ['blazon', 'blazon-glow']) {
      expect(css).toMatch(new RegExp(`--animate-${name}: ${name} `));
      expect(css).toMatch(new RegExp(`@keyframes ${name} \\{`));
    }
  });
});
