import { Card, ShieldCheck } from '@oikos/ui';
import { useTranslation } from 'react-i18next';
import { ScreenHeader } from '../ScreenHeader';
import { useShopRules } from '../data';
import { shopOffers } from '../shop';
import { LoadProblem, Loading } from './LoadProblem';
import { ShopOffers } from './ShopOffers';

/**
 * Écran Boutique (9, #755), ouvert depuis les Réglages : ce que la boutique vend, son prix en euros, et la mention
 * qu'aucune offre ne donne d'avantage de jeu. Il ne fait que lire (`shop_rules`). L'achat, les droits du compte et la majorité
 * s'ajoutent dans les parties suivantes.
 */
export function ShopScreen() {
  const { t } = useTranslation();
  const shop = useShopRules();
  const offers = shop.rules === null ? null : shopOffers(shop.rules);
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
      {shop.failed && <LoadProblem onRetry={shop.reload} />}
      {shop.rules === null && !shop.failed && <Loading />}
      {offers?.length === 0 && (
        <p className="rounded-lg bg-muted p-3 text-sm">{t('shop.offers.none')}</p>
      )}
      {offers && offers.length > 0 && <ShopOffers offers={offers} />}
    </div>
  );
}
