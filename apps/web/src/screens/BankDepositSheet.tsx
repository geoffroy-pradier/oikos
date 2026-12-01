import { NumberField, Sheet, StatusRegion, Stepper } from '@oikos/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { depositToBank, withdrawFromBank } from '../api';
import type { Bank } from '../banks';
import { useCommandRun } from '../command-run';
import { useHouse } from '../house';
import { useMoney } from '../money';
import { useStepperLabels } from '../stepper-labels';
import { SummaryLine } from './SummaryLine';

/**
 * Feuille de dépôt ou de retrait dans une banque (5.4, ADR 0011), en deux étapes : le montant (boutons ± et
 * raccourcis, borné par la trésorerie ou par le solde du dépôt), puis le récapitulatif dont la confirmation envoie le
 * taux de dépôt vu. Un taux changé (`RATE_CHANGED`) ou un coffre qui ne couvre pas le retrait (`VAULT_SHORT`) est dit
 * dans la feuille, qui reste ouverte, et l'écran relit.
 */
export function BankDepositSheet(props: {
  bank: Bank;
  mode: 'deposit' | 'withdraw';
  /** Trésorerie en oboles ; `null` tant qu'elle n'est pas lue : l'API refuse alors un montant trop haut. */
  treasury: number | null;
  /** Solde du dépôt de la maison dans cette banque, en oboles. */
  balance: number;
  onClose: () => void;
  onDone: (message: string) => Promise<unknown>;
  onRefused: () => Promise<unknown>;
}) {
  const { bank, mode, treasury, balance } = props;
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const money = useMoney();
  const steps = useStepperLabels();
  const number = new Intl.NumberFormat(i18n.language);
  const percent = new Intl.NumberFormat(i18n.language, {
    style: 'percent',
    maximumFractionDigits: 2,
  });
  const rate = percent.format(bank.depositRateBps / 10_000);
  const { run, busy, refusal, clearRefusal } = useCommandRun('banks.errors');
  const [typed, setTyped] = useState<number | null>(null);
  const deposit = mode === 'deposit';
  const limit = deposit ? (treasury ?? Number.MAX_SAFE_INTEGER) : balance;
  const value = typed ?? 0;
  const valid = Number.isSafeInteger(value) && value >= 1 && value <= limit;

  async function send() {
    if (!valid) return;
    // L'intention est l'entrée entière, taux vu compris : un autre taux est une autre intention, sous une autre clé.
    const withdrawal = { bankId: bank.id, amount: value };
    const deposited = { ...withdrawal, expectedRateBps: bank.depositRateBps };
    const result = await (deposit
      ? run(deposited, (key) => depositToBank(deposited, house.accessToken, key))
      : run(withdrawal, (key) => withdrawFromBank(withdrawal, house.accessToken, key)));
    if (!result) return;
    if (result.ok) {
      props.onClose();
      await props.onDone(
        t(deposit ? 'banks.deposit.done' : 'banks.withdraw.done', {
          amount: money(value),
          bank: bank.name,
          balance: money(result.data.balance),
        }),
      );
    } else await props.onRefused();
  }

  const key = deposit ? 'deposit' : 'withdraw';
  const amountStep = (
    <div className="flex flex-col gap-4">
      <dl className="divide-y divide-border-subtle rounded-lg border border-border-subtle px-3 tabular-nums">
        {deposit && treasury !== null && (
          <SummaryLine term={t('banks.sheet.treasury')} text={money(treasury)} />
        )}
        <SummaryLine term={t('banks.sheet.balance')} text={money(balance)} />
        <SummaryLine term={t('banks.sheet.rate')} text={t('banks.perYear', { rate })} />
      </dl>
      {limit > 0 ? (
        <NumberField
          label={t(`banks.${key}.amount`)}
          hint={t('banks.sheet.amountHint', { max: number.format(limit) })}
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
        <p className="rounded-lg bg-muted p-3 text-sm">{t(`banks.${key}.noFunds`)}</p>
      )}
      <StatusRegion role="alert" tone="danger">
        {limit > 0 &&
          typed !== null &&
          !valid &&
          t('banks.sheet.outOfBounds', { max: number.format(limit) })}
      </StatusRegion>
      <p className="text-sm text-muted-foreground">{t(`banks.${key}.note`)}</p>
    </div>
  );
  const recapStep = (
    <div className="flex flex-col gap-3">
      {valid && (
        <>
          <p className="font-medium">{t(`banks.${key}.recap`, { bank: bank.name })}</p>
          <dl className="divide-y divide-border-subtle rounded-lg border border-border-subtle px-3 tabular-nums">
            <SummaryLine term={t(`banks.${key}.recapAmount`)} text={money(value)} strong />
            <SummaryLine
              term={t('banks.sheet.balanceAfter')}
              text={money(deposit ? balance + value : balance - value)}
            />
            {treasury !== null && (
              <SummaryLine
                term={t('banks.sheet.treasuryAfter')}
                text={money(deposit ? treasury - value : treasury + value)}
              />
            )}
            <SummaryLine term={t('banks.sheet.rate')} text={t('banks.perYear', { rate })} />
          </dl>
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
      title={t(`banks.${key}.title`)}
      description={bank.name}
      closeLabel={t('shell.close')}
      closeDisabled={busy}
    >
      <Stepper
        confirming={busy}
        onConfirm={() => void send()}
        labels={{
          ...steps,
          confirm: t(`banks.${key}.confirm`, { amount: money(valid ? value : 0) }),
        }}
        steps={[
          { id: 'amount', title: t('banks.sheet.stepAmount'), content: amountStep, valid },
          { id: 'recap', title: t('banks.sheet.stepRecap'), content: recapStep },
        ]}
      />
    </Sheet>
  );
}
