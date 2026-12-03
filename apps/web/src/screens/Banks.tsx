import {
  Badge,
  Button,
  Card,
  Coins,
  EmptyState,
  Gauge,
  HandCoins,
  Landmark,
  Percent,
  StatCard,
} from '@oikos/ui';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { parseBalanceSheet } from '../accounts';
import { AgoraNav } from '../AgoraNav';
import { BANK_COLUMNS, DEPOSIT_COLUMNS, parseBanks, parseDeposits, type Bank } from '../banks';
import { useRows } from '../data';
import { useHouse } from '../house';
import { useMoney } from '../money';
import { ScreenHeader } from '../ScreenHeader';
import { noticeClass } from './CommandNotice';
import { BankDepositSheet } from './BankDepositSheet';
import { LoadProblem, Loading } from './LoadProblem';
import { LoanOffers } from './LoanOffers';
import { MyBank } from './MyBank';
import { SectionTitle } from './SectionTitle';

/**
 * Banques de l'agora (5.4, 10) : les banques de joueurs de chaque cité avec les taux qu'elles affichent, le dépôt de la
 * maison dans chacune, le dépôt et le retrait en feuille. Une lecture en échec ou illisible est annoncée et se
 * réessaie : jamais prise pour « aucune banque ». L'API fait foi (taux changé, coffre à sec).
 */
export function BanksScreen() {
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const money = useMoney();
  const title = useRef<HTMLHeadingElement>(null);
  const done = useRef<HTMLParagraphElement>(null);
  const mine = { house_id: house.id };
  const bankRows = useRows<unknown>('banks', BANK_COLUMNS, 'name');
  const depositRows = useRows<unknown>('my_deposits', DEPOSIT_COLUMNS, 'created_at', mine);
  // Trésorerie : bornée au dépôt ; illisible, le dépôt n'est plus borné que par l'API (`INSUFFICIENT_FUNDS`).
  const sheetRows = useRows<unknown>(
    'my_balance_sheet',
    'treasury, escrow, stock_value, unpriced_stocks',
    'house_id',
    mine,
  );
  const banks = bankRows.rows === null ? null : parseBanks(bankRows.rows);
  const deposits = depositRows.rows === null ? null : parseDeposits(depositRows.rows);
  const loading = [bankRows, depositRows].some((read) => read.rows === null && !read.failed);
  const failed =
    bankRows.failed || depositRows.failed || (!loading && (banks === null || deposits === null));
  const treasury =
    sheetRows.rows === null
      ? null
      : (parseBalanceSheet(sheetRows.rows[0] ?? null)?.treasury ?? null);
  const reload = () => Promise.all([bankRows, depositRows, sheetRows].map((read) => read.reload()));
  const [announcement, setAnnouncement] = useState('');
  const [moving, setMoving] = useState<{ bankId: string; mode: 'deposit' | 'withdraw' } | null>(
    null,
  );
  const moved = banks?.find((bank) => bank.id === moving?.bankId) ?? null;
  const percent = new Intl.NumberFormat(i18n.language, {
    style: 'percent',
    maximumFractionDigits: 2,
  });
  const cityIds = [...new Set((banks ?? []).map((bank) => bank.cityId))].sort((a, b) =>
    (house.cityNames[a] ?? a).localeCompare(house.cityNames[b] ?? b, i18n.language),
  );
  const announce = async (message: string) => {
    setAnnouncement(message);
    await reload();
    done.current?.focus();
  };
  const card = (bank: Bank) => {
    const balance = deposits?.get(bank.id)?.balance ?? 0;
    const coverage = deposits?.get(bank.id)?.coverageBps ?? null;
    const own = bank.houseId === house.id;
    return (
      <li
        key={bank.id}
        data-bank={bank.id}
        className="flex flex-col gap-3 rounded-xl border border-border-subtle p-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="flex items-center gap-2 font-semibold">
            <Landmark aria-hidden="true" className="size-5 text-accent" />
            {bank.name}
          </h4>
          {own && <Badge tone="primary">{t('banks.list.yours')}</Badge>}
        </div>
        <dl className="grid gap-3 sm:grid-cols-3">
          <StatCard
            definition
            label={t('banks.list.depositRate')}
            value={t('banks.perYear', { rate: percent.format(bank.depositRateBps / 10_000) })}
            icon={<Percent />}
          />
          <StatCard
            definition
            label={t('banks.list.loanRate')}
            value={t('banks.perYear', { rate: percent.format(bank.loanRateBps / 10_000) })}
            icon={<Percent />}
          />
          {!own && (
            <StatCard
              definition
              label={t('banks.list.balance')}
              value={money(balance)}
              icon={<Coins />}
            />
          )}
          {!own && coverage !== null && (
            <StatCard
              definition
              label={t('banks.list.coverage')}
              value={percent.format(coverage / 10_000)}
              icon={<Gauge />}
              hint={t('banks.list.coverageHint')}
            />
          )}
        </dl>
        {own ? (
          <p className="text-sm text-muted-foreground">{t('banks.list.ownNote')}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button
              icon={<HandCoins aria-hidden="true" />}
              aria-haspopup="dialog"
              onClick={() => setMoving({ bankId: bank.id, mode: 'deposit' })}
            >
              {t('banks.deposit.open', { bank: bank.name })}
            </Button>
            {balance > 0 && (
              <Button
                variant="secondary"
                icon={<Coins aria-hidden="true" />}
                aria-haspopup="dialog"
                onClick={() => setMoving({ bankId: bank.id, mode: 'withdraw' })}
              >
                {t('banks.withdraw.open', { bank: bank.name })}
              </Button>
            )}
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-4 [overflow-wrap:anywhere]">
      <ScreenHeader help="banks" title={t('banks.title')} />
      <AgoraNav />
      <p className="text-muted-foreground">{t('banks.intro')}</p>
      {/* Région présente avant son texte : un dépôt ou un retrait s'annonce ici, la feuille fermée. */}
      <p ref={done} role="status" tabIndex={-1} className={noticeClass('status')}>
        {announcement}
      </p>
      <Card className="flex flex-col gap-4">
        <SectionTitle ref={title} tabIndex={-1} icon={<Landmark />}>
          {t('banks.list.title')}
        </SectionTitle>
        {loading && <Loading />}
        {failed && <LoadProblem heading={title} onRetry={reload} />}
        {!loading && !failed && banks?.length === 0 && (
          <EmptyState
            compact
            illustration="noEvent"
            title={t('banks.list.empty')}
            description={t('banks.list.emptyNext')}
          />
        )}
        {!failed &&
          banks &&
          cityIds.map((cityId) => (
            <section key={cityId} className="flex flex-col gap-3">
              <h3 className="font-semibold">{house.cityNames[cityId] ?? cityId}</h3>
              <ul className="flex flex-col gap-3">
                {banks.filter((bank) => bank.cityId === cityId).map(card)}
              </ul>
            </section>
          ))}
      </Card>
      <MyBank onDone={announce} onChanged={reload} />
      <LoanOffers onDone={announce} />
      {moved && moving && (
        <BankDepositSheet
          key={`${moved.id}.${moving.mode}`}
          bank={moved}
          mode={moving.mode}
          treasury={treasury}
          balance={deposits?.get(moved.id)?.balance ?? 0}
          onClose={() => setMoving(null)}
          onDone={announce}
          onRefused={reload}
        />
      )}
    </div>
  );
}
