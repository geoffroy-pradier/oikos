import { ArrowUpRight, Button, RefreshCw, Sheet, StatusRegion, Stepper } from '@oikos/ui';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { checkoutShop } from '../api';
import { useCommandRun } from '../command-run';
import { useRows } from '../data';
import { useHouse } from '../house';
import { formatEuros, givesKey, type ShopOffer } from '../shop';
import { useStepperLabels } from '../stepper-labels';
import { SummaryLine } from './SummaryLine';

/** Nom affiché d'une offre : son nom traduit, à défaut celui de son cosmétique, à défaut son identifiant. */
export function useOfferName() {
  const { t } = useTranslation();
  return (offer: ShopOffer) =>
    t(`shop.offers.${offer.id}.name`, {
      defaultValue: t(`cosmetics.${offer.grants[0] ?? ''}`, { defaultValue: offer.id }),
    });
}

/**
 * Après l'ouverture de la commande : le fournisseur paie dans un autre onglet. Ce panneau relit la commande au retour
 * du foyer sur la fenêtre et au bouton « Vérifier mon paiement » ; une commande payée relit les droits (`onPaid`).
 */
function PaymentPending(props: { orderId: string; url: string; onPaid: () => void }) {
  const { t } = useTranslation();
  const read = useRows<{ status: string }>('my_shop_orders', 'id, status', 'created_at', {
    id: props.orderId,
  });
  const { reload } = read;
  const raw = read.rows?.[0]?.status;
  const status = raw === 'paid' || raw === 'failed' ? raw : 'open';
  useEffect(() => {
    const refresh = () => void reload();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [reload]);
  const paid = status === 'paid';
  // `onPaid` change à chaque rendu de l'écran : le garder dans une référence évite de relire les droits sans fin.
  const onPaid = useRef(props.onPaid);
  useEffect(() => {
    onPaid.current = props.onPaid;
  });
  useEffect(() => {
    if (paid) onPaid.current();
  }, [paid]);
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm">{t('shop.pending.text')}</p>
      <a
        href={props.url}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-primary px-4 font-medium text-primary-foreground"
      >
        <ArrowUpRight aria-hidden="true" className="size-4" />
        {t('shop.pending.open')}
      </a>
      <Button
        variant="secondary"
        icon={<RefreshCw aria-hidden="true" />}
        onClick={() => void reload()}
      >
        {t('shop.pending.check')}
      </Button>
      <StatusRegion role="status" tone={paid ? 'success' : status === 'failed' ? 'danger' : 'info'}>
        {t(status === 'open' ? 'shop.pending.open_status' : `shop.pending.${status}`)}
      </StatusRegion>
    </div>
  );
}

/**
 * Achat d'une offre, en feuille (9, ADR 0011), en deux étapes : le récapitulatif, puis les mentions de vente et de
 * rétractation dont la confirmation ouvre la commande au prix vu. L'adresse de paiement rendue s'ouvre dans un nouvel
 * onglet ; la feuille attend l'avis du fournisseur. Un prix changé (`PRICE_CHANGED`) est dit, la feuille reste ouverte ; un
 * droit déjà possédé (`ALREADY_OWNED`) ou un abonnement en cours (`ALREADY_SUBSCRIBED`) aussi, et l'écran relit les droits.
 */
export function ShopPurchaseSheet(props: {
  offer: ShopOffer;
  onClose: () => void;
  /** Prix refusé ou offre retirée : l'écran relit les règles, la feuille montre alors l'offre en vigueur. */
  onStale: () => void;
  /** Les droits ont pu changer : l'écran les relit. */
  onChanged: () => void;
}) {
  const { offer } = props;
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const steps = useStepperLabels();
  const nameOf = useOfferName();
  const { run, busy, refusal } = useCommandRun('shop.errors');
  const [order, setOrder] = useState<{ orderId: string; url: string } | null>(null);
  const price = formatEuros(offer.priceCents, i18n.language);
  const name = nameOf(offer);
  const subscription = offer.kind === 'subscription';

  async function send() {
    const input = { offerId: offer.id, priceCents: offer.priceCents };
    const result = await run(input, (key) => checkoutShop(input, house.accessToken, key));
    if (result && !result.ok && ['PRICE_CHANGED', 'OFFER_NOT_FOUND'].includes(result.error.code))
      props.onStale();
    // Déjà possédé, ou abonnement en cours, acheté depuis un autre onglet (#1317) : l'écran relit droits et commandes.
    if (result && !result.ok && ['ALREADY_OWNED', 'ALREADY_SUBSCRIBED'].includes(result.error.code))
      props.onChanged();
    if (!result?.ok) return;
    setOrder({ orderId: result.data.orderId, url: result.data.checkoutUrl });
    // Ouverture directe quand le navigateur l'admet ; sinon le lien du panneau reste là.
    window.open(result.data.checkoutUrl, '_blank', 'noopener,noreferrer');
  }

  const recap = (
    <dl className="divide-y divide-border-subtle rounded-lg border border-border-subtle px-3 tabular-nums">
      <SummaryLine term={t('shop.sheet.offer')} text={name} />
      <SummaryLine term={t('shop.sheet.gives')} text={t(`shop.gives.${givesKey(offer)}`)} />
      {subscription && (
        <SummaryLine
          term={t('shop.sheet.renewal')}
          text={t('shop.subscription', { count: offer.durationDays ?? 0 })}
        />
      )}
      <SummaryLine term={t('shop.sheet.total')} text={price} strong />
    </dl>
  );
  const terms = (
    <div className="flex flex-col gap-3 text-sm">
      <p>{t('shop.terms')}</p>
      <p>{t('shop.withdrawal')}</p>
      <StatusRegion role="alert" tone="danger">
        {refusal}
      </StatusRegion>
    </div>
  );
  return (
    <Sheet
      open
      onClose={() => !busy && props.onClose()}
      title={t('shop.sheet.title', { name })}
      description={price}
      closeLabel={t('shell.close')}
      closeDisabled={busy}
    >
      {order ? (
        <PaymentPending {...order} onPaid={props.onChanged} />
      ) : (
        <Stepper
          confirming={busy}
          onConfirm={() => void send()}
          labels={{ ...steps, confirm: t('shop.sheet.confirm', { price }) }}
          steps={[
            { id: 'recap', title: t('shop.sheet.stepRecap'), content: recap },
            { id: 'terms', title: t('shop.sheet.stepTerms'), content: terms },
          ]}
        />
      )}
    </Sheet>
  );
}
