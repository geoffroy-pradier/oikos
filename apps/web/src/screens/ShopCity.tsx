import { Card } from '@oikos/ui';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { useCitedHouses } from '../cited-houses';
import { useRows } from '../data';
import { useHouse } from '../house';
import { LoadProblem, Loading } from './LoadProblem';

const ornaments = z.array(
  z.object({
    id: z.string(),
    ornament: z.string(),
    donor_house_id: z.string().nullable(),
    placed_at: z.iso.datetime({ offset: true }),
  }),
);

/**
 * Onglet Cité de la boutique (9, #753) : les ornements que les dons ont posés dans la cité de la maison, avec la maison
 * qui les signe (`public.city_ornaments`, jamais le montant) ; un don anonyme n'est signé de personne, et la signature
 * s'efface avec la maison. Un ornement posé n'a aucun effet de jeu.
 */
export function ShopCity() {
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const read = useRows<unknown>(
    'city_ornaments',
    'id, ornament, donor_house_id, placed_at',
    'placed_at',
    { city_id: house.cityId },
  );
  const parsed = read.rows === null ? null : ornaments.safeParse(read.rows);
  const list = parsed?.success ? parsed.data : null;
  const houses = useCitedHouses(list?.map((row) => row.donor_house_id ?? undefined) ?? null);
  if (read.failed || (parsed && !parsed.success))
    return <LoadProblem onRetry={() => read.reload()} />;
  if (list === null) return <Loading />;
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'long' });
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{t('shop.city.title', { city: house.cityName })}</h2>
      <p className="text-sm text-muted-foreground">{t('shop.city.hint')}</p>
      {houses.failed && <LoadProblem onRetry={houses.reload} />}
      {list.length === 0 ? (
        <p className="text-sm">{t('shop.city.none')}</p>
      ) : (
        <ul
          className="flex flex-col gap-2"
          aria-label={t('shop.city.title', { city: house.cityName })}
        >
          {list.map((row) => (
            <li key={row.id} className="flex flex-col gap-0.5">
              <span className="font-medium">
                {t(`shop.city.ornaments.${row.ornament}`, { defaultValue: row.ornament })}
              </span>
              <span className="text-sm text-muted-foreground">
                {row.donor_house_id === null
                  ? t('shop.city.anonymous', { date: date.format(new Date(row.placed_at)) })
                  : t('shop.city.signed', {
                      house: houses.names?.get(row.donor_house_id) ?? t('shop.city.unknownHouse'),
                      date: date.format(new Date(row.placed_at)),
                    })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
