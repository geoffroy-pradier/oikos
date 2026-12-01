import { NumberField, Sheet, StatusRegion, Stepper } from '@oikos/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { tradeWithMerchant } from '../api';
import { useCommandRun } from '../command-run';
import { useHouse } from '../house';
import { marketTotal, tradeLimit, type MerchantOffer } from '../merchants';
import { useMoney } from '../money';
import { useStepperLabels } from '../stepper-labels';
import { SummaryLine } from './SummaryLine';

/**
 * Feuille d'un marché au prix affiché (8.1, ADR 0011), en deux étapes : la quantité (boutons ± et raccourcis, bornée par
 * le reste de l'offre et par le stock libre ou la trésorerie), puis le récapitulatif chiffré dont la confirmation envoie
 * le prix affiché vu. Un prix changé (`PRICE_CHANGED`), un reste épuisé ou une escale finie est dit dans la feuille,
 * qui reste ouverte, et l'écran relit.
 */
export function MerchantTradeSheet(props: {
  offer: MerchantOffer;
  cityName: string;
  /** Stock libre de la maison dans la cité de l'escale ; `null` tant qu'il n'est pas lu : l'API refuse un excès. */
  free: number | null;
  /** Trésorerie en oboles ; `null` tant qu'elle n'est pas lue. */
  treasury: number | null;
  onClose: () => void;
  onDone: (message: string) => Promise<unknown>;
  onRefused: () => Promise<unknown>;
}) {
  const { offer, cityName, free, treasury } = props;
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const money = useMoney();
  const steps = useStepperLabels();
  const number = new Intl.NumberFormat(i18n.language);
  const { run, busy, refusal, clearRefusal } = useCommandRun('merchants.errors');
  const [typed, setTyped] = useState<number | null>(null);
  // Le marchand achète : la maison vend ; il vend : la maison achète.
  const selling = offer.side === 'buy';
  const key = selling ? 'sell' : 'buy';
  const good = t(`goods.${offer.goodId}`, { defaultValue: offer.goodId });
  const merchant = t(`merchants.models.${offer.model}`, {
    defaultValue: t('merchants.models.unknown'),
  });
  const limit = tradeLimit(offer, offer.priceOboles, free, treasury);
  const quantity = typed ?? 0;
  const total = marketTotal(offer.priceOboles, quantity) ?? 0;
  const valid = Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= limit;

  async function send() {
    if (!valid) return;
    // L'intention est l'entrée entière, prix vu compris : un autre prix est une autre intention, sous une autre clé.
    const input = { offerId: offer.id, quantity, expectedPriceOboles: offer.priceOboles };
    const result = await run(input, (idempotency) =>
      tradeWithMerchant(input, house.accessToken, idempotency),
    );
    if (!result) return;
    if (result.ok) {
      props.onClose();
      await props.onDone(
        t(`merchants.trade.${key}.done`, {
          quantity: number.format(quantity),
          good,
          amount: money(result.data.oboles),
          merchant,
        }),
      );
    } else await props.onRefused();
  }

  const quantityStep = (
    <div className="flex flex-col gap-4">
      <dl className="divide-y divide-border-subtle rounded-lg border border-border-subtle px-3 tabular-nums">
        <SummaryLine
          term={t('merchants.offer.price')}
          text={t('merchants.offer.perUnit', { price: money(offer.priceOboles) })}
        />
        <SummaryLine term={t('merchants.offer.remaining')} text={number.format(offer.remaining)} />
        {selling && free !== null && (
          <SummaryLine
            term={t('merchants.trade.free', { city: cityName })}
            text={number.format(free)}
          />
        )}
        {!selling && treasury !== null && (
          <SummaryLine term={t('merchants.trade.treasury')} text={money(treasury)} />
        )}
      </dl>
      {limit > 0 ? (
        <NumberField
          label={t(`merchants.trade.${key}.quantity`)}
          hint={t('merchants.trade.quantityHint', { max: number.format(limit) })}
          locale={i18n.language}
          min={1}
          max={limit}
          labels={{
            decrement: t('controls.decrement'),
            increment: t('controls.increment'),
            all: t('controls.all'),
            shortcuts: t('controls.shortcuts'),
          }}
          value={typed}
          onValueChange={(next) => {
            setTyped(next);
            clearRefusal();
          }}
        />
      ) : (
        <p className="rounded-lg bg-muted p-3 text-sm">
          {offer.remaining === 0
            ? t('merchants.offer.exhausted')
            : t(`merchants.trade.${key}.none`, { city: cityName, good })}
        </p>
      )}
      <StatusRegion role="alert" tone="danger">
        {limit > 0 &&
          typed !== null &&
          !valid &&
          t('merchants.trade.outOfBounds', { max: number.format(limit) })}
      </StatusRegion>
    </div>
  );
  const recapStep = (
    <div className="flex flex-col gap-3">
      {valid && (
        <>
          <p className="font-medium">
            {t(`merchants.trade.${key}.recap`, {
              quantity: number.format(quantity),
              good,
              merchant,
            })}
          </p>
          <dl className="divide-y divide-border-subtle rounded-lg border border-border-subtle px-3 tabular-nums">
            <SummaryLine
              term={t('merchants.offer.price')}
              text={t('merchants.offer.perUnit', { price: money(offer.priceOboles) })}
            />
            <SummaryLine term={t(`merchants.trade.${key}.total`)} text={money(total)} strong />
            {selling && free !== null && (
              <SummaryLine
                term={t('merchants.trade.freeAfter', { city: cityName })}
                text={number.format(free - quantity)}
              />
            )}
            {treasury !== null && (
              <SummaryLine
                term={t('merchants.trade.treasuryAfter')}
                text={money(selling ? treasury + total : treasury - total)}
              />
            )}
          </dl>
          <p className="text-sm text-muted-foreground">{t('merchants.trade.note')}</p>
        </>
      )}
      <StatusRegion role="alert" tone="danger">
        {refusal}
      </StatusRegion>
    </div>
  );
  return (
    <Sheet
      open
      onClose={() => !busy && props.onClose()}
      title={t(`merchants.trade.${key}.title`)}
      description={t('merchants.trade.where', { merchant, city: cityName })}
      closeLabel={t('shell.close')}
      closeDisabled={busy}
    >
      <Stepper
        confirming={busy}
        onConfirm={() => void send()}
        labels={{
          ...steps,
          confirm: t(`merchants.trade.${key}.confirm`, { amount: money(valid ? total : 0) }),
        }}
        steps={[
          {
            id: 'quantity',
            title: t('merchants.trade.stepQuantity'),
            content: quantityStep,
            valid,
          },
          { id: 'recap', title: t('merchants.trade.stepRecap'), content: recapStep },
        ]}
      />
    </Sheet>
  );
}
