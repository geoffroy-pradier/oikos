import { Badge, Card, EmptyState, ScrollText } from '@oikos/ui';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { OFFER_COLUMNS, parseLoanOffers, type LoanOffer } from '../banks';
import { useRows } from '../data';
import { useHouse } from '../house';
import { useMoney } from '../money';
import { parseMyProperties } from '../property';
import { LoadProblem, Loading } from './LoadProblem';
import { SectionTitle } from './SectionTitle';

/** Garantie d'une offre, en une phrase : le stock bloqué, le logement, ou le navire d'un prêt maritime sur sa route. */
export function useCollateralText() {
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const properties = useRows<unknown>(
    'my_properties',
    'id, city_id, size_id, lot, condition, upkeep_unpaid_since',
    'lot',
    { house_id: house.id },
  );
  const owned = properties.rows === null ? [] : (parseMyProperties(properties.rows) ?? []);
  const city = (id: string) => house.cityNames[id] ?? id;
  return (offer: LoanOffer) => {
    const c = offer.collateral;
    if (c.kind === 'stock')
      return t('banks.offers.collateral.stock', {
        quantity: new Intl.NumberFormat(i18n.language).format(c.quantity),
        good: t(`goods.${c.goodId}`, { defaultValue: c.goodId }),
        city: city(c.cityId),
      });
    if (c.kind === 'voyage')
      return t('banks.offers.collateral.voyage', {
        from: city(c.fromCityId),
        to: city(c.toCityId),
      });
    const property = owned.find((row) => row.id === c.propertyId);
    return property
      ? t('banks.offers.collateral.property', {
          home: t('property.describe', {
            size: t(`propertySizes.${property.sizeId}`, { defaultValue: property.sizeId }),
            lot: new Intl.NumberFormat(i18n.language).format(property.lot),
            city: city(property.cityId),
          }),
        })
      : t('banks.offers.collateral.unknownProperty');
  };
}

/**
 * Offres de prêt reçues par la maison (5.4, 10) : la banque, le principal, le taux, la durée, l'intérêt fixé et la
 * garantie. Un prêt maritime s'accepte au départ du navire (`ACCEPTED_AT_DEPARTURE`).
 */
export function LoanOffers() {
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const money = useMoney();
  const title = useRef<HTMLHeadingElement>(null);
  const rows = useRows<unknown>('my_loan_offers', OFFER_COLUMNS, 'created_at', {
    house_id: house.id,
    status: 'open',
  });
  const collateralText = useCollateralText();
  const offers = rows.rows === null ? null : parseLoanOffers(rows.rows);
  const failed = rows.failed || (rows.rows !== null && offers === null);
  const percent = new Intl.NumberFormat(i18n.language, {
    style: 'percent',
    maximumFractionDigits: 2,
  });
  return (
    <Card className="flex flex-col gap-4">
      <SectionTitle ref={title} tabIndex={-1} icon={<ScrollText />}>
        {t('banks.offers.section')}
      </SectionTitle>
      {rows.rows === null && !failed && <Loading />}
      {failed && <LoadProblem heading={title} onRetry={rows.reload} />}
      {offers?.length === 0 && (
        <EmptyState compact illustration="noEvent" title={t('banks.offers.empty')} />
      )}
      {offers && offers.length > 0 && (
        <ul className="flex flex-col gap-3">
          {offers.map((offer) => (
            <li
              key={offer.id}
              data-offer={offer.id}
              className="flex flex-col gap-2 rounded-xl border border-border-subtle p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">
                  {t('banks.offers.from', {
                    bank: offer.bankName,
                    city: house.cityNames[offer.bankCityId] ?? offer.bankCityId,
                  })}
                </h3>
                {offer.collateral.kind === 'voyage' && (
                  <Badge tone="info">{t('banks.offers.maritime')}</Badge>
                )}
              </div>
              <p className="tabular-nums">
                {t('banks.offers.terms', {
                  principal: money(offer.principal),
                  rate: percent.format(offer.rateBps / 10_000),
                  term: t('banks.offers.days', { count: offer.termDays }),
                  interest: money(offer.interest),
                })}
              </p>
              <p className="text-sm text-muted-foreground">
                {t('banks.offers.guarantee', { collateral: collateralText(offer) })}
              </p>
              {offer.collateral.kind === 'voyage' ? (
                <p className="rounded-lg bg-muted p-3 text-sm">{t('banks.offers.atDeparture')}</p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
