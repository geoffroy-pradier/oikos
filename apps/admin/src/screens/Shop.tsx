import type { AdminShopData } from '@oikos/contracts';
import { Button, EmptyState, Field, FilterX, PageHeader, Search, Store } from '@oikos/ui';
import { useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadError } from '../LoadError';
import { TABLE } from '../table';
import { useAdmin } from '../useAdmin';
import { SectionTitle } from './SectionTitle';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const WRAP = 'overflow-x-auto rounded-xl border border-border-subtle bg-surface shadow-sm';

/**
 * Module Boutique d'Olympe (15.1, #754) : commandes, abonnements et remboursements, d'un compte ou de tous. Lu par
 * l'API, qui le réserve au super-administrateur et au support. Comptes et commandes en entier : c'est par eux que le
 * support répond.
 */
export function Shop({ accessToken }: { accessToken: string }) {
  const { t, i18n } = useTranslation();
  const [account, setAccount] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  const path = shown ? `shop?userId=${shown}` : 'shop';
  const { data, error, reload } = useAdmin<AdminShopData>(path, accessToken);
  const title = useRef<HTMLHeadingElement>(null);
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short', timeStyle: 'short' });
  const when = (at: string | null) => (at ? date.format(new Date(at)) : '—');
  const euros = new Intl.NumberFormat(i18n.language, { style: 'currency', currency: 'EUR' });
  // Le filtre n'est appliqué qu'à la réponse de ce compte : une réponse d'avant ne s'affiche pas sous lui.
  const current = data && data.userId === shown ? data : null;

  function filter(event: FormEvent) {
    event.preventDefault();
    const target = account.trim().toLowerCase();
    setInvalid(target !== '' && !UUID.test(target));
    if (target !== '' && !UUID.test(target))
      return document.getElementById('shop-account')?.focus();
    setShown(target === '' ? null : target);
  }

  return (
    <>
      <PageHeader title={t('shop.title')} titleRef={title} />
      <form onSubmit={filter} className="flex flex-wrap items-end gap-2" role="search">
        <div className="min-w-0 grow sm:max-w-md">
          <Field
            id="shop-account"
            label={t('shop.account')}
            hint={t('shop.accountHint')}
            error={invalid ? t('shop.accountInvalid') : undefined}
            className="font-mono"
            autoComplete="off"
            spellCheck={false}
            value={account}
            onChange={(event) => setAccount(event.target.value)}
          />
        </div>
        <Button icon={<Search aria-hidden="true" />} type="submit">
          {t('shop.filter')}
        </Button>
        {shown && (
          <Button
            icon={<FilterX aria-hidden="true" />}
            variant="secondary"
            onClick={() => (setAccount(''), setInvalid(false), setShown(null))}
          >
            {t('shop.all')}
          </Button>
        )}
      </form>
      {error && (
        <LoadError code={error} onRetry={() => void reload().then(() => title.current?.focus())} />
      )}
      {!current && !error && <p>{t('app.loading')}</p>}
      {current && (
        <>
          <SectionTitle id="shop-orders" icon={<Store />}>
            {t('shop.orders', { count: current.orders.length })}
          </SectionTitle>
          {current.orders.length === 0 ? (
            <EmptyState compact illustration="noReport" title={t('shop.noOrders')} />
          ) : (
            <div className={WRAP} role="region" aria-labelledby="shop-orders" tabIndex={0}>
              <table aria-labelledby="shop-orders" className={TABLE}>
                <thead>
                  <tr>
                    {['order', 'accountColumn', 'offer', 'amount', 'status', 'dates', 'refund'].map(
                      (key) => (
                        <th key={key} scope="col">
                          {t(`shop.columns.${key}`)}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {current.orders.map((order) => (
                    <tr key={order.id}>
                      <th scope="row" className="font-normal">
                        <code className="break-all">{order.id}</code>
                      </th>
                      <td>
                        <code className="break-all">{order.userId}</code>
                      </td>
                      <td>{order.offerId}</td>
                      <td className="tabular-nums">{euros.format(order.priceCents / 100)}</td>
                      <td>
                        {t(`shop.status.${order.status}`)}
                        {order.subscription && ` · ${t('shop.subscription')}`}
                        {order.cancelledAt &&
                          ` · ${t('shop.cancelled', { at: when(order.cancelledAt) })}`}
                      </td>
                      <td>
                        {t('shop.datesValue', {
                          created: when(order.createdAt),
                          settled: when(order.settledAt),
                          refunded: when(order.refundedAt),
                        })}
                      </td>
                      <td>
                        {order.refund
                          ? t('shop.refundRequested', {
                              reason: order.refund.reason,
                              at: when(order.refund.requestedAt),
                            })
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  );
}
