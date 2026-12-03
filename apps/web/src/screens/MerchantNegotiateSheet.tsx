import { merchantCounterOfferInputSchema } from '@oikos/contracts';
import { Button, MessagesSquare, NumberField, Sheet, StatusRegion, Stepper } from '@oikos/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { counterMerchant } from '../api';
import { useCommandRun } from '../command-run';
import { useMerchantNegotiationRules, useRows } from '../data';
import { useHouse } from '../house';
import {
  counterOutcome,
  marketTotal,
  ROUND_COLUMNS,
  roundsLeft,
  roundsPlayed,
  tradeLimit,
  type CounterOutcome,
  type MerchantOffer,
} from '../merchants';
import { useMoney } from '../money';
import { useStepperLabels } from '../stepper-labels';
import { MerchantDialogue } from './MerchantDialogue';
import { SummaryLine } from './SummaryLine';

/** Réponse du marchand à la dernière contre-offre : son issue, son prix suivant et les tours qui restent. */
interface Answer {
  outcome: CounterOutcome;
  nextPriceOboles: number | null;
  roundsLeft: number;
}

/**
 * Feuille de négociation avec un marchand (8.1, ADR 0011) : la quantité et le prix par unité proposés, puis le
 * récapitulatif chiffré dont la confirmation envoie la contre-offre. Le marchand répond par un texte écrit à la main,
 * selon l'issue (acceptée, refusée, dernier tour du jour), avec son prix suivant et les tours qui restent : la feuille
 * reste ouverte après un refus, et se ferme sur le marché conclu, que l'écran annonce. Le formulaire est la voie du jeu
 * en toute circonstance, IA coupée ou non. Dès l'ouverture, la feuille dit les tours qui restent aujourd'hui sur l'offre,
 * et ne propose le dialogue que si l'usage est ouvert (`merchant_negotiation_rules`, `my_merchant_rounds`, #1233) ; une
 * lecture en échec n'ôte rien : l'API juge seule.
 */
