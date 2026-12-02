import { isCosmetic } from '@oikos/config/cosmetics';
import { Ban, Button, Card, Check, Dialog, StatusRegion, X } from '@oikos/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cancelShopSubscription } from '../api';
import { useCommandRun } from '../command-run';
import { useHouse } from '../house';
import { ownedCosmetics, patronOf, running, type Order, type Period } from '../shop';
import { AccountsExport } from './AccountsExport';
import { ShopCosmeticChoice } from './ShopCosmeticChoice';

/**
 * Mes achats (9, #755) : les droits en cours, l'abonnement Mécène avec sa fin et sa résiliation (effective à la fin de
 * la période payée), l'export des comptes du Mécène et le choix du cosmétique porté. `onChanged` relit droits et
 * commandes après une résiliation.
 */
export function ShopMine(props: {
  periods: readonly Period[];
  orders: readonly Order[];
  onChanged: () => void;
}) {
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const { run, busy, refusal } = useCommandRun('shop.errors');
  const [confirming, setConfirming] = useState(false);
  const now = Date.now();
  // Un droit sans fin n'a pas de date : une date infinie ne passe jamais par `Intl` (RangeError).
  const date = (at: number | string) =>
    Number.isFinite(new Date(at).getTime())
      ? new Intl.DateTimeFormat(i18n.language, { dateStyle: 'long' }).format(new Date(at))
      : t('shop.mine.noEnd');
  const current = props.periods.filter((p) => running(p, now));
  const patron = patronOf(props.periods, props.orders, now);
  const owned = ownedCosmetics(props.periods, now);

  async function cancel() {
    const result = await run({}, (key) => cancelShopSubscription(house.accessToken, key));
    if (!result) return;
    // Un refus ferme la boîte, qui cacherait sinon son message ; il se lit sous les cartes, et se réessaie du bouton.
    setConfirming(false);
    if (result.ok) props.onChanged();
  }

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{t('shop.mine.rights')}</h2>
        {current.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('shop.mine.noRights')}</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {current.map((p) => (
              <li key={`${p.entitlement}-${p.starts_at}`}>
                {t('shop.mine.right', {
                  name: isCosmetic(p.entitlement)
                    ? t(`cosmetics.${p.entitlement}`)
                    : t('shop.mine.patron'),
                  end:
                    p.ends_at === null
                      ? t('shop.mine.noEnd')
                      : t('shop.mine.until', { date: date(p.ends_at) }),
                })}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {patron && (
        <Card className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">{t('shop.mine.subscription')}</h2>
          <p className="text-sm">
            {t(patron.cancellable ? 'shop.mine.renews' : 'shop.mine.cancelled', {
              date: date(patron.endsAt),
            })}
          </p>
          {patron.cancellable && (
            <div>
              <Button
                variant="secondary"
                icon={<Ban aria-hidden="true" />}
                onClick={() => setConfirming(true)}
              >
                {t('shop.mine.cancel')}
              </Button>
            </div>
          )}
          <AccountsExport />
        </Card>
      )}
      <Card className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t('shop.mine.cosmetics')}</h2>
        <ShopCosmeticChoice slot="blazon" owned={owned} />
        <ShopCosmeticChoice slot="frame" owned={owned} />
      </Card>
      <Dialog
        open={confirming}
        onClose={() => !busy && setConfirming(false)}
        title={t('shop.mine.cancelTitle')}
        description={t('shop.mine.cancelText', { date: patron ? date(patron.endsAt) : '' })}
        actions={
          <>
            <Button
              variant="secondary"
              icon={<Check aria-hidden="true" />}
              disabled={busy}
              onClick={() => setConfirming(false)}
            >
              {t('shop.mine.keep')}
            </Button>
            <Button icon={<X aria-hidden="true" />} disabled={busy} onClick={() => void cancel()}>
              {t('shop.mine.cancelConfirm')}
            </Button>
          </>
        }
      />
      <StatusRegion role="alert" tone="danger">
        {refusal}
      </StatusRegion>
    </div>
  );
}
