import { Coins, NumberField, Ship, Sheet, StatusRegion, Stepper, Wheat } from '@oikos/ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { contributeToConflict } from '../api';
import { outcomeKnown } from '../pending-keys';
import {
  contributionInput,
  eligibleGalleys,
  quoteContribution,
  type ConflictRules,
} from '../conflicts';
import { useRows, useShipRules } from '../data';
import { useShipName, type ShipRow } from '../fleet';
import { useHouse } from '../house';
import { useMoney } from '../money';
import { useStepperLabels } from '../stepper-labels';
import { LoadProblem, Loading } from './LoadProblem';

/** Saisie vide : rien de versé ; sinon ce qui est tapé (`NaN` : illisible). */
const amount = (typed: number | null | undefined) => (typed == null ? 0 : typed);
/** Une saisie valable : un entier positif ou nul, dans la borne (sinon `NumberField` dit pourquoi). */
const within = (value: number, max: number) =>
  Number.isInteger(value) && value >= 0 && value <= max;
const CHOICE =
  'flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-border-subtle px-3 py-2 transition-colors duration-(--motion-fast) hover:bg-muted has-[:checked]:border-primary has-[:checked]:bg-primary-subtle';

/**
 * Feuille de contribution à un conflit en cours (6.5, ADR 0011), en quatre étapes : monnaie, vivres, galères, puis le
 * récapitulatif chiffré dont la confirmation envoie la valeur vue. Les bornes viennent de la trésorerie de la maison, de
 * son stock libre dans sa cité, de ses galères à quai et des règles publiques (`conflict_rules`, `ship_rules`) : aucune
 * constante. L'API refuse une valeur qui a changé (`VALUE_CHANGED`) : rien n'est versé, la feuille reste ouverte et relit.
 * La même intention restée sans réponse repart sous la même clé. Aucun score de camp n'y paraît : il reste secret (6.5).
 */
