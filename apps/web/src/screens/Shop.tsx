import { Button, Card, Info, PillTabs, ShieldCheck, ShoppingCart } from '@oikos/ui';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScreenHeader } from '../ScreenHeader';
import { useShopRules } from '../data';
import { ownedCosmetics, shopOffers } from '../shop';
import { useBuyer, useEntitlements, useOrders } from '../shop-reads';
import { LoadProblem, Loading } from './LoadProblem';
import { ShopCity } from './ShopCity';
import { ShopMine } from './ShopMine';
import { ShopOffers } from './ShopOffers';
import { ShopPurchaseSheet, useOfferName } from './ShopPurchaseSheet';

/**
 * Écran Boutique (9, #755), ouvert depuis les Réglages : ce que la boutique vend, son prix en euros, et la mention
 * qu'aucune offre ne donne d'avantage de jeu. Il lit `shop_rules`, `my_birth` et `my_entitlements`. Un compte qui n'est
 * pas majeur, ou sans naissance déclarée, voit les offres sans bouton d'achat, et l'écran dit pourquoi. L'achat d'un
 * cosmétique déjà possédé n'est pas offert ; un droit illisible n'en offre aucun.
 */
export function ShopScreen() {
  const { t } = useTranslation();
  const nameOf = useOfferName();
  const shop = useShopRules();
  const offers = shop.rules === null ? null : shopOffers(shop.rules);
  const { buyer, state: buyerState, reload: reloadBuyer } = useBuyer();
  const rights = useEntitlements();
  const { orders, reload: reloadOrders } = useOrders();
  const [buying, setBuying] = useState<string | null>(null);
  const owned = rights.periods === null ? null : ownedCosmetics(rights.periods, Date.now());
  const closed = buyer === 'minor' || buyer === 'undeclared';
  const canBuy = !closed && buyerState === 'ready' && rights.state === 'ready';
  // L'offre en cours d'achat est relue par identifiant : un prix changé s'y voit, une offre retirée ferme la feuille.
  const buyingOffer = offers?.find((offer) => offer.id === buying) ?? null;
  // Stables : la feuille d'achat les garde dans des effets, qui ne doivent pas repartir à chaque rendu.
  const { reload: reloadPeriods } = rights;
  const reloadRights = useCallback(
    () => void Promise.all([reloadPeriods(), reloadOrders()]),
    [reloadPeriods, reloadOrders],
  );
  const { reload: reloadShop } = shop;
  const stale = useCallback(() => void reloadShop(), [reloadShop]);
  return (
    <div className="flex flex-col gap-4 [overflow-wrap:anywhere]">
      <ScreenHeader title={t('shop.title')} />
      <Card elevation="sunken" className="flex items-start gap-3">
        <ShieldCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-success" />
        <div className="flex flex-col gap-1">
          <p className="font-semibold">{t('shop.noAdvantage.title')}</p>
          <p className="text-sm text-muted-foreground">{t('shop.noAdvantage.text')}</p>
        </div>
      </Card>
      <PillTabs
        label={t('shop.tabs.label')}
        keepMounted
        items={[
          {
            id: 'offers',
            label: t('shop.tabs.offers'),
            content: (
              <div className="flex flex-col gap-4">
                {closed && (
                  <Card
                    className="flex items-start gap-3"
                    role="note"
                    aria-label={t('shop.closed.title')}
                  >
                    <Info aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-info" />
                    <div className="flex flex-col gap-1">
                      <p className="font-semibold">{t('shop.closed.title')}</p>
                      <p className="text-sm">{t(`shop.closed.${buyer}`)}</p>
                    </div>
                  </Card>
                )}
                {shop.failed && <LoadProblem onRetry={shop.reload} />}
                {shop.rules === null && !shop.failed && <Loading />}
                {buyerState === 'failed' && <LoadProblem onRetry={reloadBuyer} />}
                {rights.state === 'failed' && <LoadProblem onRetry={rights.reload} />}
                {offers?.length === 0 && (
                  <p className="rounded-lg bg-muted p-3 text-sm">{t('shop.offers.none')}</p>
                )}
                {offers && offers.length > 0 && (
                  <ShopOffers
                    offers={offers}
                    owned={owned}
                    action={
                      canBuy
                        ? (offer) => (
                            <Button
                              icon={<ShoppingCart aria-hidden="true" />}
                              onClick={() => setBuying(offer.id)}
                              aria-label={t('shop.buyNamed', { name: nameOf(offer) })}
                            >
                              {t('shop.buy')}
                            </Button>
                          )
                        : undefined
                    }
                  />
                )}
              </div>
            ),
          },
          {
            id: 'mine',
            label: t('shop.tabs.mine'),
            content: (
              <div className="flex flex-col gap-4">
                {rights.state === 'failed' && <LoadProblem onRetry={rights.reload} />}
                {rights.state === 'loading' && <Loading />}
                {rights.periods && orders && (
                  <ShopMine periods={rights.periods} orders={orders} onChanged={reloadRights} />
                )}
              </div>
            ),
          },
          { id: 'city', label: t('shop.tabs.city'), content: <ShopCity /> },
        ]}
      />
      {buyingOffer && (
        <ShopPurchaseSheet
          offer={buyingOffer}
          onClose={() => setBuying(null)}
          onStale={stale}
          onChanged={reloadRights}
        />
      )}
    </div>
  );
}
