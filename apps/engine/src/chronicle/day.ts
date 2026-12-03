import { domainEventSchema, type DomainEventType } from '@oikos/contracts';
import type { Db } from '@oikos/db';
import {
  dailyCloseAt,
  type ChronicleInputEvent,
  type ChronicleWorldEvent,
  type DayClock,
} from '@oikos/sim';
import { sql } from 'kysely';
import { z } from 'zod';

const TYPES: DomainEventType[] = [
  'TradeExecuted',
  'VoyageArrived',
  'CargoLostAtSea',
  'ArchonElected',
  'DecreeAdopted',
  'DecreeRejected',
  'DecreeApplied',
  'DecreeLapsed',
  'LeagueFounded',
  'LeagueJoined',
  'LeagueLeft',
  'ConflictDeclared',
  'ConflictEnded',
  'GamesConcluded',
];
// Ce que l'étape de population écrit au journal de la clôture : avant et après, par classe et par cité. Un journal
// illisible (un nombre négatif ou non entier compris) ne dit rien de la population : il ne bloque pas le monde.
const people = z.number().int().nonnegative().max(100_000_000);
const populationSummary = z.object({
  npcPopulation: z.object({
    classes: z.array(z.object({ city: z.string(), before: people, after: people })),
  }),
});

export interface ChronicleClose {
  game_day: number;
  close_at: Date;
  finished_at: Date;
  config_version_id: string;
  summary: unknown;
}

export interface ChronicleDay {
  /** Événements de domaine de la journée, toutes cités du monde, dans leur ordre d'émission. */
  events: ChronicleInputEvent[];
  /** Événements du monde commencés pendant la journée. */
  worldEvents: ChronicleWorldEvent[];
  /** Habitants d'une cité avant et après la clôture, `null` si la clôture n'en a rien dit. */
  population: (citySlug: string) => { before: number; after: number } | null;
}

/**
 * Ce qui s'est passé dans un monde depuis la clôture précédente jusqu'à `close`, résultats de celle-ci compris
 * (#271) : les événements de domaine des cités du monde écrits entre la fin des deux clôtures, les événements du
 * monde commencés depuis le jour de la précédente, le changement de version de configuration entre les deux
 * clôtures, et la population du journal de la clôture. Sans clôture précédente (monde neuf), la journée qui
 * précède, sans changement de configuration. Les cités sont désignées par leur identifiant court.
 */
