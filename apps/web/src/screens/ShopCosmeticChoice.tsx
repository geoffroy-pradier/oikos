import { COSMETIC_SLOT, type Cosmetic, type CosmeticSlot } from '@oikos/config/cosmetics';
import { SegmentedControl, StatusRegion } from '@oikos/ui';
import { useTranslation } from 'react-i18next';
import { setHouseCosmetic } from '../api';
import { useCommandRun } from '../command-run';
import { useHouseCosmetics } from '../cosmetics';
import { useHouse } from '../house';

/**
 * Choix du cosmétique porté à un emplacement (9, #753), parmi ceux dont le droit court, ou le dessin de la
 * fondation. `profile.setCosmetic` n'a aucun effet de jeu ; la base vérifie le droit (`NOT_OWNED`).
 */
export function ShopCosmeticChoice(props: { slot: CosmeticSlot; owned: ReadonlySet<Cosmetic> }) {
  const { slot } = props;
  const { t } = useTranslation();
  const house = useHouse();
  const current = useHouseCosmetics(house.id)[slot];
  const { run, busy, refusal } = useCommandRun('shop.errors');
  const mine = [...props.owned].filter((id) => COSMETIC_SLOT[id] === slot);
  if (mine.length === 0)
    return <p className="text-sm text-muted-foreground">{t(`shop.mine.none.${slot}`)}</p>;
  return (
    <div className="flex flex-col gap-2">
      <SegmentedControl
        label={t(`shop.mine.choose.${slot}`)}
        disabled={busy}
        value={current ?? ''}
        options={[
          { value: '', label: t('shop.mine.foundation') },
          ...mine.map((id) => ({ value: id, label: t(`cosmetics.${id}`) })),
        ]}
        onValueChange={(value) => {
          const input = { slot, cosmetic: value === '' ? null : value };
          void run(input, () => setHouseCosmetic(input, house.accessToken));
        }}
      />
      <StatusRegion role="alert" tone="danger">
        {refusal}
      </StatusRegion>
    </div>
  );
}
