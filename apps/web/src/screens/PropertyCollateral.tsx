import { Select } from '@oikos/ui';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useRows } from '../data';
import { useHouse } from '../house';
import { PARK_HOME_COLUMNS, parseParkHomes, type ParkHome } from '../property';
import { LoadProblem, Loading } from './LoadProblem';

/** Garantie en logement choisie par le banquier : un logement détenu du parc public d'une cité. */
export interface PropertyPick {
  cityId: string;
  propertyId: string;
  /** Le logement, tel que la feuille le nomme : taille, numéro et cité. */
  home: string;
}

/** Nom d'un logement du parc : sa taille, son numéro et sa cité. */
export function useHomeName() {
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const number = new Intl.NumberFormat(i18n.language);
  return (home: Pick<ParkHome, 'cityId' | 'sizeId' | 'lot'>) =>
    t('property.describe', {
      size: t(`propertySizes.${home.sizeId}`, { defaultValue: home.sizeId }),
      lot: number.format(home.lot),
      city: house.cityNames[home.cityId] ?? home.cityId,
    });
}

/**
 * Garantie en logement d'une offre de prêt (5.4, #1173) : le banquier choisit une cité, puis l'un des logements qu'y
 * détient une maison, dans le parc public (`city_properties`), qui ne nomme aucun propriétaire ; ceux de sa propre
 * maison n'y sont pas. L'emprunteur le lui désigne, et l'acceptation vérifie qu'il est à lui et libre.
 */
export function PropertyCollateral(props: {
  cityId: string;
  value: PropertyPick | null;
  onCity: (cityId: string) => void;
  onChange: (pick: PropertyPick | null) => void;
}) {
  const { cityId, value, onCity, onChange } = props;
  const { t } = useTranslation();
  const house = useHouse();
  const title = useRef<HTMLParagraphElement>(null);
  const homeName = useHomeName();
  const park = useRows<unknown>('city_properties', PARK_HOME_COLUMNS, 'lot', { city_id: cityId });
  const mine = useRows<{ id: string }>('my_properties', 'id', 'id', { house_id: house.id });
  const own = new Set((mine.rows ?? []).map((row) => row.id));
  const parsed = park.rows === null ? null : parseParkHomes(park.rows);
  const homes = parsed?.filter((home) => !home.forSale && !own.has(home.id)) ?? null;
  const failed = park.failed || (park.rows !== null && parsed === null);

  return (
    <div className="flex flex-col gap-4">
      <p ref={title} tabIndex={-1} className="text-sm text-muted-foreground">
        {t('banks.offer.propertyHint')}
      </p>
      <Select
        label={t('banks.offer.propertyCity')}
        value={cityId}
        onChange={(event) => {
          onCity(event.target.value);
          onChange(null);
        }}
      >
        {Object.keys(house.cityNames).map((id) => (
          <option key={id} value={id}>
            {house.cityNames[id]}
          </option>
        ))}
      </Select>
      {failed && <LoadProblem heading={title} onRetry={park.reload} />}
      {!failed && homes === null && <Loading />}
      {homes?.length === 0 && (
        <p className="rounded-lg bg-muted p-3 text-sm">{t('banks.offer.noHome')}</p>
      )}
      {homes && homes.length > 0 && (
        <Select
          label={t('banks.offer.home')}
          value={value?.cityId === cityId ? value.propertyId : ''}
          onChange={(event) => {
            const home = homes.find((row) => row.id === event.target.value);
            onChange(home ? { cityId, propertyId: home.id, home: homeName(home) } : null);
          }}
        >
          <option value="">{t('banks.offer.chooseHome')}</option>
          {homes.map((home) => (
            <option key={home.id} value={home.id}>
              {homeName(home)}
            </option>
          ))}
        </Select>
      )}
    </div>
  );
}
