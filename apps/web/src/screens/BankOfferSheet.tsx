import { HOUSE_NAME_PATTERN, normalizeHouseName } from '@oikos/contracts';
import { bankLendable, loanInterest } from '@oikos/sim';
import { NumberField, Select, Sheet, StatusRegion, Stepper, TextField } from '@oikos/ui';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { offerBankLoan } from '../api';
import type { BankRules, MyBank } from '../banks';
import { useCommandRun } from '../command-run';
import { useHouse } from '../house';
import fr from '../locales/fr.json';
import { useMoney } from '../money';
import { useStepperLabels } from '../stepper-labels';
import { supabase } from '../supabase';
import { PropertyCollateral, type PropertyPick } from './PropertyCollateral';
import { SummaryLine } from './SummaryLine';
import { VoyageCollateral, voyageReady, type VoyagePick } from './VoyageCollateral';

/** Biens proposés : ceux qui ont un nom ; l'API fait foi pour un bien absent de la configuration en vigueur. */
const GOOD_IDS = Object.keys(fr.goods);
type Borrower =
  | { status: 'idle' | 'looking' | 'none' | 'failed' }
  | { status: 'found'; id: string; name: string };

/** Maison de joueur nommée ainsi (casse ignorée, noms uniques) ; une maison de PNJ n'est pas un emprunteur. */
async function findBorrower(name: string): Promise<Borrower> {
  const found = await supabase.from('houses').select('id, name').ilike('name', name).limit(1);
  const row = (found.data as { id: string; name: string }[] | null)?.[0];
  // Une lecture en échec (hors ligne, notamment) n'est jamais prise pour « aucune maison ».
  if (found.error) return { status: 'failed' };
  if (!row) return { status: 'none' };
  const npc = await supabase.from('npc_houses').select('house_id').eq('house_id', row.id).limit(1);
  if (npc.error) return { status: 'failed' };
  return (npc.data?.length ?? 0) > 0
    ? { status: 'none' }
    : { status: 'found', id: row.id, name: row.name };
}

/**
 * Feuille d'offre de prêt de la banque de la maison (5.4, ADR 0011), en quatre étapes : l'emprunteur, nommé ; le
 * principal (borné par ce que le coffre prête au-delà de la réserve exigée), le taux dans les bornes du monde et la durée ;
 * la garantie, un stock de l'emprunteur (cité, bien, quantité), un logement du parc public (#1173) ou, pour un prêt
 * maritime (#1147), le voyage de l'un de ses navires à quai vers une cité reliée ; puis le récapitulatif chiffré, intérêt
 * compris. L'offre ne juge pas la garantie, que seule l'acceptation ou le départ vérifie : le banquier ne lit ni le stock
 * ni les logements de l'emprunteur, seulement ses navires à quai.
 */
