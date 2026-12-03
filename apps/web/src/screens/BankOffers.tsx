import { Button, EmptyState, StatusRegion, X } from '@oikos/ui';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { withdrawLoanOffer } from '../api';
import { BANK_OFFER_COLUMNS, parseBankOffers } from '../banks';
import { useCitedHouses } from '../cited-houses';
import { useCommandRun } from '../command-run';
import { useRows } from '../data';
import { useHouse } from '../house';
import { useMoney } from '../money';
import { useCollateralText } from './LoanOffers';
import { LoadProblem, Loading } from './LoadProblem';

/**
 * Offres de prêt ouvertes de la banque de la maison (5.4, 10) : l'emprunteur nommé, les conditions, la garantie, et le
 * retrait d'une offre encore ouverte (`bank.withdrawOffer`), qui ne bouge ni monnaie ni garantie. Une offre déjà
 * acceptée ou retirée est refusée (`OFFER_CLOSED`) et la liste se relit.
 */
export function BankOffers(props: { onDone: (message: string) => Promise<unknown> }) {
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const money = useMoney();
  const title = useRef<HTMLHeadingElement>(null);
  const rows = useRows<unknown>('my_bank_loan_offers', BANK_OFFER_COLUMNS, 'created_at', {
    status: 'open',
  });
  const offers = rows.rows === null ? null : parseBankOffers(rows.rows);
  const failed = rows.failed || (rows.rows !== null && offers === null);
  const houses = useCitedHouses(offers?.map((offer) => offer.borrowerId) ?? null);
  const collateralText = useCollateralText('borrower', offers);
  const { run, busy, refusal } = useCommandRun('banks.withdrawOffer.errors');
  const percent = new Intl.NumberFormat(i18n.language, {
    style: 'percent',
    maximumFractionDigits: 2,
  });

  async function withdraw(offerId: string, borrower: string) {
    const input = { offerId };
    const result = await run(input, (key) => withdrawLoanOffer(input, house.accessToken, key));
    if (!result) return;
    await rows.reload();
    if (result.ok) await props.onDone(t('banks.withdrawOffer.done', { house: borrower }));
  }

  return (
    <div className="flex flex-col gap-3">
      <h3 ref={title} tabIndex={-1} className="font-semibold">
        {t('banks.bankOffers.title')}
      </h3>
      {rows.rows === null && !failed && <Loading />}
      {failed && <LoadProblem heading={title} onRetry={rows.reload} />}
      {offers?.length === 0 && (
        <EmptyState
          compact
          illustration="noEvent"
          title={t('banks.bankOffers.empty')}
          description={t('banks.bankOffers.emptyNext')}
        />
      )}
      {offers && offers.length > 0 && (
        <ul className="flex flex-col gap-3">
          {offers.map((offer) => {
            const borrower =
              houses.names?.get(offer.borrowerId) ?? t('banks.bankOffers.unknownHouse');
            return (
              <li
                key={offer.id}
                data-bank-offer={offer.id}
                className="flex flex-col gap-2 rounded-xl border border-border-subtle p-3"
              >
                <p className="font-semibold">{t('banks.bankOffers.to', { house: borrower })}</p>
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
                <Button
                  className="self-start"
                  variant="secondary"
                  icon={<X aria-hidden="true" />}
                  disabled={busy}
                  onClick={() => void withdraw(offer.id, borrower)}
                >
                  {t('banks.withdrawOffer.open', { house: borrower })}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <StatusRegion role="alert" tone="danger">
        {refusal}
      </StatusRegion>
    </div>
  );
}
