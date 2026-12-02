import type { AdminShopData, AdminShopOrder } from '@oikos/contracts';
import { Button, EmptyState, Field, FilterX, PageHeader, Search, Store, Undo2 } from '@oikos/ui';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadError } from '../LoadError';
import { TABLE } from '../table';
import { useAdmin } from '../useAdmin';
import { Notice } from './Moderation';
import { SectionTitle } from './SectionTitle';
import { ShopRefund } from './ShopRefund';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const WRAP = 'overflow-x-auto rounded-xl border border-border-subtle bg-surface shadow-sm';

/**
 * Module Boutique d'Olympe (15.1, #754) : commandes, abonnements, remboursements et droits accordés, d'un compte ou de
 * tous, et les avis d'argent que la boutique n'a pas appliqués, à régler chez le fournisseur. Lu par l'API, qui le
 * réserve au super-administrateur et au support ; une commande payée s'y rembourse (`ShopRefund`). Comptes et
 * commandes en entier : c'est par eux que le support répond.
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
  /** Commande dont le remboursement se demande dans la feuille ; résultat de la dernière demande. */
  const [refunding, setRefunding] = useState<AdminShopOrder | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  // Demande faite : le foyer va au titre, après la fermeture de la feuille qui le rendrait sinon à son bouton.
  const [toTitle, setToTitle] = useState(0);
  useEffect(() => {
    if (toTitle > 0) title.current?.focus();
  }, [toTitle]);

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
                          : order.status === 'paid' && (
                              <Button
                                icon={<Undo2 aria-hidden="true" />}
                                variant="secondary"
                                aria-haspopup="dialog"
                                onClick={() => (setNotice(null), setRefunding(order))}
                              >
                                {t('shop.refund', { order: order.id.slice(0, 8) })}
                              </Button>
                            )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <SectionTitle id="shop-entitlements" icon={<Store />}>
            {t('shop.entitlements', { count: current.entitlements.length })}
          </SectionTitle>
          {current.entitlements.length > 0 && (
            <div className={WRAP} role="region" aria-labelledby="shop-entitlements" tabIndex={0}>
              <table aria-labelledby="shop-entitlements" className={TABLE}>
                <thead>
                  <tr>
                    {['entitlement', 'accountColumn', 'order', 'period', 'revoked'].map((key) => (
                      <th key={key} scope="col">
                        {t(`shop.columns.${key}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {current.entitlements.map((row) => (
                    <tr key={`${row.orderId}:${row.entitlement}:${row.startsAt}`}>
                      <th scope="row" className="font-normal">
                        {row.entitlement}
                      </th>
                      <td>
                        <code className="break-all">{row.userId}</code>
                      </td>
                      <td>
                        <code className="break-all">{row.orderId}</code>
                      </td>
                      <td>
                        {t('shop.period', {
                          from: when(row.startsAt),
                          to: row.endsAt ? when(row.endsAt) : t('shop.endless'),
                        })}
                      </td>
                      <td>{when(row.revokedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <SectionTitle id="shop-notices" icon={<Store />}>
            {t('shop.notices', { count: current.unappliedNotices.length })}
          </SectionTitle>
          <p className="text-sm text-muted-foreground">{t('shop.noticesHint')}</p>
          {current.unappliedNotices.length > 0 && (
            <div className={WRAP} role="region" aria-labelledby="shop-notices" tabIndex={0}>
              <table aria-labelledby="shop-notices" className={TABLE}>
                <thead>
                  <tr>
                    {['notice', 'kind', 'order', 'received'].map((key) => (
                      <th key={key} scope="col">
                        {t(`shop.columns.${key}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {current.unappliedNotices.map((notice) => (
                    <tr key={notice.noticeId}>
                      <th scope="row" className="font-normal">
                        <code className="break-all">{notice.noticeId}</code>
                      </th>
                      <td>{t(`shop.kinds.${notice.kind}`)}</td>
                      <td>
                        {notice.orderId ? (
                          <code className="break-all">{notice.orderId}</code>
                        ) : (
                          t('shop.noOrder')
                        )}
                      </td>
                      <td>{when(notice.receivedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      <Notice notice={notice} />
      <ShopRefund
        order={refunding}
        accessToken={accessToken}
        onClose={() => setRefunding(null)}
        onDone={() => {
          setRefunding(null);
          setNotice({ kind: 'status', text: t('shop.refundDone') });
          setToTitle((count) => count + 1);
          void reload();
        }}
      />
    </>
  );
}