export function MerchantNegotiateSheet(props: {
  offer: MerchantOffer;
  cityName: string;
  free: number | null;
  treasury: number | null;
  onClose: () => void;
  onDone: (message: string) => Promise<unknown>;
  onRefused: () => Promise<unknown>;
}) {
  const { offer, cityName, free, treasury } = props;
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const money = useMoney();
  const steps = useStepperLabels();
  const number = new Intl.NumberFormat(i18n.language);
  const { run, busy, refusal, clearRefusal } = useCommandRun('merchants.errors');
  const [quantity, setQuantity] = useState<number | null>(null);
  const [price, setPrice] = useState<number | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);
  // Tours restants : ceux de la dernière réponse, plus frais que la lecture faite à l'ouverture de la feuille.
  const [answered, setAnswered] = useState<number | null>(null);
  const negotiation = useMerchantNegotiationRules();
  const rounds = useRows<unknown>('my_merchant_rounds', ROUND_COLUMNS, 'offer_id', {
    house_id: house.id,
    offer_id: offer.id,
  });
  const left =
    answered ??
    roundsLeft(
      negotiation.rules?.roundsPerDay ?? null,
      rounds.rows === null ? null : roundsPlayed(rounds.rows, house.id, offer.id),
    );
  // Sans section de négociation dans la configuration en vigueur, l'API refuserait toute contre-offre.
  const closed = negotiation.rules !== null && negotiation.rules.roundsPerDay === null;
  // Usage coupé : pas de champ de dialogue. Lecture en échec : le champ reste, et l'API dit si l'IA répond.
  const dialogueOpen = negotiation.rules ? negotiation.rules.dialogueOpen : negotiation.failed;
  // Une réponse reçue, le formulaire est remonté à zéro pour la proposition suivante.
  const [round, setRound] = useState(0);
  const selling = offer.side === 'buy';
  const key = selling ? 'sell' : 'buy';
  const good = t(`goods.${offer.goodId}`, { defaultValue: offer.goodId });
  const merchant = t(`merchants.models.${offer.model}`, {
    defaultValue: t('merchants.models.unknown'),
  });
  const input = merchantCounterOfferInputSchema.safeParse({
    offerId: offer.id,
    quantity,
    priceOboles: price,
  });
  const limit = tradeLimit(offer, price !== null && price >= 1 ? price : 1, free, treasury);
  const valid = input.success && input.data.quantity <= limit;
  const total = input.success ? (marketTotal(input.data.priceOboles, input.data.quantity) ?? 0) : 0;
  const edit = (change: () => void) => {
    change();
    clearRefusal();
  };

  async function send() {
    if (!input.success || !valid) return;
    const result = await run(input.data, (idempotency) =>
      counterMerchant(input.data, house.accessToken, idempotency),
    );
    if (!result) return;
    if (!result.ok) {
      await props.onRefused();
      return;
    }
    const outcome = counterOutcome(result.data);
    const reply = t(`merchants.counter.reply.${outcome}`, {
      price: money(result.data.nextPriceOboles ?? 0),
    });
    if (outcome === 'accepted') {
      props.onClose();
      await props.onDone(
        t('merchants.counter.done', {
          reply,
          quantity: number.format(input.data.quantity),
          good,
          price: money(input.data.priceOboles),
          amount: money(result.data.trade?.oboles ?? total),
        }),
      );
      return;
    }
    setAnswer({
      outcome,
      nextPriceOboles: result.data.nextPriceOboles,
      roundsLeft: result.data.roundsLeft,
    });
    setAnswered(result.data.roundsLeft);
    await props.onRefused();
  }

  const field = {
    locale: i18n.language,
    min: 1,
    labels: {
      decrement: t('controls.decrement'),
      increment: t('controls.increment'),
      all: t('controls.all'),
      shortcuts: t('controls.shortcuts'),
    },
    messages: {
      unreadable: t('controls.unreadable'),
      ambiguous: t('controls.ambiguous'),
      notInteger: t('controls.notInteger'),
      belowMin: t('controls.belowMin', { min: number.format(1) }),
    },
  };
  const proposeStep = (
    <div className="flex flex-col gap-4">
      <dl className="divide-y divide-border-subtle rounded-lg border border-border-subtle px-3 tabular-nums">
        <SummaryLine
          term={t('merchants.offer.price')}
          text={t('merchants.offer.perUnit', { price: money(offer.priceOboles) })}
        />
        <SummaryLine term={t('merchants.offer.remaining')} text={number.format(offer.remaining)} />
        {selling && free !== null && (
          <SummaryLine
            term={t('merchants.trade.free', { city: cityName })}
            text={number.format(free)}
          />
        )}
        {!selling && treasury !== null && (
          <SummaryLine term={t('merchants.trade.treasury')} text={money(treasury)} />
        )}
      </dl>
      {limit < 1 ? (
        <p className="rounded-lg bg-muted p-3 text-sm">
          {offer.remaining === 0
            ? t('merchants.offer.exhausted')
            : t(`merchants.trade.${key}.none`, { city: cityName, good })}
        </p>
      ) : (
        <>
          <NumberField
            {...field}
            id="counter-quantity"
            label={t(`merchants.trade.${key}.quantity`)}
            hint={
              limit >= 1
                ? t('merchants.trade.quantityHint', { max: number.format(limit) })
                : undefined
            }
            {...(limit >= 1 ? { max: limit } : {})}
            value={quantity}
            onValueChange={(next) => edit(() => setQuantity(next))}
          />
          <NumberField
            {...field}
            id="counter-price"
            label={t('merchants.counter.price')}
            value={price}
            shortcuts={false}
            onValueChange={(next) => edit(() => setPrice(next))}
          />
        </>
      )}
      <p className="text-sm text-muted-foreground">{t('merchants.counter.note')}</p>
    </div>
  );
  const recapStep = (
    <div className="flex flex-col gap-3">
      {valid && input.success && (
        <>
          <p className="font-medium">
            {t(`merchants.counter.${key}.recap`, {
              quantity: number.format(input.data.quantity),
              good,
              merchant,
              price: money(input.data.priceOboles),
            })}
          </p>
          <dl className="divide-y divide-border-subtle rounded-lg border border-border-subtle px-3 tabular-nums">
            <SummaryLine term={t('merchants.counter.price')} text={money(input.data.priceOboles)} />
            <SummaryLine term={t(`merchants.trade.${key}.total`)} text={money(total)} strong />
            <SummaryLine
              term={t('merchants.offer.price')}
              text={t('merchants.offer.perUnit', { price: money(offer.priceOboles) })}
            />
          </dl>
          <p className="text-sm text-muted-foreground">{t('merchants.counter.recapNote')}</p>
        </>
      )}
      <StatusRegion role="alert" tone="danger">
        {refusal}
      </StatusRegion>
    </div>
  );

  return (
    <Sheet
      open
      onClose={() => !busy && props.onClose()}
      title={t('merchants.counter.title')}
      description={t('merchants.trade.where', { merchant, city: cityName })}
      closeLabel={t('shell.close')}
      closeDisabled={busy}
    >
      {/* Région présente avant son texte : la réponse du marchand s'annonce quand elle paraît. */}
      <div role="status" className="empty:hidden">
        {answer && (
          <blockquote className="mb-4 rounded-lg border-l-4 border-accent bg-muted p-3">
            <p>
              {t(`merchants.counter.reply.${answer.outcome}`, {
                price: money(answer.nextPriceOboles ?? 0),
              })}
            </p>
          </blockquote>
        )}
      </div>
      {answer ? (
        <div className="flex flex-col gap-4">
          <p className="text-sm tabular-nums">
            {answer.roundsLeft > 0
              ? t('merchants.counter.roundsLeft', { count: answer.roundsLeft })
              : t('merchants.counter.noRoundLeft')}
          </p>
          {answer.roundsLeft > 0 && (
            <Button
              icon={<MessagesSquare aria-hidden="true" />}
              onClick={() => {
                // Le prix suivant du marchand est la base de la proposition suivante, que le joueur reprend à sa guise.
                setPrice(answer.nextPriceOboles);
                setAnswer(null);
                setRound(round + 1);
              }}
            >
              {t('merchants.counter.again')}
            </Button>
          )}
        </div>
      ) : closed || left === 0 ? (
        <p className="rounded-lg bg-muted p-3 text-sm">
          {closed ? t('merchants.counter.closed') : t('merchants.counter.noRoundLeft')}
        </p>
      ) : (
        <>
          {left !== null && (
            <p className="mb-4 text-sm tabular-nums">
              {t('merchants.counter.roundsLeft', { count: left })}
            </p>
          )}
          {dialogueOpen && (
            <details className="mb-4 rounded-lg border border-border-subtle p-3">
              <summary className="cursor-pointer font-medium">
                {t('merchants.dialogue.open')}
              </summary>
              <div className="mt-3">
                <MerchantDialogue
                  offer={offer}
                  onUse={(proposal) => {
                    // La proposition lue dans le message remplit le formulaire, que le joueur relit avant d'envoyer.
                    setQuantity(proposal.quantity);
                    setPrice(proposal.priceOboles);
                    setRound(round + 1);
                  }}
                />
              </div>
            </details>
          )}
          <Stepper
            key={round}
            confirming={busy}
            onConfirm={() => void send()}
            labels={{
              ...steps,
              confirm: t('merchants.counter.confirm', { amount: money(valid ? total : 0) }),
            }}
            steps={[
              {
                id: 'propose',
                title: t('merchants.counter.stepPropose'),
                content: proposeStep,
                valid,
              },
              { id: 'recap', title: t('merchants.trade.stepRecap'), content: recapStep },
            ]}
          />
        </>
      )}
    </Sheet>
  );
}