export function ContributionSheet(props: {
  conflictId: string;
  /** Genre du conflit, déjà traduit. */
  kindName: string;
  rules: ConflictRules;
  open: boolean;
  onClose: () => void;
  /** Contribution versée : le message, annoncé sur l'écran, qui relit ses lectures. */
  onContributed: (message: string) => Promise<unknown>;
  /** Refus : relire les règles (la valeur a pu changer). */
  onRefused: () => Promise<unknown>;
}) {
  const { rules } = props;
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const money = useMoney();
  const steps = useStepperLabels();
  const number = new Intl.NumberFormat(i18n.language);
  const treasury = useRows<{ balance: number }>('my_treasury', 'balance', 'house_id');
  const stock = useRows<{ good_id: string; quantity: number; reserved: number }>(
    'my_inventories',
    'good_id, quantity, reserved',
    'good_id',
    { city_id: house.cityId },
  );
  const ships = useRows<ShipRow>(
    'my_ships',
    'id, class_id, docked_city_id, laid_up_at, engaged_conflict_id',
    'id',
  );
  const shipRules = useShipRules();
  const [coins, setCoins] = useState<number | null>(null);
  const [typed, setTyped] = useState<Record<string, number | null>>({});
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const keys = useRef(new Map<string, string>());
  const running = useRef(false);
  const reads = [treasury, stock, ships];
  const reload = () => Promise.all([...reads.map((read) => read.reload()), shipRules.reload()]);
  // Ouverte : les bornes sont relues, la trésorerie et le stock ont pu bouger depuis la dernière ouverture.
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  useEffect(() => {
    if (props.open) void reloadRef.current();
  }, [props.open]);

  const balance = treasury.rows?.[0]?.balance ?? null;
  const freeOf = (goodId: string) => {
    const line = stock.rows?.find((row) => row.good_id === goodId);
    return line ? Math.max(0, line.quantity - line.reserved) : 0;
  };
  const supplies = rules.supplies.filter((row) => freeOf(row.goodId) > 0);
  // Les galères que cette feuille vient d'engager n'attendent pas la relecture pour disparaître de la liste.
  const [engaged, setEngaged] = useState<readonly string[]>([]);
  const galleys = eligibleGalleys(
    ships.rows ?? [],
    shipRules.rules?.classes ?? [],
    house.cityId,
  ).filter((galley) => !engaged.includes(galley.ship.id));
  // Les galères engagées dans un conflit en cours ne sont pas proposées : la feuille dit lesquelles (#1327).
  const held = (ships.rows ?? []).filter(
    (ship) => ship.engaged_conflict_id || engaged.includes(ship.id),
  );
  const shipName = useShipName(ships.rows ?? []);
  const chosen = galleys.filter((galley) => picked.includes(galley.ship.id));
  const quantities = Object.fromEntries(
    supplies.map(({ goodId }) => [goodId, amount(typed[goodId])]),
  );
  const oboles = amount(coins);
  const invalidMoney = !within(oboles, balance ?? 0);
  const badSupply = (goodId: string) => !within(quantities[goodId] ?? 0, freeOf(goodId));
  const suppliesValid = supplies.every((row) => !badSupply(row.goodId));
  const draft = { oboles, supplies: quantities, galleys: chosen };
  const quote = !invalidMoney && suppliesValid ? quoteContribution(draft, rules) : null;
  const loading = reads.some((read) => read.rows === null && !read.failed) || !shipRules.rules;
  const failed = reads.some((read) => read.failed) || shipRules.failed;
  const goodName = (id: string) => t(`goods.${id}`, { defaultValue: id });

  async function contribute() {
    if (!quote || running.current) return;
    running.current = true;
    setBusy(true);
    setRefusal(null);
    const input = contributionInput(props.conflictId, draft, quote.valueOboles);
    const intent = JSON.stringify(input);
    const key = keys.current.get(intent) ?? crypto.randomUUID();
    keys.current.set(intent, key);
    try {
      const result = await contributeToConflict(input, house.accessToken, key);
      // Sans réponse (réseau), la même clé repart ; toute autre issue est connue.
      if (outcomeKnown(result)) keys.current.delete(intent);
      if (result.ok) {
        setCoins(null);
        setTyped({});
        setPicked([]);
        setEngaged((before) => [...before, ...result.data.galleyShipIds]);
        props.onClose();
        await Promise.all([
          props.onContributed(
            t('conflicts.contribute.done', { value: money(result.data.valueOboles) }),
          ),
          reload(),
        ]);
      } else {
        setRefusal(t([`errors.${result.error.code}`, 'errors.INTERNAL']));
        await Promise.all([props.onRefused(), reload()]);
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  const labels = {
    decrement: t('controls.decrement'),
    increment: t('controls.increment'),
    all: t('controls.all'),
    shortcuts: t('controls.shortcuts'),
  };
  const intro = (icon: ReactNode, text: string) => (
    <p className="flex items-start gap-2 text-sm text-muted-foreground [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-accent">
      {icon}
      {text}
    </p>
  );
  const natural = t('conflicts.contribute.notNatural');
  const messagesFor = (tooMuch: string) => ({
    unreadable: natural,
    ambiguous: natural,
    notInteger: natural,
    belowMin: natural,
    aboveMax: tooMuch,
  });
  const moneyStep = (
    <div className="flex flex-col gap-4">
      {intro(<Coins aria-hidden="true" />, t('conflicts.contribute.money.note'))}
      <NumberField
        label={t('conflicts.contribute.money.label')}
        hint={t('conflicts.contribute.money.hint', { max: number.format(balance ?? 0) })}
        locale={i18n.language}
        min={0}
        max={balance ?? 0}
        labels={labels}
        messages={messagesFor(
          t('conflicts.contribute.money.tooMuch', { max: number.format(balance ?? 0) }),
        )}
        value={coins}
        onValueChange={(value) => {
          setCoins(value);
          setRefusal(null);
        }}
      />
    </div>
  );
  const suppliesStep = (
    <div className="flex flex-col gap-4">
      {intro(<Wheat aria-hidden="true" />, t('conflicts.contribute.supplies.note'))}
      {supplies.length === 0 && (
        <p className="rounded-lg bg-muted p-3 text-sm">{t('conflicts.contribute.supplies.none')}</p>
      )}
      {supplies.map(({ goodId, referencePriceOboles }) => (
        <NumberField
          key={goodId}
          label={t('conflicts.contribute.supplies.good', {
            good: goodName(goodId),
            free: number.format(freeOf(goodId)),
            price: money(referencePriceOboles),
          })}
          locale={i18n.language}
          min={0}
          max={freeOf(goodId)}
          labels={labels}
          messages={messagesFor(
            t('conflicts.contribute.supplies.tooMuch', { max: number.format(freeOf(goodId)) }),
          )}
          value={typed[goodId] ?? null}
          onValueChange={(value) => {
            setTyped((before) => ({ ...before, [goodId]: value }));
            setRefusal(null);
          }}
        />
      ))}
    </div>
  );
  const galleysStep = (
    <div className="flex flex-col gap-4">
      {intro(<Ship aria-hidden="true" />, t('conflicts.contribute.galleys.note'))}
      {galleys.length === 0 ? (
        <p className="rounded-lg bg-muted p-3 text-sm">{t('conflicts.contribute.galleys.none')}</p>
      ) : (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 font-medium">{t('conflicts.contribute.galleys.legend')}</legend>
          {galleys.map(({ ship, valueOboles }) => (
            <label key={ship.id} className={CHOICE}>
              <input
                className="size-5 accent-primary"
                type="checkbox"
                checked={picked.includes(ship.id)}
                onChange={(event) => {
                  setRefusal(null);
                  setPicked(
                    event.target.checked
                      ? [...picked, ship.id]
                      : picked.filter((id) => id !== ship.id),
                  );
                }}
              />
              <span className="flex flex-1 flex-wrap justify-between gap-x-3">
                {shipName(ship)}
                <span className="text-muted-foreground tabular-nums">
                  {t('conflicts.contribute.galleys.value', { value: money(valueOboles) })}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {held.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {t('conflicts.contribute.galleys.engaged', {
            count: held.length,
            ships: new Intl.ListFormat(i18n.language).format(held.map((ship) => shipName(ship))),
          })}
        </p>
      )}
    </div>
  );
  const line = (term: string, value: string, strong = false) => (
    <div
      key={term}
      className={`flex flex-wrap justify-between gap-x-4 py-2 ${strong ? 'font-semibold' : ''}`}
    >
      <dt className={strong ? '' : 'text-muted-foreground'}>{term}</dt>
      <dd>{value}</dd>
    </div>
  );
  const recapStep = (
    <div className="flex flex-col gap-3">
      <p className="font-medium">
        {t('conflicts.contribute.recap.intro', { kind: props.kindName })}
      </p>
      <dl className="divide-y divide-border-subtle rounded-lg border border-border-subtle px-3 tabular-nums">
        {line(t('conflicts.contribute.recap.oboles'), money(quote?.oboles ?? 0))}
        {line(t('conflicts.contribute.recap.supplies'), money(quote?.suppliesOboles ?? 0))}
        {line(t('conflicts.contribute.recap.galleys'), money(quote?.galleysOboles ?? 0))}
        {line(t('conflicts.contribute.recap.total'), money(quote?.valueOboles ?? 0), true)}
        {line(t('conflicts.contribute.recap.honor'), `+${number.format(rules.honorGain)}`)}
      </dl>
      {chosen.length > 0 && (
        <p className="text-sm">
          {t('conflicts.contribute.recap.galleyList', {
            ships: new Intl.ListFormat(i18n.language).format(
              chosen.map((galley) => shipName(galley.ship)),
            ),
          })}
        </p>
      )}
      <p className="text-sm text-muted-foreground">{t('conflicts.contribute.recap.note')}</p>
      <StatusRegion role="status" tone="info">
        {quote?.valueOboles === 0 && t('conflicts.contribute.recap.empty')}
      </StatusRegion>
      <StatusRegion role="alert" tone="danger">
        {refusal}
      </StatusRegion>
    </div>
  );

  return (
    <Sheet
      open={props.open}
      onClose={() => !busy && props.onClose()}
      title={t('conflicts.contribute.title')}
      description={props.kindName}
      closeLabel={t('shell.close')}
      closeDisabled={busy}
    >
      {failed && <LoadProblem onRetry={reload} />}
      {loading && !failed && <Loading />}
      {!loading && !failed && (
        <Stepper
          confirming={busy}
          onConfirm={() => void contribute()}
          labels={{
            ...steps,
            confirm: t('conflicts.contribute.confirm', { value: money(quote?.valueOboles ?? 0) }),
          }}
          steps={[
            {
              id: 'money',
              title: t('conflicts.contribute.steps.money'),
              content: moneyStep,
              valid: !invalidMoney,
            },
            {
              id: 'supplies',
              title: t('conflicts.contribute.steps.supplies'),
              content: suppliesStep,
              valid: suppliesValid,
            },
            { id: 'galleys', title: t('conflicts.contribute.steps.galleys'), content: galleysStep },
            {
              id: 'recap',
              title: t('conflicts.contribute.steps.recap'),
              content: recapStep,
              valid: quote !== null && quote.valueOboles > 0,
            },
          ]}
        />
      )}
    </Sheet>
  );
}
