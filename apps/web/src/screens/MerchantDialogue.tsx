import { MAX_MERCHANT_DIALOGUE_LENGTH, merchantSubmitDialogueInputSchema } from '@oikos/contracts';
import { Button, Info, MessagesSquare, Pencil, RefreshCw, Send, StatusRegion } from '@oikos/ui';
import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { writeToMerchant } from '../api';
import { useCommandRun } from '../command-run';
import { useRows } from '../data';
import { useHouse } from '../house';
import {
  DIALOGUE_COLUMNS,
  marketTotal,
  parseDialogues,
  type MerchantDialogue,
  type MerchantOffer,
} from '../merchants';
import { useMoney } from '../money';

/** Relecture de la réponse du moteur tant qu'un message l'attend, en millisecondes. */
const POLL_MS = 5000;

/**
 * Dialogue libre avec le marchand d'une offre (8.1, 8.4 ; règle 6). Le joueur lui écrit ; le moteur fait lire le message
 * par l'IA, qui prête sa voix au marchand et lit une proposition (quantité, prix par unité) que l'écran montre avec son
 * total, à reprendre dans le formulaire de contre-offre. L'IA ne décide d'aucun prix et ne conclut rien : sa réplique est
 * un texte d'ambiance, et l'écran le dit. IA coupée, plafond ou quota atteint (`AI_UNAVAILABLE`) : l'écran le dit et le
 * formulaire reste la voie du jeu.
 */
export function MerchantDialogue(props: {
  offer: MerchantOffer;
  /** Reprend la proposition lue dans le message : le formulaire s'ouvre avec sa quantité et son prix. */
  onUse: (proposal: { priceOboles: number; quantity: number }) => void;
}) {
  const { offer } = props;
  const { t } = useTranslation();
  const house = useHouse();
  const money = useMoney();
  const { run, busy, refusal, clearRefusal } = useCommandRun('merchants.dialogue.errors');
  const [text, setText] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  // « Réessayer » : l'IA a pu être rouverte, ou le quota du jour renouvelé ; l'API en juge au prochain message.
  const [retried, setRetried] = useState(false);
  const read = useRows<unknown>('my_merchant_dialogues', DIALOGUE_COLUMNS, 'created_at', {
    offer_id: offer.id,
  });
  const dialogue: MerchantDialogue | undefined = (
    read.rows === null ? null : parseDialogues(read.rows)
  )?.get(offer.id);
  const pending = dialogue?.status === 'pending';
  // Le moteur répond à son rythme : la réponse se relit tant qu'elle manque.
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => void read.reload(), POLL_MS);
    return () => clearInterval(timer);
  }, [pending, read.reload]);
  const off = (unavailable || dialogue?.refusal === 'AI_UNAVAILABLE') && !retried;
  const good = t(`goods.${offer.goodId}`, { defaultValue: offer.goodId });
  const input = merchantSubmitDialogueInputSchema.safeParse({ offerId: offer.id, text });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!input.success || busy || pending) return;
    const result = await run(input.data, (key) =>
      writeToMerchant(input.data, house.accessToken, key),
    );
    if (!result) return;
    if (result.ok) {
      setText('');
      await read.reload();
    } else if (result.error.code === 'AI_UNAVAILABLE') {
      setUnavailable(true);
      setRetried(false);
    } else if (result.error.code === 'DIALOGUE_PENDING') await read.reload();
  }

  const proposal = dialogue?.proposal;
  return (
    <section aria-labelledby="merchant-dialogue" className="flex flex-col gap-3 text-sm">
      <h3 id="merchant-dialogue" className="flex items-center gap-2 font-semibold">
        <MessagesSquare aria-hidden="true" className="size-5 text-accent" />
        {t('merchants.dialogue.title')}
      </h3>
      <p className="flex gap-2 rounded-lg bg-info-subtle p-3">
        <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>{t('merchants.dialogue.aiNote')}</span>
      </p>
      {off ? (
        <div className="flex flex-col gap-2">
          <p role="status" className="rounded-lg bg-muted p-3">
            {t('merchants.dialogue.unavailable')}
          </p>
          <Button
            variant="secondary"
            type="button"
            className="self-start"
            icon={<RefreshCw aria-hidden="true" />}
            onClick={() => setRetried(true)}
          >
            {t('merchants.dialogue.retry')}
          </Button>
        </div>
      ) : pending ? (
        <div className="flex flex-col gap-2">
          <p role="status">{t('merchants.dialogue.pending')}</p>
          <Button
            variant="secondary"
            type="button"
            className="self-start"
            icon={<RefreshCw aria-hidden="true" />}
            onClick={() => void read.reload()}
          >
            {t('merchants.dialogue.refresh')}
          </Button>
        </div>
      ) : (
        <form className="flex flex-col gap-2" onSubmit={(event) => void submit(event)}>
          <label className="flex flex-col gap-1">
            <span>{t('merchants.dialogue.label')}</span>
            <textarea
              className="min-h-20 w-full rounded-md border border-border bg-surface px-3 py-2"
              maxLength={MAX_MERCHANT_DIALOGUE_LENGTH}
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                clearRefusal();
              }}
            />
          </label>
          <p className="text-muted-foreground">{t('merchants.dialogue.hint')}</p>
          <Button
            icon={<Send aria-hidden="true" />}
            type="submit"
            className="self-start aria-disabled:opacity-60"
            aria-disabled={busy || !input.success}
          >
            {t('merchants.dialogue.send')}
          </Button>
          <StatusRegion role="alert" tone="danger">
            {refusal}
          </StatusRegion>
        </form>
      )}
      {dialogue?.status === 'answered' && !off && (
        <div className="flex flex-col gap-2">
          {dialogue.reply && (
            <blockquote className="rounded-lg border-l-4 border-accent bg-muted p-3">
              <p>{dialogue.reply}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t('merchants.dialogue.ambience')}
              </p>
            </blockquote>
          )}
          {proposal ? (
            <>
              <p>
                {t('merchants.dialogue.proposal', {
                  quantity: proposal.quantity,
                  good,
                  price: money(proposal.priceOboles),
                  total: money(marketTotal(proposal.priceOboles, proposal.quantity) ?? 0),
                })}
              </p>
              <Button
                variant="secondary"
                type="button"
                className="self-start"
                icon={<Pencil aria-hidden="true" />}
                onClick={() => props.onUse(proposal)}
              >
                {t('merchants.dialogue.use')}
              </Button>
            </>
          ) : (
            dialogue.refusal && <p>{t(`merchants.dialogue.refusals.${dialogue.refusal}`)}</p>
          )}
        </div>
      )}
    </section>
  );
}
