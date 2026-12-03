import {
  Badge,
  Button,
  Card,
  EmptyState,
  HandCoins,
  MessagesSquare,
  ShoppingCart,
  Store,
} from '@oikos/ui';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { parseBalanceSheet } from '../accounts';
import { AgoraNav } from '../AgoraNav';
import { useRows } from '../data';
import { GoodPicture } from '../good-tiers';
import { useHouse } from '../house';
import {
  freeStock,
  groupVisits,
  OFFER_COLUMNS,
  parseOffers,
  type MerchantOffer,
} from '../merchants';
import { useMoney } from '../money';
import { ScreenHeader } from '../ScreenHeader';
import { noticeClass } from './CommandNotice';
import { LoadProblem, Loading } from './LoadProblem';
import { MerchantNegotiateSheet } from './MerchantNegotiateSheet';
import { MerchantTradeSheet } from './MerchantTradeSheet';
import { SectionTitle } from './SectionTitle';

/**
 * Marchands PNJ de l'agora (8.1, 10) : les escales en cours dans le monde de la maison, rangées par cité, chacune avec
 * ses offres, ce qui en reste et le prix affiché par unité. Une lecture en échec ou illisible est annoncée et se
 * réessaie : jamais prise pour « aucune escale ». L'API fait foi (prix changé, reste épuisé, escale finie).
 */