export function BankOfferSheet(props: {
  bank: MyBank;
  rules: BankRules;
  onClose: () => void;
  onDone: (message: string) => Promise<unknown>;
  onRefused: () => Promise<unknown>;
}) {
  const { bank, rules } = props;
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const money = useMoney();
  const steps = useStepperLabels();
  const number = new Intl.NumberFormat(i18n.language);
  const percent = new Intl.NumberFormat(i18n.language, {
    style: 'percent',
    maximumFractionDigits: 2,
  });
  const { run, busy, refusal, clearRefusal } = useCommandRun('banks.offer.errors');
  const [name, setName] = useState('');
  const [borrower, setBorrower] = useState<Borrower>({ status: 'idle' });
  const [principal, setPrincipal] = useState<number | null>(null);
  const [rateBps, setRateBps] = useState<number | null>(bank.loanRateBps);
  const [term, setTerm] = useState<number | null>(30);
  const [cityId, setCityId] = useState(house.cityId);
  const [goodId, setGoodId] = useState('wheat');
  const [quantity, setQuantity] = useState<number | null>(null);
  const [kind, setKind] = useState<'stock' | 'property' | 'voyage'>('stock');
  const [voyage, setVoyage] = useState<VoyagePick | null>(null);
  const [homeCityId, setHomeCityId] = useState(house.cityId);
  const [home, setHome] = useState<PropertyPick | null>(null);
  const lendable = Number(bankLendable(BigInt(bank.vault), BigInt(bank.requiredReserve)));
  const clean = normalizeHouseName(name);
  const nameOk = HOUSE_NAME_PATTERN.test(clean);

  useEffect(() => {
    if (!nameOk) {
      setBorrower({ status: 'idle' });
      return;
    }
    let current = true;
    setBorrower({ status: 'looking' });
    void findBorrower(clean).then((found) => current && setBorrower(found));
    return () => {
      current = false;
    };
  }, [clean, nameOk]);
  const own = borrower.status === 'found' && borrower.id === house.id;
  const target = borrower.status === 'found' && !own ? borrower : null;
  const amount = principal ?? 0;
  const rate = rateBps ?? -1;
  const days = term ?? 0;
  const termsOk =
    amount >= 1 &&
    amount <= lendable &&
    rate >= rules.loanRate.min &&
    rate <= rules.loanRate.max &&
    Number.isInteger(days) &&
    days >= 1 &&
    days <= 366;
  const units = quantity ?? 0;
  const collateralOk =
    kind === 'voyage'
      ? voyageReady(voyage, target?.id)
      : kind === 'property'
        ? home !== null
        : Number.isSafeInteger(units) && units >= 1;
  const interest = termsOk ? Number(loanInterest(BigInt(amount), rate, days)) : null;
  const city = (id: string) => house.cityNames[id] ?? id;

  async function offer() {
    if (!target || !termsOk || !collateralOk) return;
    const input = {
      borrowerHouseId: target.id,
      principal: amount,
      rateBps: rate,
      termDays: days,
      collateral:
        kind === 'voyage' && voyageReady(voyage, target.id)
          ? {
              kind: 'voyage' as const,
              shipId: voyage.shipId,
              fromCityId: voyage.fromCityId,
              toCityId: voyage.toCityId,
            }
          : kind === 'property' && home
            ? { kind: 'property' as const, propertyId: home.propertyId }
            : { kind: 'stock' as const, cityId, goodId, quantity: units },
    };
    const result = await run(input, (key) => offerBankLoan(input, house.accessToken, key));
    if (!result) return;
    if (result.ok) {
      props.onClose();
      await props.onDone(t('banks.offer.done', { house: target.name, principal: money(amount) }));
    } else await props.onRefused();
  }

  const bounds = {
    decrement: t('controls.decrement'),
    increment: t('controls.increment'),
    all: t('controls.all'),
    shortcuts: t('controls.shortcuts'),
  };
  const borrowerStep = (
    <div className="flex flex-col gap-3">
      <TextField
        label={t('banks.offer.borrower')}
        hint={t('banks.offer.borrowerHint')}
        maxLength={24}
        autoComplete="off"
        value={name}
        onChange={(event) => {
          setName(event.target.value);
          clearRefusal();
        }}
      />
      <StatusRegion role="status" tone="info">
        {own
          ? t('banks.offer.ownHouse')
          : borrower.status === 'none' || borrower.status === 'failed'
            ? t(borrower.status === 'none' ? 'banks.offer.noSuchHouse' : 'app.loadFailed')
            : borrower.status === 'found'
              ? t('banks.offer.found', { house: borrower.name })
              : ''}
      </StatusRegion>
    </div>
  );
  const termsStep = (
    <div className="flex flex-col gap-4">
      {lendable > 0 ? (
        <NumberField
          label={t('banks.offer.principal')}
          hint={t('banks.offer.principalHint', { max: number.format(lendable) })}
          locale={i18n.language}
          min={1}
          max={lendable}
          labels={bounds}
          value={principal}
          onValueChange={setPrincipal}
        />
      ) : (
        <p className="rounded-lg bg-muted p-3 text-sm">{t('banks.offer.noLendable')}</p>
      )}
      <NumberField
        label={t('banks.offer.rate')}
        hint={t('banks.offer.rateHint', {
          min: percent.format(rules.loanRate.min / 10_000),
          max: percent.format(rules.loanRate.max / 10_000),
        })}
        locale={i18n.language}
        min={rules.loanRate.min}
        max={rules.loanRate.max}
        labels={bounds}
        value={rateBps}
        onValueChange={setRateBps}
      />
      <NumberField
        label={t('banks.offer.term')}
        hint={t('banks.offer.termHint')}
        locale={i18n.language}
        min={1}
        max={366}
        labels={bounds}
        value={term}
        onValueChange={setTerm}
      />
      <p aria-live="polite" className="rounded-lg bg-accent-subtle px-3 py-2 text-sm font-medium">
        {interest !== null &&
          t('banks.offer.quote', { interest: money(interest), total: money(amount + interest) })}
      </p>
    </div>
  );
  const kinds = (
    <fieldset className="flex min-w-0 flex-col gap-1.5">
      <legend className="mb-1 font-semibold">{t('banks.offer.kind')}</legend>
      {(['stock', 'property', 'voyage'] as const).map((option) => (
        <label
          key={option}
          className="flex min-h-11 items-center gap-2 rounded-lg border border-border-subtle bg-surface-raised px-3 py-2.5"
        >
          <input
            type="radio"
            className="size-4 shrink-0 accent-primary"
            name="collateral-kind"
            checked={kind === option}
            onChange={() => {
              setKind(option);
              clearRefusal();
            }}
          />
          <span className="min-w-0">{t(`banks.offer.kinds.${option}`)}</span>
        </label>
      ))}
    </fieldset>
  );
  const stockStep = (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">{t('banks.offer.collateralHint')}</p>
      <Select
        label={t('banks.offer.city')}
        value={cityId}
        onChange={(event) => setCityId(event.target.value)}
      >
        {Object.keys(house.cityNames).map((id) => (
          <option key={id} value={id}>
            {city(id)}
          </option>
        ))}
      </Select>
      <Select
        label={t('banks.offer.good')}
        value={goodId}
        onChange={(event) => setGoodId(event.target.value)}
      >
        {GOOD_IDS.map((id) => (
          <option key={id} value={id}>
            {t(`goods.${id}`)}
          </option>
        ))}
      </Select>
      <NumberField
        label={t('banks.offer.quantity')}
        locale={i18n.language}
        min={1}
        max={Number.MAX_SAFE_INTEGER}
        labels={bounds}
        value={quantity}
        onValueChange={setQuantity}
      />
    </div>
  );
  const collateralStep = (
    <div className="flex flex-col gap-4">
      {kinds}
      {target && kind === 'voyage' ? (
        <VoyageCollateral
          borrowerId={target.id}
          value={voyage?.houseId === target.id ? voyage : null}
          onChange={setVoyage}
        />
      ) : kind === 'property' ? (
        <PropertyCollateral
          cityId={homeCityId}
          value={home}
          onCity={setHomeCityId}
          onChange={setHome}
        />
      ) : (
        stockStep
      )}
    </div>
  );
  const recapStep = (
    <div className="flex flex-col gap-3">
      {target && interest !== null && collateralOk && (
        <>
          <p className="font-medium">{t('banks.offer.recap', { house: target.name })}</p>
          <dl className="divide-y divide-border-subtle rounded-lg border border-border-subtle px-3 tabular-nums">
            <SummaryLine term={t('banks.offers.principal')} text={money(amount)} />
            <SummaryLine
              term={t('banks.offers.rate')}
              text={t('banks.perYear', { rate: percent.format(rate / 10_000) })}
            />
            <SummaryLine
              term={t('banks.offers.term')}
              text={t('banks.offers.days', { count: days })}
            />
            <SummaryLine term={t('banks.offers.interest')} text={money(interest)} />
            <SummaryLine term={t('banks.offers.total')} text={money(amount + interest)} strong />
            <SummaryLine
              term={t('banks.offers.collateralLabel')}
              text={
                kind === 'voyage' && voyageReady(voyage, target.id)
                  ? t('banks.offers.collateral.voyageOf', {
                      ship: voyage.ship,
                      to: city(voyage.toCityId),
                    })
                  : kind === 'property' && home
                    ? home.home
                    : t('banks.offers.collateral.stockOf', {
                        quantity: number.format(units),
                        good: t(`goods.${goodId}`),
                        city: city(cityId),
                      })
              }
            />
          </dl>
          <p className="text-sm text-muted-foreground">
            {t(
              kind === 'voyage'
                ? 'banks.offer.recapNoteVoyage'
                : kind === 'property'
                  ? 'banks.offer.recapNoteProperty'
                  : 'banks.offer.recapNote',
            )}
          </p>
        </>
      )}
      {kind === 'voyage' && !collateralOk && <p role="status">{t('banks.offer.shipGone')}</p>}
      <StatusRegion role="alert" tone="danger">
        {refusal}
      </StatusRegion>
    </div>
  );
  return (
    <Sheet
      open
      onClose={() => !busy && props.onClose()}
      title={t('banks.offer.title')}
      description={bank.name}
      closeLabel={t('shell.close')}
      closeDisabled={busy}
    >
      <Stepper
        confirming={busy}
        onConfirm={() => void offer()}
        labels={{
          ...steps,
          confirm: t('banks.offer.confirm', { principal: money(termsOk ? amount : 0) }),
        }}
        steps={[
          {
            id: 'borrower',
            title: t('banks.offer.stepBorrower'),
            content: borrowerStep,
            valid: !!target,
          },
          { id: 'terms', title: t('banks.offer.stepTerms'), content: termsStep, valid: termsOk },
          {
            id: 'collateral',
            title: t('banks.offer.stepCollateral'),
            content: collateralStep,
            valid: collateralOk,
          },
          {
            id: 'recap',
            title: t('banks.offer.stepRecap'),
            content: recapStep,
            valid: collateralOk,
          },
        ]}
      />
    </Sheet>
  );
}
