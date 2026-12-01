import {
  Button,
  Card,
  Coins,
  Gauge,
  Landmark,
  Percent,
  Scale,
  ScrollText,
  StatCard,
  Users,
} from '@oikos/ui';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { parseBalanceSheet } from '../accounts';
import { BANK_RULES_COLUMNS, MY_BANK_COLUMNS, parseBankRules, parseMyBank } from '../banks';
import { useRows } from '../data';
import { useHouse } from '../house';
import { useMoney } from '../money';
import { BankFoundSheet } from './BankFoundSheet';
import { BankOfferSheet } from './BankOfferSheet';
import { BankOffers } from './BankOffers';
import { LoadProblem, Loading } from './LoadProblem';
import { SectionTitle } from './SectionTitle';

/**
 * Banque de la maison (5.4, 10) : sans banque, sa fondation en feuille (règles de `bank_rules`, fermée sans elles) ;
 * avec, son coffre, la réserve exigée, ce qu'elle doit en dépôts, ses prêts en cours et ses taux affichés. Une lecture
 * en échec ou illisible se réessaie, jamais prise pour « pas de banque ».
 */
export function MyBank(props: {
  onDone: (message: string) => Promise<unknown>;
  /** Relire les banques du monde après une fondation. */
  onChanged: () => Promise<unknown>;
}) {
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const money = useMoney();
  const title = useRef<HTMLHeadingElement>(null);
  const mine = { house_id: house.id };
  const bankRows = useRows<unknown>('my_bank', MY_BANK_COLUMNS, 'id', mine);
  const ruleRows = useRows<unknown>('bank_rules', BANK_RULES_COLUMNS, 'charter_fee_oboles');
  const sheetRows = useRows<unknown>(
    'my_balance_sheet',
    'treasury, escrow, stock_value, unpriced_stocks',
    'house_id',
    mine,
  );
  const bank = bankRows.rows === null ? null : parseMyBank(bankRows.rows);
  const rules = ruleRows.rows === null ? null : parseBankRules(ruleRows.rows);
  const treasury =
    sheetRows.rows === null
      ? null
      : (parseBalanceSheet(sheetRows.rows[0] ?? null)?.treasury ?? null);
  const failed =
    bankRows.failed ||
    ruleRows.failed ||
    (bankRows.rows !== null && bank === null) ||
    (ruleRows.rows !== null && rules === null);
  const loading = [bankRows, ruleRows].some((read) => read.rows === null && !read.failed);
  const reload = () => Promise.all([bankRows, ruleRows, sheetRows].map((read) => read.reload()));
  const [founding, setFounding] = useState(false);
  const [offering, setOffering] = useState(false);
  const [offered, setOffered] = useState(0);
  const percent = new Intl.NumberFormat(i18n.language, {
    style: 'percent',
    maximumFractionDigits: 2,
  });
  const rate = (bps: number) => t('banks.perYear', { rate: percent.format(bps / 10_000) });
  return (
    <Card className="flex flex-col gap-4">
      <SectionTitle ref={title} tabIndex={-1} icon={<Landmark />}>
        {t('banks.mine.title')}
      </SectionTitle>
      {loading && <Loading />}
      {failed && <LoadProblem heading={title} onRetry={reload} />}
      {!loading && !failed && bank && bank !== 'none' && (
        <>
          <h3 className="font-semibold">{bank.name}</h3>
          <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <StatCard
              definition
              label={t('banks.mine.vault')}
              value={money(bank.vault)}
              icon={<Coins />}
            />
            <StatCard
              definition
              label={t('banks.mine.reserve')}
              value={money(bank.requiredReserve)}
              icon={<Gauge />}
              hint={t('banks.mine.reserveHint')}
            />
            <StatCard
              definition
              label={t('banks.mine.deposits')}
              value={money(bank.deposits)}
              icon={<Users />}
              hint={t('banks.mine.depositors', { count: bank.depositors })}
            />
            <StatCard
              definition
              label={t('banks.mine.loans')}
              value={money(bank.loans)}
              icon={<Scale />}
            />
            <StatCard
              definition
              label={t('banks.list.depositRate')}
              value={rate(bank.depositRateBps)}
              icon={<Percent />}
            />
            <StatCard
              definition
              label={t('banks.list.loanRate')}
              value={rate(bank.loanRateBps)}
              icon={<Percent />}
            />
          </dl>
          {rules && rules !== 'closed' && (
            <Button
              className="self-start"
              icon={<ScrollText aria-hidden="true" />}
              aria-haspopup="dialog"
              onClick={() => setOffering(true)}
            >
              {t('banks.offer.open')}
            </Button>
          )}
          {rules === 'closed' && (
            <p className="rounded-lg bg-muted p-3 text-sm">{t('banks.offer.closed')}</p>
          )}
          {/* Remontée à chaque offre faite : la liste se relit. */}
          <BankOffers key={offered} onDone={props.onDone} />
        </>
      )}
      {!loading && !failed && bank === 'none' && (
        <>
          <p className="text-sm text-muted-foreground">{t('banks.mine.none')}</p>
          {rules === 'closed' && (
            <p className="rounded-lg bg-muted p-3 text-sm">{t('banks.mine.closed')}</p>
          )}
          {rules && rules !== 'closed' && (
            <Button
              className="self-start"
              icon={<Landmark aria-hidden="true" />}
              aria-haspopup="dialog"
              onClick={() => setFounding(true)}
            >
              {t('banks.found.open')}
            </Button>
          )}
        </>
      )}
      {offering && bank && bank !== 'none' && rules && rules !== 'closed' && (
        <BankOfferSheet
          bank={bank}
          rules={rules}
          onClose={() => setOffering(false)}
          onDone={async (message) => {
            setOffered((count) => count + 1);
            await reload();
            await props.onDone(message);
          }}
          onRefused={reload}
        />
      )}
      {founding && rules && rules !== 'closed' && (
        <BankFoundSheet
          rules={rules}
          treasury={treasury}
          onClose={() => setFounding(false)}
          onDone={async (message) => {
            await Promise.all([reload(), props.onChanged()]);
            await props.onDone(message);
          }}
          onRefused={reload}
        />
      )}
    </Card>
  );
}