export function MerchantsScreen() {
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const money = useMoney();
  const title = useRef<HTMLHeadingElement>(null);
  const done = useRef<HTMLParagraphElement>(null);
  const offerRows = useRows<unknown>('merchant_offers', OFFER_COLUMNS, 'ends_at');
  const offers = offerRows.rows === null ? null : parseOffers(offerRows.rows);
  // Stock libre et trésorerie bornent la feuille d'un marché ; illisibles, l'API refuse seule un excès.
  const stockRows = useRows<unknown>(
    'my_inventories',
    'city_id, good_id, quantity, reserved',
    'city_id',
  );
  const sheetRows = useRows<unknown>(
    'my_balance_sheet',
    'treasury, escrow, stock_value, unpriced_stocks',
    'house_id',
    { house_id: house.id },
  );
  const treasury =
    sheetRows.rows === null
      ? null
      : (parseBalanceSheet(sheetRows.rows[0] ?? null)?.treasury ?? null);
  const reload = () => Promise.all([offerRows, stockRows, sheetRows].map((read) => read.reload()));
  const [announcement, setAnnouncement] = useState('');
  // Feuille ouverte : le marché au prix affiché ou la négociation, sur une offre.
  const [opened, setOpened] = useState<{ offerId: string; kind: 'trade' | 'negotiate' } | null>(
    null,
  );
  const traded = offers?.find((offer) => offer.id === opened?.offerId) ?? null;
  // L'escale a pris la mer pendant que la feuille était ouverte : le dire, plutôt que la fermer sans un mot.
  const gone = opened !== null && offers !== null && traded === null;
  useEffect(() => {
    if (!gone) return;
    setOpened(null);
    setAnnouncement(t('merchants.gone'));
  }, [gone, t]);
  const announce = async (message: string) => {
    setAnnouncement(message);
    await reload();
    done.current?.focus();
  };
  const loading = offerRows.rows === null && !offerRows.failed;
  const failed = offerRows.failed || (!loading && offers === null);
  const visits = groupVisits(offers ?? []);
  const number = new Intl.NumberFormat(i18n.language);
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });
  const cityIds = [...new Set(visits.map((visit) => visit.cityId))].sort((a, b) =>
    (house.cityNames[a] ?? a).localeCompare(house.cityNames[b] ?? b, i18n.language),
  );

  const OpenSheet = opened?.kind === 'negotiate' ? MerchantNegotiateSheet : MerchantTradeSheet;

  const offerRow = (offer: MerchantOffer) => {
    const exhausted = offer.remaining === 0;
    return (
      <li
        key={offer.id}
        data-offer={offer.id}
        className="flex flex-col gap-3 rounded-lg border border-border-subtle p-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h5 className="flex items-center gap-2 font-semibold">
            <GoodPicture goodId={offer.goodId} className="text-muted-foreground" />
            {t(`goods.${offer.goodId}`, { defaultValue: offer.goodId })}
          </h5>
          <Badge tone={offer.side === 'buy' ? 'info' : 'neutral'}>
            {t(`merchants.offer.${offer.side}`)}
          </Badge>
        </div>
        <dl className="grid gap-x-4 gap-y-1 tabular-nums sm:grid-cols-2">
          <div className="flex flex-wrap justify-between gap-x-4">
            <dt className="text-muted-foreground">{t('merchants.offer.price')}</dt>
            <dd>{t('merchants.offer.perUnit', { price: money(offer.priceOboles) })}</dd>
          </div>
          <div className="flex flex-wrap justify-between gap-x-4">
            <dt className="text-muted-foreground">{t('merchants.offer.remaining')}</dt>
            <dd>
              {exhausted
                ? t('merchants.offer.exhausted')
                : t('merchants.offer.remainingOf', {
                    remaining: number.format(offer.remaining),
                    quantity: number.format(offer.quantity),
                  })}
            </dd>
          </div>
        </dl>
        {!exhausted && (
          <div className="flex flex-wrap gap-2">
            <Button
              icon={
                offer.side === 'buy' ? (
                  <HandCoins aria-hidden="true" />
                ) : (
                  <ShoppingCart aria-hidden="true" />
                )
              }
              aria-haspopup="dialog"
              onClick={() => setOpened({ offerId: offer.id, kind: 'trade' })}
            >
              {t(`merchants.trade.${offer.side === 'buy' ? 'sell' : 'buy'}.open`, {
                good: t(`goods.${offer.goodId}`, { defaultValue: offer.goodId }),
              })}
            </Button>
            <Button
              variant="secondary"
              icon={<MessagesSquare aria-hidden="true" />}
              aria-haspopup="dialog"
              onClick={() => setOpened({ offerId: offer.id, kind: 'negotiate' })}
            >
              {t('merchants.counter.open', {
                good: t(`goods.${offer.goodId}`, { defaultValue: offer.goodId }),
              })}
            </Button>
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-4 [overflow-wrap:anywhere]">
      <ScreenHeader help="merchants" title={t('merchants.title')} />
      <AgoraNav />
      <p className="text-muted-foreground">{t('merchants.intro')}</p>
      {/* Région présente avant son texte : un marché conclu s'annonce ici, la feuille fermée. */}
      <p ref={done} role="status" tabIndex={-1} className={noticeClass('status')}>
        {announcement}
      </p>
      <Card className="flex flex-col gap-4">
        <SectionTitle ref={title} tabIndex={-1} icon={<Store />}>
          {t('merchants.list.title')}
        </SectionTitle>
        {loading && <Loading />}
        {failed && <LoadProblem heading={title} onRetry={reload} />}
        {!loading && !failed && visits.length === 0 && (
          <EmptyState
            compact
            illustration="noEvent"
            title={t('merchants.list.empty')}
            description={t('merchants.list.emptyNext')}
          />
        )}
        {!failed &&
          cityIds.map((cityId) => (
            <section key={cityId} className="flex flex-col gap-3">
              <h3 className="font-semibold">{house.cityNames[cityId] ?? cityId}</h3>
              {visits
                .filter((visit) => visit.cityId === cityId)
                .map((visit) => (
                  <div key={visit.id} data-visit={visit.id} className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                      <h4 className="flex items-center gap-2 font-semibold">
                        <Store aria-hidden="true" className="size-5 text-accent" />
                        {t(`merchants.models.${visit.model}`, {
                          defaultValue: t('merchants.models.unknown'),
                        })}
                      </h4>
                      <p className="text-sm text-muted-foreground">
                        {t('merchants.visit.until', { date: date.format(new Date(visit.endsAt)) })}
                      </p>
                    </div>
                    <ul className="flex flex-col gap-3">{visit.offers.map(offerRow)}</ul>
                  </div>
                ))}
            </section>
          ))}
      </Card>
      {traded && opened && (
        <OpenSheet
          key={`${traded.id}.${opened.kind}`}
          offer={traded}
          cityName={house.cityNames[traded.cityId] ?? traded.cityId}
          free={
            stockRows.rows === null ? null : freeStock(stockRows.rows, traded.cityId, traded.goodId)
          }
          treasury={treasury}
          onClose={() => setOpened(null)}
          onDone={announce}
          onRefused={reload}
        />
      )}
    </div>
  );
}
