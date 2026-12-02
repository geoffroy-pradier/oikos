import { Select } from '@oikos/ui';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BORROWER_SHIP_COLUMNS, parseBorrowerShips, type BorrowerShip } from '../banks';
import { useRows, useShipRules } from '../data';
import { useHouse } from '../house';
import { destinationsFrom, quoteDeparture } from '../ship-rules';
import { LoadProblem, Loading } from './LoadProblem';

/** Garantie d'un prêt maritime choisie par le banquier : un navire de l'emprunteur, le port de la banque, une destination. */
export interface VoyagePick {
  /** L'emprunteur dont le navire a été choisi : un autre emprunteur nommé ensuite ne l'hérite pas. */
  houseId: string;
  shipId: string;
  fromCityId: string;
  toCityId: string;
  /** Le navire, tel que la feuille le nomme : classe et cité de mouillage. */
  ship: string;
}

/** Ligne d'option : cible tactile de 44 px. */
const ROW =
  'flex min-h-11 flex-nowrap items-center gap-x-2 rounded-lg border border-border-subtle bg-surface-raised px-3 py-2.5 ' +
  'transition-colors duration-(--motion-fast) hover:bg-muted';

/**
 * Garantie en voyage d'une offre de prêt (5.4, #1147) : le banquier finance un départ depuis son port. Il choisit un
 * navire de l'emprunteur prêt à en partir (`bank_borrower_ships` : à quai dans la cité de la banque, armé, de commerce,
 * libre de tout conflit ; sa classe, rien de plus), puis une cité qu'une route de la configuration en vigueur relie à ce
 * port, avec la durée du trajet pour sa classe et le risque de perte par temps calme. Le prêt s'accepte au départ du
 * navire sur cette route (`voyage.depart`). La liste est relue chaque minute : un navire choisi qui en sort (parti,
 * désarmé, engagé) efface le choix, ce qui bloque l'envoi.
 */
export function VoyageCollateral(props: {
  borrowerId: string;
  value: VoyagePick | null;
  onChange: (pick: VoyagePick | null) => void;
}) {
  const { borrowerId, value, onChange } = props;
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const title = useRef<HTMLParagraphElement>(null);
  const [gone, setGone] = useState(false);
  const rows = useRows<unknown>('bank_borrower_ships', BORROWER_SHIP_COLUMNS, 'id', {
    house_id: borrowerId,
  });
  const { reload } = rows;
  useEffect(() => {
    const timer = setInterval(() => void reload(), 60_000);
    return () => clearInterval(timer);
  }, [reload]);
  const rules = useShipRules();
  const ships = rows.rows === null ? null : parseBorrowerShips(rows.rows, borrowerId);
  const failed = rows.failed || (rows.rows !== null && ships === null) || rules.failed;
  const number = new Intl.NumberFormat(i18n.language);
  const percent = new Intl.NumberFormat(i18n.language, {
    style: 'percent',
    maximumFractionDigits: 2,
  });
  const slugs = house.citySlugs ?? {};
  const idOf = new Map(Object.entries(slugs).map(([id, slug]) => [slug, id]));
  const city = (id: string) => house.cityNames[id] ?? id;
  // Nom d'un navire : sa classe et son port, numérotée quand l'emprunteur en a plusieurs de la même classe.
  const shipName = (ship: BorrowerShip) => {
    const alike = (ships ?? []).filter((other) => other.classId === ship.classId);
    const name = t(`shipClasses.${ship.classId}`, { defaultValue: ship.classId });
    return t('banks.offer.shipAt', {
      ship:
        alike.length < 2
          ? name
          : t('map.shipNumbered', { ship: name, number: number.format(alike.indexOf(ship) + 1) }),
      city: city(ship.dockedCityId),
    });
  };
  const chosen = ships?.find((ship) => ship.id === value?.shipId) ?? null;
  const stale = value !== null && ships !== null && chosen === null;
  useEffect(() => {
    if (!stale) return;
    setGone(true);
    onChange(null);
  }, [stale, onChange]);
  const fromSlug = chosen ? (slugs[chosen.dockedCityId] ?? '') : '';
  const destinations =
    chosen && rules.rules
      ? destinationsFrom(rules.rules, fromSlug).flatMap(({ slug }) => {
          const cityId = idOf.get(slug);
          const quote = rules.rules && quoteDeparture(rules.rules, chosen.classId, fromSlug, slug);
          return cityId && quote ? [{ cityId, quote }] : [];
        })
      : [];
  const pick = (ship: BorrowerShip, toCityId: string) => {
    setGone(false);
    onChange({
      houseId: borrowerId,
      shipId: ship.id,
      fromCityId: ship.dockedCityId,
      toCityId,
      ship: shipName(ship),
    });
  };

  if (failed)
    return (
      <LoadProblem heading={title} onRetry={() => Promise.all([rows.reload(), rules.reload()])} />
    );
  if (ships === null || rules.rules === null) return <Loading />;
  if (ships.length === 0)
    return <p className="rounded-lg bg-muted p-3 text-sm">{t('banks.offer.noShip')}</p>;
  return (
    <div className="flex flex-col gap-4">
      <p ref={title} tabIndex={-1} className="text-sm text-muted-foreground">
        {t('banks.offer.voyageHint')}
      </p>
      {gone && (
        <p role="status" className="rounded-lg bg-muted p-3 text-sm">
          {t('banks.offer.shipGone')}
        </p>
      )}
      <fieldset className="flex min-w-0 flex-col gap-1.5">
        <legend className="mb-1 font-semibold">{t('banks.offer.ship')}</legend>
        {ships.map((ship) => (
          <label key={ship.id} className={ROW}>
            <input
              type="radio"
              className="size-4 shrink-0 accent-primary"
              name="ship"
              checked={value?.shipId === ship.id}
              onChange={() => pick(ship, '')}
            />
            <span className="min-w-0">{shipName(ship)}</span>
          </label>
        ))}
      </fieldset>
      {chosen && destinations.length === 0 && (
        <p className="rounded-lg bg-muted p-3 text-sm">{t('banks.offer.noRoute')}</p>
      )}
      {chosen && destinations.length > 0 && (
        <Select
          label={t('banks.offer.destination')}
          value={value?.toCityId ?? ''}
          onChange={(event) => pick(chosen, event.target.value)}
        >
          <option value="">{t('banks.offer.chooseDestination')}</option>
          {destinations.map(({ cityId, quote }) => (
            <option key={cityId} value={cityId}>
              {t('banks.offer.destinationOption', {
                city: city(cityId),
                hours: number.format(Math.round((quote.durationSeconds / 3600) * 10) / 10),
                risk: percent.format(quote.lossRiskBps / 10_000),
              })}
            </option>
          ))}
        </Select>
      )}
    </div>
  );
}

/** Une garantie en voyage complète pour l'emprunteur `houseId` : un de ses navires et une destination. */
export const voyageReady = (
  pick: VoyagePick | null,
  houseId: string | undefined,
): pick is VoyagePick => !!pick && pick.houseId === houseId && pick.toCityId !== '';
