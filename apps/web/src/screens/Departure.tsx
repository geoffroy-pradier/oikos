import {
  fairWindSeconds,
  graceToConsume,
  stormDurationSeconds,
  voyageLossRiskBps,
} from '@oikos/sim';
import { Anchor, cn, Stepper } from '@oikos/ui';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { departVoyage } from '../api';
import { useRows } from '../data';
import { parseGraceUses, pendingGraces } from '../graces';
import type { ShipRow } from '../fleet';
import { useHouse } from '../house';
import { OFFER_COLUMNS, parseLoanOffers } from '../banks';
import { formatList } from '../lists';
import { useMoney } from '../money';
import { countedIntent, countedIntentBelow, pendingKeys, sendUnderKey } from '../pending-keys';
import { destinationsFrom, escortCandidates, quoteConvoy, type ShipRules } from '../ship-rules';
import { describeWorldEvent, stormOn, useWorldEvents } from '../world-events';
import { LoadProblem } from './LoadProblem';
import { SummaryLine } from './SummaryLine';
import { dateTimeFormat } from '../game-time';

interface Inventory {
  city_id: string;
  good_id: string;
  quantity: number;
  reserved: number;
}
export type DepartureNotice = { kind: 'status' | 'alert'; text: string };
/** Ligne d'option : cible tactile de 44 px, dans un cadre qui se remplit au survol. */
const ROW =
  'flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 py-1 rounded-lg border border-border-subtle bg-surface-raised px-3 ' +
  'transition-colors duration-(--motion-fast) hover:bg-muted';
const WARNING = 'rounded-lg bg-danger-subtle p-3 font-semibold text-danger';

const GRACE_COLUMNS =
  'id, house_id, grace_id, god_id, effect, magnitude_bps, charis_spent, invoked_at, ready_at, consumed_at';

/**
 * Départ d'un navire à quai (4.6) : une destination, une cargaison prise dans le stock libre de la cité
 * (facultative : sans cargaison, le navire part sur lest), le coût annoncé avant l'envoi. Par étapes, dans la
 * feuille de la fiche : la destination, la cargaison, puis le récapitulatif au coût vu et « Partir ».
 * Escorte (#740, #1152) : les galères de la maison à quai et armées dans la cité se choisissent avec la cargaison ;
 * durée, coût et risque annoncés sont ceux du convoi, comme l'API les comptera.
 */
