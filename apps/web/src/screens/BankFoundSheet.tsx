import { HOUSE_NAME_PATTERN, normalizeHouseName } from '@oikos/contracts';
import { NumberField, Sheet, StatusRegion, Stepper, TextField } from '@oikos/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { foundBank } from '../api';
import type { BankRules } from '../banks';
import { useCommandRun } from '../command-run';
import { useHouse } from '../house';
import { useMoney } from '../money';
import { useStepperLabels } from '../stepper-labels';
import { SummaryLine } from './SummaryLine';

/**
 * Feuille de fondation d'une banque (5.4, ADR 0011), en trois étapes : le nom (règle du nom d'une maison), le capital,
 * du capital minimal à ce que la trésorerie laisse après le droit, puis le récapitulatif chiffré dont la confirmation
 * envoie le droit vu. Un droit changé (`FEE_CHANGED`), un nom pris ou un capital trop bas sont dits dans la feuille.
 */
export function BankFoundSheet(props: {
  rules: BankRules;
  /** Trésorerie en oboles ; `null` tant qu'elle n'est pas lue : l'API refuse alors ce qu'elle ne couvre pas. */
  treasury: number | null;
  onClose: () => void;
  onDone: (message: string) => Promise<unknown>;
  onRefused: () => Promise<unknown>;
}) {
  const { rules, treasury } = props;
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const money = useMoney();
  const steps = useStepperLabels();
  const number = new Intl.NumberFormat(i18n.language);
  const percent = new Intl.NumberFormat(i18n.language, {
    style: 'percent',
    maximumFractionDigits: 2,
  });
  const { run, busy, refusal, clearRefusal } = useCommandRun('banks.found.errors');
  const [name, setName] = useState('');
  const [typed, setTyped] = useState<number | null>(null);
  const clean = normalizeHouseName(name);
  const nameOk = HOUSE_NAME_PATTERN.test(clean);
  const max = treasury === null ? Number.MAX_SAFE_INTEGER : treasury - rules.charterFee;
  const capital = typed ?? 0;
  const capitalOk = Number.isSafeInteger(capital) && capital >= rules.minCapital && capital <= max;
  const affordable = max >= rules.minCapital;

  async function found() {
    if (!nameOk || !capitalOk) return;
    const input = { name: clean, capital, expectedCharterFee: rules.charterFee };
    const result = await run(input, (key) => foundBank(input, house.accessToken, key));
    if (!result) return;
    if (result.ok) {
      props.onClose();
      await props.onDone(
        t('banks.found.done', { bank: result.data.name, capital: money(result.data.capital) }),
      );
    } else await props.onRefused();
  }

  const nameStep = (
    <TextField
      label={t('banks.found.name')}
      hint={t('banks.found.nameHint')}
      error={name !== '' && !nameOk ? t('banks.found.nameError') : undefined}
      maxLength={24}
      autoComplete="off"
      value={name}
      onChange={(event) => {
        setName(event.target.value);
        clearRefusal();
      }}
    />
  );
  const capitalStep = (
    <div className="flex flex-col gap-4">
      <dl className="divide-y divide-border-subtle rounded-lg border border-border-subtle px-3 tabular-nums">
        <SummaryLine term={t('banks.found.fee')} text={money(rules.charterFee)} />
        <SummaryLine term={t('banks.found.minCapital')} text={money(rules.minCapital)} />
        {treasury !== null && (
          <SummaryLine term={t('banks.sheet.treasury')} text={money(treasury)} />
        )}
      </dl>
      {affordable ? (
        <NumberField
          label={t('banks.found.capital')}
          hint={t('banks.found.capitalHint', {
            min: number.format(rules.minCapital),
            max: number.format(max),
          })}
          locale={i18n.language}
          min={rules.minCapital}
          max={max}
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
        <p className="rounded-lg bg-muted p-3 text-sm">{t('banks.found.noFunds')}</p>
      )}
      <StatusRegion role="alert" tone="danger">
        {affordable &&
          typed !== null &&
          !capitalOk &&
          t('banks.found.capitalError', {
            min: number.format(rules.minCapital),
            max: number.format(max),
          })}
      </StatusRegion>
    </div>
  );
  const recapStep = (
    <div className="flex flex-col gap-3">
      {nameOk && capitalOk && (
        <>
          <p className="font-medium">
            {t('banks.found.recap', { bank: clean, city: house.cityName })}
          </p>
          <dl className="divide-y divide-border-subtle rounded-lg border border-border-subtle px-3 tabular-nums">
            <SummaryLine term={t('banks.found.fee')} text={money(rules.charterFee)} />
            <SummaryLine term={t('banks.found.capital')} text={money(capital)} />
            <SummaryLine
              term={t('banks.found.total')}
              text={money(rules.charterFee + capital)}
              strong
            />
            {treasury !== null && (
              <SummaryLine
                term={t('banks.sheet.treasuryAfter')}
                text={money(treasury - rules.charterFee - capital)}
              />
            )}
            <SummaryLine
              term={t('banks.list.depositRate')}
              text={t('banks.perYear', { rate: percent.format(rules.depositRate.min / 10_000) })}
            />
            <SummaryLine
              term={t('banks.list.loanRate')}
              text={t('banks.perYear', { rate: percent.format(rules.loanRate.min / 10_000) })}
            />
          </dl>
          <p className="text-sm text-muted-foreground">{t('banks.found.recapNote')}</p>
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
      title={t('banks.found.title')}
      closeLabel={t('shell.close')}
      closeDisabled={busy}
    >
      <Stepper
        confirming={busy}
        onConfirm={() => void found()}
        labels={{ ...steps, confirm: t('banks.found.confirm', { bank: nameOk ? clean : '' }) }}
        steps={[
          { id: 'name', title: t('banks.found.stepName'), content: nameStep, valid: nameOk },
          {
            id: 'capital',
            title: t('banks.found.stepCapital'),
            content: capitalStep,
            valid: capitalOk,
          },
          { id: 'recap', title: t('banks.found.stepRecap'), content: recapStep },
        ]}
      />
    </Sheet>
  );
}
