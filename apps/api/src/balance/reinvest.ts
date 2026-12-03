import { cityHasPort } from '@oikos/config';
import { cash, closeOf, config, recipeOf, wageOf, worstLodging, type City } from './city';
import { datePurchase, dateShip } from './dates';
import type { Housing } from './housing';
import { assertAdmitted, upkeepOf, type Seller } from './strategy';
import { worldConfig } from './world';

/*
 * Réinvestissement du surplus (#1150, docs/specs/05-economie.md 5.5) : une maison sur `REINVEST_EVERY` dépense chaque
 * matin, après sa production et son logement, tout ce que sa trésorerie garde au-delà de `RESERVE_DAYS` jours de ses
 * dépenses courantes, en biens que la cité détient (jusqu'à en détenir `ESTATES_MAX`) et en navires neufs (au plus
 * `FLEET_MAX`), achetés à la cité : leur prix est détruit, et leur entretien chaque jour. Elle ne paie donc plus de
 * liturgie sur ce surplus. Les sites de son portefeuille, elle les acquiert déjà (`morning`) ; elle n'en ajoute pas : un
 * site de plus prendrait des travailleurs qu'un autre portefeuille attend, et sa récolte ferait bouger les prix que le
 * banc borne. Ses biens sont loués comme les autres (`housingMorning`), ses navires restent à quai. Ce sont des choix de
 * stratégie du banc, pas de l'équilibrage du jeu.
 */
/** Une maison des cités sur `REINVEST_EVERY`, au rang `REINVEST_RANK`, réinvestit son surplus. */
export const REINVEST_EVERY = 4;
const REINVEST_RANK = 2;
/** Navires marchands que la configuration vend : la galère d'escorte, sans soute, n'en est pas. */
const MERCHANT_SHIPS = config.ships.classes.filter((each) => each.capacityUnits > 0);
/** Jours de dépenses courantes (sites, travailleurs, biens, loyers, navires) qu'elle garde : ceux du logement. */
const RESERVE_DAYS = 10;
/**
 * Navires qu'elle achète au plus. Ils restent à quai, et chacun coûte son entretien chaque jour sans rien rapporter : sans
 * borne, une maison en a acheté trente, leur entretien a vidé sa trésorerie, et, à court, elle a vendu sa production au
 * plancher (au banc à douze cités, le charbon de trois cités à 0,7 fois la référence, et la marge de `burn_charcoal`
 * sous la moitié de la médiane).
 */
export const FLEET_MAX = 1;

/**
 * Biens qu'elle détient au plus, ceux de son logement compris. Un bien s'use depuis l'ouverture de la partie et se
 * rénove avec des biens du marché (4.5), qu'elle paie au prix de rénovation, au-dessus de ce que paient les PNJ : les
 * biens de la cité, achetés même un par matin, passent ensemble sous leur seuil. Sans borne, les douze biens d'une maison
 * de Halos se sont rénovés en deux jours, et le blé de leur rénovation a manqué aux thètes (au banc à douze cités,
 * 94,61 % de leurs besoins le jour 23).
 */
export const ESTATES_MAX = 4;

/** Biens que la cité offre à une maison qui en détient déjà `estates` : aucun au-delà de `ESTATES_MAX`. */
export const propertiesOnOffer = <T>(vacant: readonly T[], estates: number) =>
  estates < ESTATES_MAX ? vacant : [];

/** Navires que la cité offre à une maison qui en a déjà acheté `bought` : aucun sans port, ni au-delà de `FLEET_MAX`. */
export const shipsOnOffer = (port: boolean, bought: number) =>
  port && bought < FLEET_MAX ? MERCHANT_SHIPS : [];

/** Vrai si la maison de rang `rank`, parmi les `housesCount` maisons des cités (jamais un armateur), réinvestit. */
export const reinvests = (rank: number, housesCount: number) =>
  rank < housesCount && rank % REINVEST_EVERY === REINVEST_RANK;

