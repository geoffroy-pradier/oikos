import { randomUUID } from 'node:crypto';
import type { Rng } from '@oikos/sim';
import { classify, type Sample } from './stats';

/** Envoie une commande et rend le statut HTTP et le corps de la réponse (`app.request` ou HTTP réel). */
export type Send = (
  user: string,
  command: string,
  body: unknown,
  key: string,
) => Promise<{ status: number; body: { ok?: boolean; data?: unknown; error?: { code?: string } } }>;

export interface SimulatedPlayer {
  user: string;
  houseId: string;
  cityId: string;
  /** Une élection au dépôt des candidatures dans la cité du joueur. */
  electionId: string;
  rng: Rng;
  /** Ordres ouverts du joueur, que l'agora peut annuler. */
  openOrders: string[];
}

/** Une action : une commande de l'agora, de la maison ou de la cité, de poids relatif `weight`. */
interface Action {
  command: string;
  weight: number;
  body: (player: SimulatedPlayer, round: number) => unknown | undefined;
}

/** Transcrit des chiffres hexadécimaux en lettres : un nom de maison n'admet pas de chiffre. */
export const lettersOf = (hex: string) =>
  [...hex.replace(/-/g, '')].map((c) => String.fromCharCode(97 + Number.parseInt(c, 16))).join('');

const order = (player: SimulatedPlayer, side: 'buy' | 'sell') => ({
  cityId: player.cityId,
  goodId: 'wheat',
  side,
  price: player.rng.int(8, 12),
  quantity: player.rng.int(1, 5),
});

/** Le profil d'un joueur : surtout l'agora, un peu la maison, un peu la cité. */
export const ACTIONS: readonly Action[] = [
  { command: 'market.placeOrder', weight: 6, body: (p) => order(p, 'sell') },
  { command: 'market.placeOrder', weight: 6, body: (p) => order(p, 'buy') },
  {
    command: 'market.cancelOrder',
    weight: 2,
    body: (p) => {
      const orderId = p.openOrders.shift();
      return orderId ? { orderId } : undefined;
    },
  },
  {
    command: 'house.rename',
    weight: 1,
    body: (p, round) => ({
      name: `Maison ${lettersOf(p.user.slice(0, 8))} ${lettersOf(round.toString(16))}`,
    }),
  },
  {
    command: 'account.setLocale',
    weight: 1,
    body: (p) => ({ locale: p.rng.pick(['fr', 'en']) }),
  },
  {
    command: 'city.standForElection',
    weight: 1,
    body: (p) => ({ electionId: p.electionId }),
  },
  {
    command: 'city.castVote',
    weight: 1,
    body: (p) => ({ electionId: p.electionId, candidacyId: randomUUID() }),
  },
];

const action0 = (actions: readonly Action[]): Action => {
  const [first] = actions;
  if (!first) throw new Error('Aucune action à tirer');
  return first;
};

/** Tire une action selon ses poids. */
export function pickAction(rng: Rng, actions: readonly Action[] = ACTIONS): Action {
  let draw = rng.int(
    1,
    actions.reduce((sum, action) => sum + action.weight, 0),
  );
  for (const action of actions) {
    draw -= action.weight;
    if (draw <= 0) return action;
  }
  return actions[actions.length - 1] ?? action0(actions);
}

/** Joue `rounds` tours, un à la fois (un joueur attend la réponse avant sa commande suivante). */
export async function play(
  player: SimulatedPlayer,
  rounds: number,
  send: Send,
  thinkMs = 0,
  now: () => number = performance.now.bind(performance),
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<Sample[]> {
  const samples: Sample[] = [];
  for (let round = 0; round < rounds; round += 1) {
    // Pause de 0 à 2 fois `thinkMs` avant chaque action, dont la première : les joueurs ne partent pas ensemble.
    if (thinkMs > 0) await sleep(player.rng.int(0, 2 * thinkMs));
    const action = pickAction(player.rng);
    const body = action.body(player, round);
    if (body === undefined) continue;
    const started = now();
    let outcome: Sample['outcome'] = 'error';
    try {
      const res = await send(player.user, action.command, body, randomUUID());
      outcome = classify(
        res.status,
        res.body.ok ? undefined : (res.body.error?.code ?? 'INTERNAL'),
      );
      const data = res.body.data as { orderId?: string; status?: string } | undefined;
      if (action.command === 'market.placeOrder' && data?.orderId && data.status === 'open')
        player.openOrders.push(data.orderId);
    } catch {
      outcome = 'error';
    }
    samples.push({ command: action.command, ms: now() - started, outcome });
  }
  return samples;
}
