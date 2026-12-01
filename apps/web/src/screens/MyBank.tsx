import { Card, Coins, Gauge, Landmark, Percent, Scale, StatCard, Users } from '@oikos/ui';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { MY_BANK_COLUMNS, parseMyBank } from '../banks';
import { useRows } from '../data';
import { useHouse } from '../house';
import { useMoney } from '../money';
import { LoadProblem, Loading } from './LoadProblem';
import { SectionTitle } from './SectionTitle';

/**
 * Banque de la maison (5.4, 10) : son coffre, la réserve exigée, ce qu'elle doit en dépôts, ses prêts en cours et ses taux affichés. Une lecture
 * en échec ou illisible se réessaie, jamais prise pour « pas de banque ».
 */
export function MyBank() {
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const money = useMoney();
  const title = useRef<HTMLHeadingElement>(null);
  const mine = { house_id: house.id };
  const bankRows = useRows<unknown>('my_bank', MY_BANK_COLUMNS, 'id', mine);
  const bank = bankRows.rows === null ? null : parseMyBank(bankRows.rows);
  const failed = bankRows.failed || (bankRows.rows !== null && bank === null);
  const loading = bankRows.rows === null && !bankRows.failed;
  const reload = () => bankRows.reload();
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
        </>
      )}
      {!loading && !failed && bank === 'none' && (
        <>
          <p className="text-sm text-muted-foreground">{t('banks.mine.none')}</p>
        </>
      )}
    </Card>
  );
}