/** Ce que les maisons ont acheté de leur surplus, et les navires qu'elles entretiennent depuis. */
export interface Reinvest {
  properties: number;
  propertyOboles: number;
  ships: number;
  shipOboles: number;
  /** Navires achetés, par maison, et instant de jeu de leur achat : leur entretien est dû dès la clôture suivante. */
  fleet: { houseId: string; classId: string; boughtAt: Date }[];
}
export const newReinvest = (): Reinvest => ({
  properties: 0,
  propertyOboles: 0,
  ships: 0,
  shipOboles: 0,
  fleet: [],
});

export type Asset =
  | { kind: 'property'; propertyId: string; priceOboles: number }
  | { kind: 'ship'; classId: string; costOboles: number };

/**
 * Achat suivant d'une maison qui réinvestit `spendable` oboles : le bien le plus cher que la cité détient, ou la classe
 * de navire marchand la plus chère, qu'elle peut payer ; le genre qu'elle préfère (`prefer`) s'il y en a un, l'autre
 * sinon. À prix égal, le premier bien par taille puis par lot, la première classe par identifiant.
 */
export function chooseAsset(input: {
  spendable: number;
  vacant: readonly { propertyId: string; sizeId: string; lot: number; priceOboles: number }[];
  ships: readonly { id: string; purchaseCostOboles: number }[];
  prefer: Asset['kind'];
}): Asset | undefined {
  const property = [...input.vacant]
    .filter((each) => each.priceOboles <= input.spendable)
    .sort(
      (a, b) =>
        b.priceOboles - a.priceOboles ||
        (a.sizeId < b.sizeId ? -1 : a.sizeId > b.sizeId ? 1 : a.lot - b.lot),
    )[0];
  const ship = [...input.ships]
    .filter((each) => each.purchaseCostOboles <= input.spendable)
    .sort((a, b) => b.purchaseCostOboles - a.purchaseCostOboles || (a.id < b.id ? -1 : 1))[0];
  const assets: Asset[] = [
    ...(property
      ? [
          {
            kind: 'property' as const,
            propertyId: property.propertyId,
            priceOboles: property.priceOboles,
          },
        ]
      : []),
    ...(ship
      ? [{ kind: 'ship' as const, classId: ship.id, costOboles: ship.purchaseCostOboles }]
      : []),
  ];
  return assets.find((asset) => asset.kind === input.prefer) ?? assets[0];
}

const shipClass = (classId: string) => {
  const found = config.ships.classes.find((candidate) => candidate.id === classId);
  if (!found) throw new Error(`Unknown ship class ${classId}`);
  return found;
};

/** Entretien quotidien des navires achetés avant `close` (tous, sans `close`), d'une maison ou de toutes. */
export const fleetUpkeepDue = (
  reinvest: Reinvest,
  filter: { close?: Date; houseId?: string } = {},
) =>
  reinvest.fleet
    .filter(
      (ship) =>
        (filter.close === undefined || ship.boughtAt < filter.close) &&
        (filter.houseId === undefined || ship.houseId === filter.houseId),
    )
    .reduce((sum, ship) => sum + shipClass(ship.classId).dailyUpkeepOboles, 0);

const sizeOf = (sizeId: string) => {
  const size = worldConfig.properties.sizes.find((candidate) => candidate.id === sizeId);
  if (!size) throw new Error(`Unknown property size ${sizeId}`);
  return size;
};