export async function readChronicleDay(
  trx: Db,
  worldId: string,
  close: ChronicleClose,
  cities: readonly { id: string; slug: string }[],
  clock: DayClock,
): Promise<ChronicleDay> {
  const previous = await trx
    .selectFrom('game.daily_closes')
    .select(['game_day', 'close_at', 'finished_at', 'config_version_id'])
    .where('world_id', '=', worldId)
    .where('game_day', '<', close.game_day)
    .orderBy('game_day', 'desc')
    .limit(1)
    .executeTakeFirst();
  // Sans clôture précédente (monde neuf), la journée qui précède celle-ci.
  const fromDay = previous?.game_day ?? close.game_day - 1;
  const from = previous?.finished_at ?? dailyCloseAt(fromDay, clock);
  const slugs = new Map(cities.map((city) => [city.id, city.slug]));
  const slug = (id: string) => slugs.get(id) ?? '';

  const read = await trx
    .selectFrom('game.domain_events')
    .select(['type', 'payload', 'created_at'])
    .where('type', 'in', TYPES)
    // Les seules cités du monde, lues dans la base : celle de l'événement, ou l'arrivée d'un voyage ; ou le monde
    // lui-même, pour les Jeux de l'Olympiade (#748).
    .where(
      sql<boolean>`(coalesce(payload ->> 'cityId', payload ->> 'toCityId') = any(${[...slugs.keys()]}::text[])
        or payload ->> 'worldId' = ${worldId})`,
    )
    .where('created_at', '>=', from)
    .where('created_at', '<', close.finished_at)
    .orderBy('seq')
    .execute();
  const events = read.flatMap(({ type, payload, created_at: at }) => {
    const parsed = domainEventSchema.safeParse({ type, payload });
    return parsed.success ? [{ ...parsed.data, at }] : [];
  });
  // Premier de chaque épreuve des Jeux (#748) : une maison à nommer, ou une cité.
  const champions = events.flatMap((e) =>
    e.type === 'GamesConcluded' ? e.payload.results.filter((result) => result.rank === 1) : [],
  );
  const electedIds = [
    ...events.flatMap((e) => (e.type === 'ArchonElected' ? [e.payload.houseId] : [])),
    ...champions.flatMap((result) => result.houseId ?? []),
  ];
  // Galères d'escorte (#740) : un convoi compte pour une arrivée, celle du navire escorté (#1152). L'événement ne dit pas
  // qu'un voyage escorte un autre ; la base le dit, pour les arrivées écrites avant comme après.
  const arrivedIds = events.flatMap((e) =>
    e.type === 'VoyageArrived' ? [e.payload.voyageId] : [],
  );
  const escorts = new Set(
    arrivedIds.length === 0
      ? []
      : (
          await trx
            .selectFrom('game.voyages')
            .select('id')
            .where('world_id', '=', worldId)
            .where('id', 'in', arrivedIds)
            .where('escorted_voyage_id', 'is not', null)
            .execute()
        ).map((voyage) => voyage.id),
  );
  const houses = new Map(
    electedIds.length === 0
      ? []
      : (
          await trx
            .selectFrom('game.houses')
            .select(['id', 'name'])
            .where('world_id', '=', worldId)
            .where('id', 'in', electedIds)
            .execute()
        ).map((house) => [house.id, house.name]),
  );
  const input = events.flatMap((event): ChronicleInputEvent[] => {
    switch (event.type) {
      case 'TradeExecuted': {
        const { cityId, goodId, price, quantity } = event.payload;
        return [{ type: 'trade', cityId: slug(cityId), goodId, price, quantity }];
      }
      case 'VoyageArrived': {
        const { voyageId, toCityId, fromCityId } = event.payload;
        if (escorts.has(voyageId)) return [];
        return [{ type: 'arrival', cityId: slug(toCityId), fromCityId: slug(fromCityId) }];
      }
      case 'CargoLostAtSea': {
        // Compté par route, vers la cité d'arrivée : la maison n'est pas lue, la chronique ne la nomme pas.
        const { toCityId, fromCityId } = event.payload;
        return [{ type: 'loss', cityId: slug(toCityId), fromCityId: slug(fromCityId) }];
      }
      case 'ArchonElected': {
        const { cityId, houseId, votes } = event.payload;
        // Introuvable : sans nom, la chronique ne la nomme pas.
        const houseName = houses.get(houseId) ?? '';
        return [{ type: 'election', cityId: slug(cityId), houseName, votes }];
      }
      case 'DecreeAdopted':
      case 'DecreeRejected': {
        const outcome = event.type === 'DecreeAdopted' ? 'adopted' : 'rejected';
        const { cityId, model, votesFor, votesAgainst } = event.payload;
        return [{ type: 'decree', cityId: slug(cityId), model, outcome, votesFor, votesAgainst }];
      }
      case 'DecreeApplied':
      case 'DecreeLapsed': {
        const outcome = event.type === 'DecreeApplied' ? 'applied' : 'lapsed';
        const { cityId, decree } = event.payload;
        return [{ type: 'decree', cityId: slug(cityId), model: decree.model, outcome }];
      }
      case 'LeagueFounded':
      case 'LeagueJoined': {
        const change = event.type === 'LeagueFounded' ? 'founded' : 'joined';
        return [
          {
            type: 'league',
            cityId: slug(event.payload.cityId),
            leagueName: event.payload.name,
            change,
          },
        ];
      }
      case 'LeagueLeft': {
        const { cityId, name, reason, dissolved } = event.payload;
        const change = reason === 'dissolved' ? 'dissolved' : dissolved ? 'leftDissolved' : 'left';
        return [{ type: 'league', cityId: slug(cityId), leagueName: name, change }];
      }
      case 'ConflictDeclared':
      case 'ConflictEnded': {
        // Chaque cité des deux camps (#741) : face à la cible pour le camp qui déclare, face à la cité qui déclare sinon.
        const { kind, cityId, targetCityId, targetLeague, declarers, targets } = event.payload;
        const change = event.type === 'ConflictDeclared' ? 'declared' : event.payload.outcome;
        const fact = (city: string, opponentCityId: string | null, opponentLeague: string | null) =>
          ({
            type: 'conflict',
            cityId: slug(city),
            kind,
            change,
            opponentCityId,
            opponentLeague,
          }) as const;
        return [
          ...declarers.map((city) =>
            fact(
              city,
              targetCityId && slug(targetCityId),
              targetCityId ? null : (targetLeague?.name ?? null),
            ),
          ),
          ...targets.map((city) => fact(city, slug(cityId), null)),
        ];
      }
      case 'GamesConcluded':
        // Les Jeux du monde, annoncés dans la chronique de chacune de ses cités ; une maison introuvable n'est pas nommée.
        return event.payload.results
          .filter((result) => result.rank === 1)
          .flatMap((result) => {
            const houseName = result.houseId === null ? null : (houses.get(result.houseId) ?? '');
            if (houseName === '' || (houseName === null && result.cityId === null)) return [];
            const winnerCityId = result.cityId === null ? null : slug(result.cityId);
            return cities.map((city) => ({
              type: 'games' as const,
              cityId: city.slug,
              event: result.event,
              houseName,
              winnerCityId,
            }));
          });
      default:
        return [];
    }
  });
  // La version que la clôture a lue n'est plus celle de la précédente : une nouvelle version entre en vigueur.
  // Une programmation annulée, ou qui remet la même version, ne change rien et n'est pas annoncée.
  if (previous && previous.config_version_id !== close.config_version_id)
    input.push({ type: 'configScheduled', activateAt: close.close_at.getTime() });
  const worldEvents: ChronicleWorldEvent[] = (
    await trx
      .selectFrom('game.world_events')
      .select(['model', 'city_id', 'other_city_id', 'good_id'])
      .where('world_id', '=', worldId)
      .where('start_day', '>', fromDay)
      .where('start_day', '<=', close.game_day)
      .execute()
  ).map((event) => ({
    model: event.model,
    cityId: slug(event.city_id),
    otherCityId: event.other_city_id === null ? null : slug(event.other_city_id),
    goodId: event.good_id,
  }));
  const summary = populationSummary.safeParse(close.summary);
  const classes = summary.success ? summary.data.npcPopulation.classes : [];
  const population = (citySlug: string) => {
    const own = classes.filter((row) => row.city === citySlug);
    const sum = (key: 'before' | 'after') => own.reduce((total, row) => total + row[key], 0);
    return own.length > 0 ? { before: sum('before'), after: sum('after') } : null;
  };
  return { events: input, worldEvents, population };
}
