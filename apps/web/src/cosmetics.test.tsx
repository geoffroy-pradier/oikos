import type { Blazon as BlazonValue } from '@oikos/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./data', () => ({ useRows: () => ({ rows: null, failed: false, reload: () => null }) }));
import { Blazon } from './Blazon';
import { NO_COSMETICS, parseCosmetics } from './cosmetics';
import { HouseBlazon } from './HouseBlazon';

const blazon: BlazonValue = { shape: 'pelte', tincture: 'aegean', emblem: 'owl' };
const draw = (cosmetics = NO_COSMETICS) =>
  renderToStaticMarkup(<HouseBlazon blazon={blazon} cosmetics={cosmetics} className="size-16" />);

describe('parseCosmetics (#753)', () => {
  it('rend le blason et le cadre choisis', () => {
    expect(parseCosmetics([{ blazon: 'blazon_star', frame: 'frame_laurel' }])).toEqual({
      blazon: 'blazon_star',
      frame: 'frame_laurel',
    });
    expect(parseCosmetics([{ blazon: null, frame: 'frame_gilded' }])).toEqual({
      blazon: null,
      frame: 'frame_gilded',
    });
  });
  it('sans ligne, illisible, ou d’un cosmétique inconnu de ce client : le dessin de la fondation', () => {
    expect(parseCosmetics([])).toEqual(NO_COSMETICS);
    expect(parseCosmetics('x')).toEqual(NO_COSMETICS);
    expect(parseCosmetics([{ blazon: 3 }])).toEqual(NO_COSMETICS);
    expect(parseCosmetics([{ blazon: 'blazon_phoenix', frame: 'constructor' }])).toEqual(
      NO_COSMETICS,
    );
  });
});

describe('HouseBlazon (#753)', () => {
  it('sans cosmétique, le blason de la fondation, tel quel', () => {
    expect(draw()).toBe(renderToStaticMarkup(<Blazon blazon={blazon} className="size-16" />));
  });
  it('un blason d’apparat remplace l’emblème, sur le bouclier et la couleur de la maison', () => {
    const plain = draw();
    const star = draw({ blazon: 'blazon_star', frame: null });
    expect(star).not.toBe(plain);
    expect(star).toContain('var(--aegean)');
    expect(star).toContain('var(--accent-decorative)');
    expect(star).not.toContain('lucide-bird');
    expect(star).toContain('text-white');
    expect(draw({ blazon: 'blazon_lyre', frame: null })).not.toBe(star);
  });
  it('un cadre entoure le blason, réduit ; le tout reste décoratif', () => {
    const framed = draw({ blazon: null, frame: 'frame_laurel' });
    expect(framed).toMatch(/^<span aria-hidden="true" data-frame="frame_laurel"[^>]*size-16/);
    expect(framed).toContain('size-[72%]');
    expect(framed).toContain('lucide-bird');
    expect(framed).not.toContain('role="img"');
    expect(draw({ blazon: 'blazon_star', frame: 'frame_gilded' })).toContain(
      'data-frame="frame_gilded"',
    );
  });
  it('le blason animé du Mécène (#752) s’anime aussi sous un cosmétique, emblème d’apparat compris', () => {
    const still = { blazon: 'blazon_star', frame: 'frame_laurel' } as const;
    expect(draw(still)).not.toContain('animate-blazon');
    const moving = renderToStaticMarkup(
      <HouseBlazon blazon={blazon} cosmetics={still} animated className="size-16" />,
    );
    expect(moving).toContain('motion-safe:animate-blazon-glow');
    expect(moving).toMatch(/<svg[^>]*class="[^"]*motion-safe:animate-blazon[" ]/);
    expect(
      renderToStaticMarkup(<HouseBlazon blazon={blazon} cosmetics={NO_COSMETICS} animated />),
    ).toBe(renderToStaticMarkup(<Blazon blazon={blazon} animated />));
  });
});
