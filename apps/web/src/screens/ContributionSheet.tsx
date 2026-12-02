import { Coins, NumberField, Sheet, StatusRegion, Stepper } from '@oikos/ui';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { contributeToConflict } from '../api';
import { contributionInput, quoteContribution, type ConflictRules } from '../conflicts';
import { useRows } from '../data';
import { useHouse } from '../house';
import { useMoney } from '../money';
import { useStepperLabels } from '../stepper-labels';
import { LoadProblem, Loading } from './LoadProblem';

/** Saisie vide : rien de versé ; sinon ce qui est tapé (`NaN` : illisible). */
const amount = (typed: number | null | undefined) => (typed == null ? 0 : typed);
/** Une saisie valable : un entier positif ou nul, dans la borne (sinon `NumberField` dit pourquoi). */
const within = (value: number, max: number) =>
  Number.isInteger(value) && value >= 0 && value <= max;

/**
 * Feuille de contribution à un conflit en cours (6.5, ADR 0011), par étapes, jusqu'au récapitulatif chiffré dont la
 * confirmation envoie la valeur vue. Les bornes viennent de la trésorerie de la maison et des règles publiques
 * (`conflict_rules`) : aucune constante. L'API refuse une valeur qui a changé (`VALUE_CHANGED`) : rien n'est versé, la
 * feuille reste ouverte et relit. La même intention restée sans réponse repart sous la même clé. Aucun score de camp n'y
 * paraît : il reste secret (6.5).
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
  const [coins, setCoins] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const keys = useRef(new Map<string, string>());
  const running = useRef(false);
  const reload = () => treasury.reload();
  // Ouverte : les bornes sont relues, la trésorerie a pu bouger depuis la dernière ouverture.
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  useEffect(() => {
    if (props.open) void reloadRef.current();
  }, [props.open]);

  const balance = treasury.rows?.[0]?.balance ?? null;
  const oboles = amount(coins);
  const invalidMoney = !within(oboles, balance ?? 0);
  const draft = { oboles, supplies: {}, galleys: [] };
  const quote = invalidMoney ? null : quoteContribution(draft, rules);
  const loading = treasury.rows === null && !treasury.failed;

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
      if (result.ok || result.error.code !== 'INTERNAL') keys.current.delete(intent);
      if (result.ok) {
        setCoins(null);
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
  const moneyStep = (
    <div className="flex flex-col gap-4">
      <p className="flex items-start gap-2 text-sm text-muted-foreground [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-accent">
        <Coins aria-hidden="true" />
        {t('conflicts.contribute.money.note')}
      </p>
      <NumberField
        label={t('conflicts.contribute.money.label')}
        hint={t('conflicts.contribute.money.hint', { max: number.format(balance ?? 0) })}
        locale={i18n.language}
        min={0}
        max={balance ?? 0}
        labels={labels}
        messages={{
          unreadable: t('conflicts.contribute.notNatural'),
          ambiguous: t('conflicts.contribute.notNatural'),
          notInteger: t('conflicts.contribute.notNatural'),
          belowMin: t('conflicts.contribute.notNatural'),
          aboveMax: t('conflicts.contribute.money.tooMuch', { max: number.format(balance ?? 0) }),
        }}
        value={coins}
        onValueChange={(value) => {
          setCoins(value);
          setRefusal(null);
        }}
      />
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
        {line(t('conflicts.contribute.recap.total'), money(quote?.valueOboles ?? 0), true)}
        {line(t('conflicts.contribute.recap.honor'), `+${number.format(rules.honorGain)}`)}
      </dl>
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
      {treasury.failed && <LoadProblem onRetry={reload} />}
      {loading && <Loading />}
      {!loading && !treasury.failed && (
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
