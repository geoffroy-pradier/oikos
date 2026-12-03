import {
  Badge,
  Button,
  Card,
  Coins,
  EmptyState,
  HandCoins,
  ScrollText,
  Sheet,
  StatusRegion,
} from '@oikos/ui';
import { Link } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { acceptLoanOffer } from '../api';
import { OFFER_COLUMNS, parseLoanOffers, type LoanOffer, type OfferCollateral } from '../banks';
import { useCommandRun } from '../command-run';
import { useRows } from '../data';
import { useHouse } from '../house';
import { useMoney } from '../money';
import { PARK_HOME_COLUMNS, parseMyProperties, parseParkHomes } from '../property';
import { LoadProblem, Loading } from './LoadProblem';
import { useHomeName } from './PropertyCollateral';
import { SectionTitle } from './SectionTitle';
import { SummaryLine } from './SummaryLine';

/**
 * Garantie d'une offre, en une phrase : le stock bloqué, le logement, ou le navire d'un prêt maritime sur sa route. Le
 * logement se nomme par le parc public (`city_properties`, #1173) : l'emprunteur lit s'il est à lui, le banquier non.
 */
export function useCollateralText(
  owner: 'me' | 'borrower',
  offers: readonly { collateral: OfferCollateral }[] | null,
) {
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const homeName = useHomeName();
  const properties = useRows<unknown>(
    'my_properties',
    'id, city_id, size_id, lot, condition, upkeep_unpaid_since',
    'lot',
    // Le banquier ne lit pas les logements de l'emprunteur : rien à lire pour lui.
    owner === 'me' ? { house_id: house.id } : null,
  );
  const owned = properties.rows === null ? null : (parseMyProperties(properties.rows) ?? []);
  const ids = (offers ?? []).flatMap(({ collateral: c }) =>
    c.kind === 'property' ? [c.propertyId] : [],
  );
  const park = useRows<unknown>(
    'city_properties',
    PARK_HOME_COLUMNS,
    'lot',
    ids.length > 0 ? { id: [...new Set(ids)].sort() } : null,
  );
  const homes = park.rows === null ? [] : (parseParkHomes(park.rows) ?? []);
  const city = (id: string) => house.cityNames[id] ?? id;
  return (offer: { collateral: OfferCollateral }) => {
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
    const home = homes.find((row) => row.id === c.propertyId);
    if (owner === 'borrower')
      return home ? homeName(home) : t('banks.offers.collateral.borrowerProperty');
    const mine = owned?.find((row) => row.id === c.propertyId);
    if (mine) return t('banks.offers.collateral.property', { home: homeName(mine) });
    // Un logement qui n'est pas à la maison : l'acceptation sera refusée (`COLLATERAL_NOT_FREE`).
    return home && owned
      ? t('banks.offers.collateral.notYours', { home: homeName(home) })
      : t('banks.offers.collateral.unknownProperty');
  };
}

/**
 * Feuille d'acceptation d'une offre de prêt (5.4, ADR 0011) : le récapitulatif chiffré, dont la confirmation envoie les
 * conditions vues. D'autres conditions (`TERMS_CHANGED`), une offre fermée, une réserve de la banque à sec ou une
 * garantie plus libre sont dites dans la feuille, qui reste ouverte, et l'écran relit.
 */
