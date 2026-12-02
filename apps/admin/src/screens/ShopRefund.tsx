import type { AdminShopOrder } from '@oikos/contracts';
import { Button, Sheet, Undo2, X } from '@oikos/ui';
import { useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { adminCommand } from '../api';
import { ignoreHeldEnter } from '../keyboard';
import { CONTROL } from '../ui';
import { Notice } from './Moderation';

/** Longueur maximale du motif, celle de la commande (`adminRefundOrderInputSchema`). */
const REASON_MAX_CHARS = 500;

/**
 * Demande de remboursement d'une commande payée (`admin.refundOrder`, #754), dans une feuille : la confirmation nomme la
 * commande, le compte et le montant, et demande un motif. Le foyer va d'abord au geste sans effet ; Entrée tenue ne
 * confirme rien. La même demande renvoyée après une panne réutilise sa clé d'idempotence.
 */
export function ShopRefund({
  order,
  accessToken,
  onClose,
  onDone,
}: {
  order: AdminShopOrder | null;
  accessToken: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [reason, setReason] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const pending = useRef<{ intent: string; key: string } | null>(null);
  const euros = new Intl.NumberFormat(i18n.language, { style: 'currency', currency: 'EUR' });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!order) return;
    setInvalid(reason.trim() === '');
    if (reason.trim() === '') return document.getElementById('shop-refund-reason')?.focus();
    const input = { orderId: order.id, reason: reason.trim() };
    const intent = JSON.stringify(input);
    if (pending.current?.intent !== intent) pending.current = { intent, key: crypto.randomUUID() };
    setBusy(true);
    setNotice(null);
    try {
      const reply = await adminCommand(
        'admin.refundOrder',
        input,
        accessToken,
        pending.current.key,
      );
      // Sans réponse lisible, l'issue est inconnue : la même demande garde sa clé.
      if (reply.ok || reply.code !== 'INTERNAL') pending.current = null;
      if (reply.ok) {
        setReason('');
        onDone();
      } else
        setNotice({
          kind: 'alert',
          text: t([`shop.refundErrors.${reply.code}`, 'shop.refundErrors.INTERNAL']),
        });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open={order !== null}
      onClose={() => !busy && (setNotice(null), setInvalid(false), onClose())}
      closeDisabled={busy}
      closeLabel={t('shop.close')}
      title={t('shop.refundTitle')}
    >
      {order && (
        <form
          onSubmit={(event) => void submit(event)}
          onKeyDown={ignoreHeldEnter}
          className="flex flex-col gap-3"
        >
          <Notice notice={notice} />
          <p id="shop-refund-confirm">
            {t('shop.refundConfirm', {
              order: order.id,
              account: order.userId,
              amount: euros.format(order.priceCents / 100),
            })}
          </p>
          <label htmlFor="shop-refund-reason" className="font-medium">
            {t('shop.refundReason')}
          </label>
          <textarea
            id="shop-refund-reason"
            className={`${CONTROL} min-h-28 py-2.5`}
            maxLength={REASON_MAX_CHARS}
            aria-invalid={invalid ? true : undefined}
            aria-describedby="shop-refund-hint"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
          <p id="shop-refund-hint" className="text-sm text-muted-foreground">
            {t('shop.refundHint')}
          </p>
          {invalid && (
            <p role="alert" className="text-sm font-semibold text-danger">
              {t('shop.refundReasonInvalid')}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            {/* Le foyer va au geste sans effet : Entrée redoublée ne rembourse rien. */}
            <Button
              icon={<X aria-hidden="true" />}
              autoFocus
              variant="secondary"
              disabled={busy}
              onClick={() => (setNotice(null), setInvalid(false), onClose())}
            >
              {t('shop.cancel')}
            </Button>
            <Button
              icon={<Undo2 aria-hidden="true" />}
              type="submit"
              disabled={busy}
              aria-describedby="shop-refund-confirm"
            >
              {t('shop.refundSubmit')}
            </Button>
          </div>
        </form>
      )}
    </Sheet>
  );
}