/** Dépenses courantes d'un jour de la maison : sites et travailleurs (au pire prix), biens, loyers et navires. */
async function outgoingsOf(city: City, house: Seller, reinvest: Reinvest) {
  const owned = await city.db
    .selectFrom('game.properties')
    .select('size_id')
    .where('owner_house_id', '=', house.houseId)
    .execute();
  const rents = await city.db
    .selectFrom('game.leases')
    .select('rent_oboles')
    .where('tenant_house_id', '=', house.houseId)
    .where('ended_at', 'is', null)
    .execute();
  const perWorker = wageOf(city) + worstLodging(city);
  return (
    house.sites.reduce(
      (sum, site) => sum + upkeepOf(site.recipeId) + recipeOf(site.recipeId).workers * perWorker,
      0,
    ) +
    owned.reduce((sum, row) => sum + sizeOf(row.size_id).dailyUpkeepOboles, 0) +
    rents.reduce((sum, row) => sum + Number(row.rent_oboles), 0) +
    fleetUpkeepDue(reinvest, { houseId: house.houseId })
  );
}

/**
 * Matinée d'une maison qui réinvestit, après son logement, une fois son portefeuille de sites acquis : tant que sa
 * trésorerie au-delà de `RESERVE_DAYS` jours de
 * dépenses paie un bien de la cité ou un navire, elle l'achète, l'un puis l'autre (`chooseAsset`). Les commandes sont
 * celles du jeu ; les dates de l'achat sont ramenées à `now`. Les biens rejoignent ceux du logement (`housing.estates`),
 * dont le banc compte l'entretien ; l'entretien des navires, `fleetUpkeepDue`.
 */
export async function reinvestMorning(
  city: City,
  house: Seller,
  now: Date,
  reinvest: Reinvest,
  housing: Housing,
) {
  // Le surplus est ce qui reste une fois son portefeuille de sites acquis : avant, sa dotation va à ses sites.
  if (house.sites.length < house.role.sites.length) return;
  const port = cityHasPort(city.played.cities.find((each) => each.id === city.slug));
  for (;;) {
    const bought = reinvest.fleet.filter((ship) => ship.houseId === house.houseId).length;
    const estates = housing.estates.filter((estate) => estate.houseId === house.houseId).length;
    const spendable =
      (await cash(city, house.houseId)) - RESERVE_DAYS * (await outgoingsOf(city, house, reinvest));
    const vacant = (
      await city.db
        .selectFrom('game.properties')
        .select(['id', 'size_id', 'lot'])
        .where('city_id', '=', city.cityId)
        .where('owner_house_id', 'is', null)
        .execute()
    ).map((row) => ({
      propertyId: row.id,
      sizeId: row.size_id,
      lot: row.lot,
      priceOboles: sizeOf(row.size_id).purchasePriceOboles,
    }));
    const asset = chooseAsset({
      spendable,
      vacant: propertiesOnOffer(vacant, estates),
      ships: shipsOnOffer(port, bought),
      prefer: estates > bought ? 'ship' : 'property',
    });
    if (!asset) return;
    if (asset.kind === 'property') {
      const done = await city.send(house.user, 'property.buy', {
        propertyId: asset.propertyId,
        expectedPriceOboles: asset.priceOboles,
      });
      assertAdmitted(done, false, 'property.buy');
      await datePurchase(city, asset.propertyId, now);
      housing.estates.push({ houseId: house.houseId, sizeId: done.data.sizeId, acquiredAt: now });
      reinvest.properties += 1;
      reinvest.propertyOboles += asset.priceOboles;
    } else {
      const done = await city.send(house.user, 'ship.acquire', {
        classId: asset.classId,
        expectedCostOboles: asset.costOboles,
      });
      assertAdmitted(done, false, 'ship.acquire');
      await dateShip(city, done.data.shipId, now);
      reinvest.fleet.push({ houseId: house.houseId, classId: asset.classId, boughtAt: now });
      reinvest.ships += 1;
      reinvest.shipOboles += asset.costOboles;
    }
    house.fleetUpkeep = fleetUpkeepDue(reinvest, { houseId: house.houseId });
  }
}

/** Entretien de navire dû à la clôture du jour `day` pour les navires des maisons qui réinvestissent. */
export const reinvestUpkeepDue = (world: City, reinvest: Reinvest, day: number) =>
  fleetUpkeepDue(reinvest, { close: closeOf(world, day) });