function AcceptSheet(props: {
  offer: LoanOffer;
  collateral: string;
  onClose: () => void;
  onDone: (message: string) => Promise<unknown>;
  onRefused: () => Promise<unknown>;
}) {
  const { offer } = props;
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const money = useMoney();
  const { run, busy, refusal } = useCommandRun('banks.offerErrors');
  const percent = new Intl.NumberFormat(i18n.language, {
    style: 'percent',
    maximumFractionDigits: 2,
  });
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });

  async function accept() {
    if (offer.collateral.kind === 'voyage') return;
    const input = {
      offerId: offer.id,
      principal: offer.principal,
      rateBps: offer.rateBps,
      termDays: offer.termDays,
      collateral: offer.collateral,
    };
    const result = await run(input, (key) => acceptLoanOffer(input, house.accessToken, key));
    if (!result) return;
    if (result.ok) {
      props.onClose();
      await props.onDone(
        t('banks.offers.done', {
          principal: money(result.data.principal),
          total: money(result.data.outstanding),
          date: date.format(Date.parse(result.data.dueAt)),
        }),
      );
    } else await props.onRefused();
  }

  return (
    <Sheet
      open
      onClose={() => !busy && props.onClose()}
      title={t('banks.offers.title')}
      description={offer.bankName}
      closeLabel={t('shell.close')}
      closeDisabled={busy}
    >
      <div className="flex flex-col gap-3">
        <p className="font-medium">{t('banks.offers.recap', { bank: offer.bankName })}</p>
        <dl className="divide-y divide-border-subtle rounded-lg border border-border-subtle px-3 tabular-nums">
          <SummaryLine term={t('banks.offers.principal')} text={money(offer.principal)} />
          <SummaryLine
            term={t('banks.offers.rate')}
            text={t('banks.perYear', { rate: percent.format(offer.rateBps / 10_000) })}
          />
          <SummaryLine
            term={t('banks.offers.term')}
            text={t('banks.offers.days', { count: offer.termDays })}
          />
          <SummaryLine term={t('banks.offers.interest')} text={money(offer.interest)} />
          <SummaryLine
            term={t('banks.offers.total')}
            text={money(offer.principal + offer.interest)}
            strong
          />
          <SummaryLine term={t('banks.offers.collateralLabel')} text={props.collateral} />
        </dl>
        <p className="text-sm text-muted-foreground">{t('banks.offers.note')}</p>
        <StatusRegion role="alert" tone="danger">
          {refusal}
        </StatusRegion>
        <Button
          className="self-start"
          icon={<HandCoins aria-hidden="true" />}
          disabled={busy}
          onClick={() => void accept()}
        >
          {t('banks.offers.confirm', { principal: money(offer.principal) })}
        </Button>
      </div>
    </Sheet>
  );
}

/**
 * Offres de prêt reçues par la maison (5.4, 10) : la banque, le principal, le taux, la durée, l'intérêt fixé et la
 * garantie, et « Accepter » au montant vu. Un prêt maritime s'accepte au départ du navire (`ACCEPTED_AT_DEPARTURE`).
 */
export function LoanOffers(props: { onDone: (message: string) => Promise<unknown> }) {
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const money = useMoney();
  const title = useRef<HTMLHeadingElement>(null);
  const rows = useRows<unknown>('my_loan_offers', OFFER_COLUMNS, 'created_at', {
    house_id: house.id,
    status: 'open',
  });
  const offers = rows.rows === null ? null : parseLoanOffers(rows.rows);
  const collateralText = useCollateralText('me', offers);
  const failed = rows.failed || (rows.rows !== null && offers === null);
  // L'offre est gardée telle qu'elle a été vue : relue sans elle (retirée, déjà acceptée), la feuille reste ouverte et
  // dit le refus au lieu de disparaître.
  const [chosen, setChosen] = useState<LoanOffer | null>(null);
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
        <EmptyState
          compact
          illustration="noEvent"
          title={t('banks.offers.empty')}
          description={t('banks.offers.emptyNext')}
          action={
            <Link
              to="/finances"
              className="font-semibold text-primary underline underline-offset-4"
            >
              {t('banks.offers.goFinances')}
            </Link>
          }
        />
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
              ) : (
                <Button
                  className="self-start"
                  icon={<Coins aria-hidden="true" />}
                  aria-haspopup="dialog"
                  onClick={() => setChosen(offer)}
                >
                  {t('banks.offers.open', { bank: offer.bankName })}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {chosen && (
        <AcceptSheet
          key={chosen.id}
          offer={chosen}
          collateral={collateralText(chosen)}
          onClose={() => setChosen(null)}
          onDone={async (message) => {
            await rows.reload();
            await props.onDone(message);
          }}
          onRefused={rows.reload}
        />
      )}
    </Card>
  );
}
