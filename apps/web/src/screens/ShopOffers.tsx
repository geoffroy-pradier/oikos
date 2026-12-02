import { Badge, Card, Check, Crown, CosmeticEmblem, CosmeticFrame } from '@oikos/ui';
import { useTranslation } from 'react-i18next';
import { formatEuros, offerCosmetic, type ShopOffer } from '../shop';

/** Pastille d'une offre : l'emblème ou le cadre qu'elle vend, la couronne pour l'abonnement Mécène. Décorative. */
function OfferArt({ offer }: { offer: ShopOffer }) {
  const cosmetic = offerCosmetic(offer);
  if (cosmetic?.slot === 'frame')
    return (
      <CosmeticFrame cosmetic={cosmetic.id} className="size-12 shrink-0 text-accent-decorative" />
    );
  return (
    <span
      aria-hidden="true"
      className="grid size-12 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground [&_svg]:size-6"
    >
      {cosmetic ? <CosmeticEmblem cosmetic={cosmetic.id} className="size-7" /> : <Crown />}
    </span>
  );
}

/**
 * Offres de la boutique (9) : pour chacune, ce qu'elle donne, son prix en euros et le contrôle d'achat que rend `action` rend le contrôle d'achat de l'offre ; sans lui
 * (compte mineur, ou lecture des droits en échec), l'offre se lit sans bouton. Un cosmétique déjà possédé
 * n'offre pas l'achat : « Déjà possédé » le remplace (9, #753).
 */
export function ShopOffers(props: {
  offers: readonly ShopOffer[];
  /** Cosmétiques dont le droit court ; `null` tant qu'ils ne sont pas lus. */
  owned: ReadonlySet<string> | null;
  action?: ((offer: ShopOffer) => React.ReactNode) | undefined;
}) {
  const { t, i18n } = useTranslation();
  return (
    <ul className="grid gap-3 sm:grid-cols-2" aria-label={t('shop.offers.label')}>
      {props.offers.map((offer) => {
        const cosmetic = offerCosmetic(offer);
        const name = t(`shop.offers.${offer.id}.name`, {
          defaultValue: t(`cosmetics.${offer.grants[0] ?? ''}`, { defaultValue: offer.id }),
        });
        const owned = cosmetic !== null && props.owned?.has(cosmetic.id) === true;
        const price = formatEuros(offer.priceCents, i18n.language);
        return (
          <li key={offer.id}>
            <Card className="flex h-full flex-col gap-3">
              <div className="flex items-start gap-3">
                <OfferArt offer={offer} />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <h3 className="text-lg font-semibold">{name}</h3>
                  <p className="text-sm text-muted-foreground">
                    {t(
                      `shop.gives.${offer.kind === 'subscription' ? 'patron' : (cosmetic?.slot ?? 'other')}`,
                    )}
                  </p>
                </div>
              </div>
              {offer.kind === 'subscription' && (
                <p className="text-sm">
                  {t('shop.subscription', { count: offer.durationDays ?? 0 })}
                </p>
              )}
              <div className="mt-auto flex flex-wrap items-center justify-between gap-3">
                <p className="text-xl font-bold tabular-nums">
                  <span className="sr-only">{t('shop.price')} </span>
                  {price}
                  {offer.kind === 'subscription' && (
                    <span className="text-sm font-normal text-muted-foreground">
                      {' '}
                      {t('shop.perPeriod', { count: offer.durationDays ?? 0 })}
                    </span>
                  )}
                </p>
                {owned ? (
                  <Badge tone="success" icon={<Check aria-hidden="true" />}>
                    {t('shop.owned')}
                  </Badge>
                ) : (
                  props.action?.(offer)
                )}
              </div>
            </Card>
          </li>
        );
      })}
    </ul>
  );
}