export function Departure(props: {
  ship: ShipRow & { docked_city_id: string };
  shipName: string;
  rules: ShipRules;
  slugs: ReadonlyMap<string, string>;
  /** Voyages de la maison, par navire : le compte qui rend caduque la clé d'un départ abouti. */
  voyageCounts: ReadonlyMap<string, number> | null;
  onDone: (notice: DepartureNotice) => Promise<unknown>;
  /** Requête en vol : la feuille ne se ferme pas, pour que son issue y soit dite. */
  onBusyChange?: (busy: boolean) => void;
  /** Navires de la maison (`my_ships`), parmi lesquels les galères qui peuvent l'escorter ; absents, aucune escorte. */
  fleet?: readonly ShipRow[];
  /** Nom d'un navire de la maison, comme sur la carte. */
  nameOf?: (ship: ShipRow) => string;
}) {
  const { ship, rules, slugs, voyageCounts } = props;
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const money = useMoney();
  const number = new Intl.NumberFormat(i18n.language);
  const time = dateTimeFormat(i18n.language);
  const percent = (bps: number) =>
    new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 2 }).format(
      bps / 10_000,
    );
  const hours = (seconds: number) => number.format(Math.round((seconds / 3600) * 10) / 10);
  // Secondes retirées par un vent favorable ; arrondies à « 0 h », elles sont dites « quelques minutes au plus ».
  const saved = (seconds: number, key: 'fairWind' | 'sailedWind', god?: string) =>
    t(hours(seconds) === hours(0) ? `departure.${key}Slight` : `departure.${key}`, {
      saved: hours(seconds),
      god: god && t(`gods.${god}`, { defaultValue: god }),
    });
  // Titre de la carte : le foyer y va après un « Réessayer » réussi.
  const title = useRef<HTMLHeadingElement>(null);
  const stock = useRows<Inventory>(
    'my_inventories',
    'city_id, good_id, quantity, reserved',
    'good_id',
    { city_id: ship.docked_city_id },
  );
  const free = (stock.rows ?? [])
    .map((line) => ({ goodId: line.good_id, free: line.quantity - line.reserved }))
    .filter((line) => line.free > 0);
  const idOf = new Map([...slugs].map(([id, slug]) => [slug, id]));
  const fromSlug = slugs.get(ship.docked_city_id) ?? '';
  // Galères d'escorte choisies (#1152) : celles qui ne sont plus à quai ici, armées, sortent du choix.
  const galleys = escortCandidates(rules, ship, props.fleet ?? []);
  // Une galère engagée dans un conflit en cours ne part pas (`SHIP_ENGAGED`, #1327) : elle n'est pas proposée, et nommée.
  const candidates = galleys.filter((galley) => !galley.engaged_conflict_id);
  const held = galleys.filter((galley) => galley.engaged_conflict_id);
  const [escortIds, setEscortIds] = useState<string[]>([]);
  const escorts = candidates.filter((galley) => escortIds.includes(galley.id));
  const convoyClasses: [string, ...string[]] = [
    ship.class_id,
    ...escorts.map((galley) => galley.class_id),
  ];
  const reductionOf = (classId: string) =>
    rules.classes.find((row) => row.id === classId)?.lossRiskReductionBps ?? 0;
  const nameOf = (galley: ShipRow) =>
    props.nameOf?.(galley) ??
    t(`shipClasses.${galley.class_id}`, { defaultValue: galley.class_id });
  // Tempêtes en cours dans le monde de la maison, à l'heure du serveur (7.4, #417) : un départ sur leur route
  // dure plus longtemps, comme l'API le comptera. Tant qu'elles ne sont pas lues, la durée est celle du calme.
  const storms = useWorldEvents({ model: 'storm', city_id: [...slugs.keys()].sort() });
  // Vents favorables en attente de la maison (7.1, #477) : le départ consommera le plus ancien, s'il retire au
  // moins une seconde à la durée allongée par la tempête, comme l'API. Tant qu'ils ne sont pas lus, aucun vent.
  const graces = useRows<unknown>('my_graces', GRACE_COLUMNS, 'invoked_at', {
    house_id: house.id,
    effect: 'fair_wind',
  });
  const uses = graces.rows === null ? null : parseGraceUses(graces.rows, house.id);
  const winds = uses && pendingGraces(uses, 'fair_wind');
  const windsFailed = graces.failed || (graces.rows !== null && uses === null);
  const destinations = destinationsFrom(rules, fromSlug).flatMap(({ slug }) => {
    const cityId = idOf.get(slug);
    const quote = cityId && quoteConvoy(rules, convoyClasses, fromSlug, slug);
    if (!cityId || !quote) return [];
    const storm = stormOn(storms.events ?? [], ship.docked_city_id, cityId);
    const stormy = storm
      ? stormDurationSeconds(quote.durationSeconds, storm.magnitudeBps)
      : quote.durationSeconds;
    const wind = graceToConsume(
      winds ?? [],
      'fair_wind',
      (grace) => fairWindSeconds(stormy, grace.magnitudeBps) < stormy,
    );
    const seconds = wind ? fairWindSeconds(stormy, wind.magnitudeBps) : stormy;
    // Allongée (ou raccourcie), mais égale une fois arrondie : la durée n'est pas annoncée comme changée.
    const longer = hours(stormy) !== hours(quote.durationSeconds);
    const shorter = hours(seconds) !== hours(stormy);
    // Risque de perte fixé au départ (#730), comme l'API : celui de la route, majoré par la tempête en cours, réduit
    // par le meilleur navire du convoi, le navire lui-même compris (#740, #1152). Sans escorte : la réduction du navire.
    const risk = (storming: boolean, escortReductionBps: number) =>
      voyageLossRiskBps({
        routeRiskBps: quote.lossRiskBps,
        stormRiskBps: quote.stormLossRiskBps,
        storm: storming,
        escortReductionBps,
      });
    const lossRiskBps = risk(!!storm, quote.lossRiskReductionBps);
    const calmRiskBps = risk(false, quote.lossRiskReductionBps);
    const bareRiskBps = risk(!!storm, reductionOf(ship.class_id));
    return [
      {
        ...{ cityId, quote, storm, stormy, wind, seconds, longer, shorter },
        ...{ lossRiskBps, calmRiskBps, bareRiskBps },
      },
    ];
  });
  const capacity = rules.classes.find((row) => row.id === ship.class_id)?.capacityUnits ?? 0;
  const [to, setTo] = useState('');
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const cargo = free.flatMap(({ goodId, free: available }) => {
    const quantity = Number(quantities[goodId] ?? '0');
    return Number.isInteger(quantity) && quantity > 0 ? [{ goodId, quantity, available }] : [];
  });
  const loaded = cargo.reduce((sum, line) => sum + line.quantity, 0);
  const overStock = cargo.some((line) => line.quantity > line.available);
  const blocked = loaded > capacity || overStock;
  const chosen = destinations.find((destination) => destination.cityId === to);
  // Prêts maritimes offerts à la maison pour ce navire sur cette route (5.4, #731) : l'offre s'accepte par le départ.
  const loanRows = useRows<unknown>('my_loan_offers', OFFER_COLUMNS, 'created_at', {
    house_id: house.id,
    status: 'open',
    collateral_kind: 'voyage',
    collateral_ship_id: ship.id,
    collateral_city_id: ship.docked_city_id,
    ...(chosen ? { collateral_to_city_id: chosen.cityId } : {}),
  });
  const loanOffers = (chosen && loanRows.rows ? (parseLoanOffers(loanRows.rows) ?? []) : []).filter(
    (offer) => offer.collateral.kind === 'voyage' && offer.collateral.toCityId === chosen?.cityId,
  );
  const [loanId, setLoanId] = useState('');
  const loan = loanOffers.find((offer) => offer.id === loanId) ?? null;

  // Clé d'un départ sans réponse gardée jusqu'à la relecture qui montre un voyage de plus. Portée
  // disjointe de celle des sites (`oikos.pending.<maison>.`), partagée avec le chantier naval.
  const pending = useMemo(
    () => pendingKeys(`ships.${house.id}`, () => window.sessionStorage),
    [house.id],
  );
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  // Refus ou réponse perdue : dit dans la feuille, près de « Partir », qui reste ouvert.
  const [failure, setFailure] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (!voyageCounts || running.current) return;
    pending.settleWhere(countedIntentBelow('depart', (shipId) => voyageCounts.get(shipId) ?? 0));
  }, [pending, voyageCounts]);

  async function depart() {
    const intent = countedIntent(
      'depart',
      ship.id,
      voyageCounts ? (voyageCounts.get(ship.id) ?? 0) : null,
    );
    if (!chosen || intent === null || blocked || running.current) return;
    running.current = true;
    setBusy(true);
    props.onBusyChange?.(true);
    setFailure(null);
    try {
      const input = {
        shipId: ship.id,
        fromCityId: ship.docked_city_id,
        toCityId: chosen.cityId,
        cargo: cargo.map(({ goodId, quantity }) => ({ goodId, quantity })),
        ...(escorts.length > 0 ? { escortShipIds: escorts.map((galley) => galley.id) } : {}),
        expectedCostOboles: chosen.quote.totalOboles,
        ...(loan
          ? {
              bottomryLoan: {
                offerId: loan.id,
                principal: loan.principal,
                rateBps: loan.rateBps,
                termDays: loan.termDays,
              },
            }
          : {}),
      };
      // Sans réponse, la même saisie repart sous la même clé ; un refus (prix changé) : demande neuve au
      // coût relu. Une autre saisie (destination, cargaison ou coût) que l'essai resté sans réponse est
      // une autre demande : sa clé est rendue, jamais l'ancienne entrée envoyée à sa place. Si l'essai a
      // abouti, le navire est en mer et la nouvelle demande est refusée (`SHIP_AT_SEA`) : un seul départ.
      const fresh = () => crypto.randomUUID();
      const waiting = pending.entryFor(intent, fresh, input);
      if (JSON.stringify(waiting.input) !== JSON.stringify(input)) pending.settle(intent);
      const result = await sendUnderKey(
        pending,
        intent,
        fresh,
        input,
        (key, sent) => departVoyage(sent ?? input, house.accessToken, key),
        true,
      );
      if (result.ok) {
        setQuantities({});
        setEscortIds([]);
      } else setFailure(t([`errors.${result.error.code}`, 'errors.INTERNAL']));
      // Relu après toute issue : un refus (stock insuffisant) a pu venir d'un stock changé entre-temps, un
      // départ sans réponse a pu consommer le vent favorable.
      const [, , offers] = await Promise.all([stock.reload(), graces.reload(), loanRows.reload()]);
      // Une offre refusée (fermée, conditions changées) peut avoir disparu ou changé : le choix ne survit pas sans elle.
      if (loanId && offers && !parseLoanOffers(offers)?.some((offer) => offer.id === loanId))
        setLoanId('');
      const wind = result.ok && result.data.fairWind;
      await props.onDone(
        result.ok
          ? {
              kind: 'status',
              text: [
                t(result.replayed ? 'departure.alreadySailed' : 'departure.sailed', {
                  ship: props.shipName,
                  city: house.cityNames[result.data.toCityId] ?? result.data.toCityId,
                  time: time.format(new Date(result.data.arrivesAt)),
                  cost: money(result.data.costOboles),
                }),
                ...(result.data.escorts?.length
                  ? [t('departure.sailedEscorts', { count: result.data.escorts.length })]
                  : []),
                ...(wind ? [saved(wind.savedSeconds, 'sailedWind')] : []),
                ...(result.data.bottomryLoan
                  ? [
                      t('departure.loan.sailed', {
                        principal: money(result.data.bottomryLoan.principal),
                        total: money(result.data.bottomryLoan.outstanding),
                        date: time.format(new Date(result.data.bottomryLoan.dueAt)),
                      }),
                    ]
                  : []),
                // Le risque réellement fixé au départ (#730) ; nul, il n'est pas dit.
                ...(result.data.lossRiskBps
                  ? [t('departure.sailedRisk', { risk: percent(result.data.lossRiskBps) })]
                  : []),
              ].join(' '),
            }
          : { kind: 'alert', text: t([`errors.${result.error.code}`, 'errors.INTERNAL']) },
      );
    } finally {
      running.current = false;
      setBusy(false);
      props.onBusyChange?.(false);
    }
  }

  const heading = (
    <h3 ref={title} tabIndex={-1} className="text-base font-semibold">
      <Anchor aria-hidden="true" className="mr-2 inline size-5 align-[-0.15em] text-accent" />
      {t('departure.title')}
    </h3>
  );
  // Le navire lui-même est engagé : l'API refuserait son départ, le formulaire n'est pas proposé.
  if (ship.engaged_conflict_id)
    return (
      <>
        {heading}
        <p role="status">{t('departure.engagedShip', { ship: props.shipName })}</p>
      </>
    );
  if (destinations.length === 0)
    return (
      <>
        {heading}
        <p>{t('departure.noDestination')}</p>
      </>
    );
  const destinationStep = (
    <fieldset className="flex min-w-0 flex-col gap-1.5">
      <legend className="sr-only">{t('departure.destination')}</legend>
      {destinations.map(({ cityId, quote, longer, shorter, stormy, seconds }) => {
        const sentence = t(`departure.option${longer ? 'Storm' : ''}${shorter ? 'Wind' : ''}`, {
          city: house.cityNames[cityId] ?? cityId,
          hours: hours(seconds),
          stormy: hours(stormy),
          calm: hours(quote.durationSeconds),
          cost: money(quote.totalOboles),
        });
        return (
          <label key={cityId} className={cn(ROW, 'flex-nowrap items-start py-2.5')}>
            <input
              type="radio"
              className="mt-1 size-4 shrink-0 accent-primary"
              name="destination"
              value={cityId}
              checked={to === cityId}
              onChange={() => setTo(cityId)}
            />
            {longer || shorter ? (
              <span className="min-w-0">{sentence}</span>
            ) : (
              // Par temps ordinaire, une ligne (#869) : la cité, puis la durée et le coût ; la phrase entière
              // reste le nom de l'option.
              <span className="flex min-w-0 flex-1 items-baseline justify-between gap-3">
                <span className="sr-only">{sentence}</span>
                <span aria-hidden="true" className="truncate font-medium">
                  {house.cityNames[cityId] ?? cityId}
                </span>
                <span
                  aria-hidden="true"
                  className="shrink-0 text-sm text-muted-foreground tabular-nums"
                >
                  {t('departure.optionLine', {
                    hours: hours(seconds),
                    cost: money(quote.totalOboles),
                  })}
                </span>
              </span>
            )}
          </label>
        );
      })}
    </fieldset>
  );
  const cargoStep = (
    <div className="flex flex-col gap-3">
      <fieldset className="flex min-w-0 flex-col gap-1.5">
        <legend className="mb-1 font-semibold">
          {t('departure.cargo', {
            loaded: number.format(loaded),
            capacity: number.format(capacity),
          })}
        </legend>
        {free.length === 0 && <p className="text-muted-foreground">{t('departure.noStock')}</p>}
        {free.map(({ goodId, free: available }) => (
          <label key={goodId} className={ROW}>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={available}
              step={1}
              className="min-h-9 w-24 max-w-full rounded-md border border-border bg-surface-raised px-2 tabular-nums"
              value={quantities[goodId] ?? ''}
              onChange={(event) =>
                setQuantities((before) => ({ ...before, [goodId]: event.target.value }))
              }
            />
            {t('departure.good', {
              good: t(`goods.${goodId}`, { defaultValue: goodId }),
              free: number.format(available),
            })}
          </label>
        ))}
      </fieldset>
      {loaded > capacity && (
        <p role="alert" className={WARNING}>
          {t('errors.CARGO_OVER_CAPACITY')}
        </p>
      )}
      {overStock && (
        <p role="alert" className={WARNING}>
          {t('departure.overStock')}
        </p>
      )}
      {candidates.length > 0 && (
        <fieldset className="flex min-w-0 flex-col gap-1.5">
          <legend className="mb-1 font-semibold">{t('departure.escort.legend')}</legend>
          <p className="text-sm text-muted-foreground">{t('departure.escort.hint')}</p>
          {candidates.map((galley) => (
            <label key={galley.id} className={cn(ROW, 'flex-nowrap py-2.5')}>
              <input
                type="checkbox"
                className="size-4 shrink-0 accent-primary"
                checked={escortIds.includes(galley.id)}
                onChange={(event) => {
                  const { checked } = event.target;
                  setEscortIds((before) =>
                    checked ? [...before, galley.id] : before.filter((id) => id !== galley.id),
                  );
                }}
              />
              <span className="min-w-0">
                {t('departure.escort.option', {
                  ship: nameOf(galley),
                  reduction: percent(reductionOf(galley.class_id)),
                })}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {held.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {t('departure.escort.engaged', {
            count: held.length,
            ships: formatList(i18n.language, held.map(nameOf)),
          })}
        </p>
      )}
    </div>
  );
  const recapStep = (
    <div className="flex flex-col gap-3">
      {chosen && (
        <p className="font-semibold">
          {t(cargo.length === 0 ? 'departure.summaryBallast' : 'departure.summary', {
            city: house.cityNames[chosen.cityId] ?? chosen.cityId,
            hours: hours(chosen.seconds),
            cargo: formatList(
              i18n.language,
              cargo.map(({ goodId, quantity }) =>
                t('home.stack', {
                  quantity: number.format(quantity),
                  good: t(`goods.${goodId}`, { defaultValue: goodId }),
                }),
              ),
            ),
          })}
        </p>
      )}
      {chosen && escorts.length > 0 && (
        <p>
          {t('departure.summaryEscorts', {
            ships: formatList(i18n.language, escorts.map(nameOf)),
          })}
        </p>
      )}
      {chosen?.storm && (
        <p>{describeWorldEvent(chosen.storm, t, i18n.language, house.cityNames)}</p>
      )}
      {chosen?.wind && (
        <p>{saved(chosen.stormy - chosen.seconds, 'fairWind', chosen.wind.godId)}</p>
      )}
      {/* Risque nul (configuration initiale) : rien n'est annoncé, l'écran reste celui d'avant #730. Une escorte qui
          le réduit dit aussi le risque sans elle (#1152). */}
      {chosen && escorts.length > 0 && chosen.bareRiskBps > chosen.lossRiskBps ? (
        <p>
          {t('departure.lossRiskEscorted', {
            risk: percent(chosen.lossRiskBps),
            bare: percent(chosen.bareRiskBps),
          })}
        </p>
      ) : (
        chosen &&
        chosen.lossRiskBps > 0 && (
          <p>
            {t(
              chosen.lossRiskBps > chosen.calmRiskBps
                ? 'departure.lossRiskStorm'
                : 'departure.lossRisk',
              { risk: percent(chosen.lossRiskBps), calm: percent(chosen.calmRiskBps) },
            )}
          </p>
        )
      )}
      {chosen && (
        <p className="rounded-lg bg-aegean-subtle p-3">
          {t('departure.cost', {
            total: money(chosen.quote.totalOboles),
            provisions: money(chosen.quote.provisionsOboles),
            dues: money(chosen.quote.portDuesOboles),
          })}
        </p>
      )}
      {chosen && loanOffers.length > 0 && (
        <fieldset className="flex min-w-0 flex-col gap-1.5">
          <legend className="mb-1 font-semibold">{t('departure.loan.legend')}</legend>
          <p className="text-sm text-muted-foreground">{t('departure.loan.hint')}</p>
          <label className={cn(ROW, 'flex-nowrap py-2.5')}>
            <input
              type="radio"
              className="size-4 shrink-0 accent-primary"
              name="loan"
              checked={!loan}
              onChange={() => setLoanId('')}
            />
            {t('departure.loan.none')}
          </label>
          {loanOffers.map((offer) => (
            <label key={offer.id} className={cn(ROW, 'flex-nowrap items-start py-2.5')}>
              <input
                type="radio"
                className="mt-1 size-4 shrink-0 accent-primary"
                name="loan"
                checked={loanId === offer.id}
                onChange={() => setLoanId(offer.id)}
              />
              <span className="min-w-0">
                {t('departure.loan.option', {
                  bank: offer.bankName,
                  principal: money(offer.principal),
                  rate: percent(offer.rateBps),
                  interest: money(offer.interest),
                })}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {chosen && loan && (
        <dl className="divide-y divide-border-subtle rounded-lg border border-border-subtle px-3 tabular-nums">
          <SummaryLine term={t('departure.loan.principal')} text={money(loan.principal)} />
          <SummaryLine term={t('departure.loan.premium')} text={money(loan.interest)} />
          <SummaryLine
            term={t('departure.loan.total')}
            text={money(loan.principal + loan.interest)}
            strong
          />
          <SummaryLine
            term={t('departure.loan.due')}
            text={t('departure.loan.dueIn', { count: loan.termDays })}
          />
        </dl>
      )}
      {loan && <p className="text-sm text-muted-foreground">{t('departure.loan.note')}</p>}
      {failure && (
        <p role="alert" className={WARNING}>
          {failure}
        </p>
      )}
    </div>
  );
  return (
    <div className="flex flex-col gap-3">
      {heading}
      {/* Région toujours présente : la durée est provisoire tant que les tempêtes et les vents se lisent. */}
      <p role="status" className="empty:sr-only">
        {[
          storms.events === null && !storms.failed && t('departure.stormsLoading'),
          uses === null && !windsFailed && t('departure.windsLoading'),
        ]
          .filter(Boolean)
          .join(' ')}
      </p>
      {storms.failed && <p>{t('departure.stormsUnknown')}</p>}
      {windsFailed && <p>{t('departure.windsUnknown')}</p>}
      {(storms.failed || windsFailed) && (
        <LoadProblem
          heading={title}
          onRetry={() =>
            Promise.all([storms.failed && storms.reload(), windsFailed && graces.reload()])
          }
        />
      )}
      <Stepper
        steps={[
          {
            id: 'destination',
            title: t('departure.destination'),
            content: destinationStep,
            valid: !!chosen,
          },
          {
            id: 'cargo',
            title: t(galleys.length > 0 ? 'departure.stepCargoEscort' : 'departure.stepCargo'),
            content: cargoStep,
            valid: !blocked,
          },
          {
            id: 'recap',
            title: t('departure.stepRecap'),
            content: recapStep,
            valid: !!chosen && !blocked && !!voyageCounts,
          },
        ]}
        onConfirm={() => void depart()}
        confirming={busy}
        labels={{
          progress: t('departure.steps'),
          back: t('departure.back'),
          next: t('departure.next'),
          confirm: chosen
            ? t('departure.submit', {
                city: house.cityNames[chosen.cityId] ?? chosen.cityId,
                cost: money(chosen.quote.totalOboles),
              })
            : t('departure.choose'),
          stepOf: (current, total) =>
            t('departure.stepOf', { current: number.format(current), total: number.format(total) }),
        }}
      />
    </div>
  );
}
