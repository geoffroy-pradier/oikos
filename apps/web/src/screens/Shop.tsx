import { Card, Info, ShieldCheck } from '@oikos/ui';
import { useTranslation } from 'react-i18next';
import { ScreenHeader } from '../ScreenHeader';
import { useShopRules } from '../data';
import { ownedCosmetics, shopOffers } from '../shop';
import { useBuyer, useEntitlements } from '../shop-reads';
import { LoadProblem, Loading } from './LoadProblem';
import { ShopOffers } from './ShopOffers';

/**
 * Écran Boutique (9, #755), ouvert depuis les Réglages : ce que la boutique vend, son prix en euros, et la mention
 * qu'aucune offre ne donne d'avantage de jeu. Il lit `shop_rules`, `my_birth` et `my_entitlements`. Un compte qui n'est
 * pas majeur, ou sans naissance déclarée, voit les offres, et l'écran dit pourquoi l'achat lui est fermé ; l'achat
 * lui-même vient dans la partie suivante.
 */
export function ShopScreen() {
  const { t } = useTranslation();
  const shop = useShopRules();
  const offers = shop.rules === null ? null : shopOffers(shop.rules);
  const { buyer, state: buyerState, reload: reloadBuyer } = useBuyer();
  const rights = useEntitlements();
  const owned = rights.periods === null ? null : ownedCosmetics(rights.periods, Date.now());
  const closed = buyer === 'minor' || buyer === 'undeclared';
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
      {closed && (
        <Card className="flex items-start gap-3" role="note" aria-label={t('shop.closed.title')}>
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
      {offers && offers.length > 0 && <ShopOffers offers={offers} owned={owned} />}
    </div>
  );
}
