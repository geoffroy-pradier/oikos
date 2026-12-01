import {
  Card,
  ChevronRight,
  cn,
  CalendarClock,
  Coins,
  Eye,
  Hammer,
  type Icon,
  KeyRound,
  Landmark,
  ListTodo,
  Users,
} from '@oikos/ui';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { SectionTitle } from './SectionTitle';
import { useRows } from '../data';
import { useGameTime } from '../game-time';
import { OMEN_COLUMNS, parseOmens, pendingOmen } from '../hubris';
import { useHouse } from '../house';
import { openLiturgy, parseMyLiturgies } from '../liturgies';
import { LOAN_COLUMNS, loanAlerts, parseMyLoans } from '../loans';
import { useMoney } from '../money';
import { parseCityLabor } from '../labor';
import { houseAlerts, parseUnhoused, type HouseAlert } from '../property-alerts';
import { GENRE_ICONS } from './liturgy-genre';
import { parseLeases, parseMyProperties, parsePropertyRules } from '../property';

/** Icône et teinte de chaque alerte : un défaut de paiement en danger, un bien à rénover en alerte. */
const KINDS: Record<HouseAlert['kind'], { icon: Icon; tone: string }> = {
  unhoused: { icon: Users, tone: 'bg-danger-subtle text-danger' },
  renovate: { icon: Hammer, tone: 'bg-warning-subtle text-warning' },
  unpaid: { icon: Coins, tone: 'bg-danger-subtle text-danger' },
  leaseTerminated: { icon: KeyRound, tone: 'bg-danger-subtle text-danger' },
};

/**
 * Alertes du tableau de bord (#259) : travailleurs sans logement, bien à rénover ou dont l'entretien est
 * impayé, bail résilié. Rien à signaler, ou une lecture qui n'aboutit pas : la carte se tait, les écrans
 * Personnel et Immobilier disent le détail. Carte « À faire aujourd'hui » (#693) : une ligne par alerte, chacune un
 * lien vers l'écran où y répondre.
 */
export function HouseAlerts({ className }: { className?: string }) {
  const { t, i18n } = useTranslation();
  const house = useHouse();
  const staffRows = useRows<unknown>('my_workforce', 'site_id, city_id, unhoused', 'site_id');
  // Les cités du monde de la maison seulement : la dernière clôture est celle de son monde.
  const laborRows = useRows<unknown>(
    'labor_market',
    'city_id, game_day, supply, employed, unhoused, wage_oboles, lodging_oboles',
    'city_id',
    { city_id: Object.keys(house.cityNames) },
  );
  const rulesRows = useRows<unknown>('property_rules', 'properties', 'properties');
  const mineRows = useRows<unknown>(
    'my_properties',
    'id, city_id, size_id, lot, condition, upkeep_unpaid_since',
    'lot',
  );
  const leaseRows = useRows<unknown>(
    'my_leases',
    'id, property_id, city_id, size_id, lot, tenant_house_id, rent_oboles, end_requested_at, ended_at, ended_day, end_reason',
    'started_at',
  );
  // Liturgie désignée, pas encore échue : toujours la première de la liste, c'est la plus urgente.
  const liturgyRows = useRows<unknown>(
    'my_liturgies',
    'id, city_id, season, genre, due, due_at, status',
    'season',
  );
  // Prêts de la maison : une échéance proche ou un défaut alerte (10).
  const loanRows = useRows<unknown>('my_loans', LOAN_COLUMNS, 'due_at', { house_id: house.id });
  // Présage de Némésis en cours (7.2, #736) : il alerte jusqu'à son règlement.
  const omenRows = useRows<unknown>('my_omens', OMEN_COLUMNS, 'omen_day', { house_id: house.id });
  const now = useGameTime();
  const money = useMoney();
  const liturgy =
    liturgyRows.rows === null
      ? null
      : openLiturgy(parseMyLiturgies(liturgyRows.rows) ?? [], now.getTime());
  const LiturgyIcon = liturgy ? GENRE_ICONS[liturgy.genre] : null;
  const sizes = rulesRows.rows ? parsePropertyRules(rulesRows.rows[0] ?? null) : null;
  const properties = mineRows.rows ? parseMyProperties(mineRows.rows) : null;
  const leases = leaseRows.rows ? parseLeases(leaseRows.rows, house.id) : null;
  const labor = laborRows.rows ? parseCityLabor(laborRows.rows) : null;
  // Sans logement là seulement où l'hébergement coûte : à 0 obole, rien à signaler.
  const staff = staffRows.rows && labor ? parseUnhoused(staffRows.rows, labor) : null;
  const alerts =
    sizes && properties && leases && labor && staff !== null
      ? houseAlerts({
          unhoused: staff,
          properties,
          sizes,
          leases,
          lastCloseDay: Math.max(...[...labor.values()].map((city) => city.gameDay), -1),
        })
      : [];
  const loans =
    loanRows.rows === null ? [] : loanAlerts(parseMyLoans(loanRows.rows) ?? [], now.getTime());
  const omen =
    omenRows.rows === null ? null : pendingOmen(parseOmens(omenRows.rows, house.id) ?? []);
  const total = alerts.length + loans.length + (liturgy ? 1 : 0) + (omen ? 1 : 0);
  if (total === 0) return null;
  const number = new Intl.NumberFormat(i18n.language);
  const describe = (property: { sizeId: string; lot: number; cityId: string }) =>
    t('property.describe', {
      size: t(`propertySizes.${property.sizeId}`, { defaultValue: property.sizeId }),
      lot: number.format(property.lot),
      city: house.cityNames[property.cityId] ?? property.cityId,
    });

  return (
    <Card data-todo className={cn('flex flex-col gap-3', className)}>
      <div className="flex items-center justify-between gap-2">
        <SectionTitle icon={<ListTodo />}>{t('alerts.title')}</SectionTitle>
        <span
          aria-hidden="true"
          className="min-w-6 rounded-full bg-primary-subtle px-2 text-center text-xs leading-6 font-semibold text-primary tabular-nums"
        >
          {number.format(total)}
        </span>
      </div>
      <ul className="flex flex-col gap-2">
        {omen && (
          <li key="omen">
            <Link
              to="/cite/temple"
              className="flex items-center gap-3 rounded-xl bg-surface-raised p-3 transition-colors duration-(--motion-fast) hover:bg-muted"
            >
              <span
                aria-hidden="true"
                className="grid size-9 shrink-0 place-items-center rounded-lg bg-warning-subtle text-warning"
              >
                <Eye className="size-5" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-sm font-medium">{t('alerts.omen')}</span>{' '}
                <span className="text-sm text-muted-foreground">{t('alerts.toTemple')}</span>
              </span>
              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        )}
        {liturgy && (
          <li key="liturgy">
            <Link
              to="/cite/liturgie"
              className="flex items-center gap-3 rounded-xl bg-surface-raised p-3 transition-colors duration-(--motion-fast) hover:bg-muted"
            >
              <span
                aria-hidden="true"
                className="grid size-9 shrink-0 place-items-center rounded-lg bg-warning-subtle text-warning"
              >
                {LiturgyIcon && <LiturgyIcon className="size-5" />}
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-sm font-medium">
                  {t('alerts.liturgy', {
                    genre: t(`liturgy.genres.${liturgy.genre}`),
                    due: money(liturgy.due),
                    date: new Intl.DateTimeFormat(i18n.language, {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    }).format(liturgy.dueAt),
                  })}
                </span>{' '}
                <span className="text-sm text-muted-foreground">{t('alerts.toLiturgy')}</span>
              </span>
              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        )}
        {loans.map(({ kind, loan }) => (
          <li key={`loan:${kind}:${loan.id}`}>
            <Link
              to="/finances"
              className="flex items-center gap-3 rounded-xl bg-surface-raised p-3 transition-colors duration-(--motion-fast) hover:bg-muted"
            >
              <span
                aria-hidden="true"
                className={cn(
                  'grid size-9 shrink-0 place-items-center rounded-lg',
                  kind === 'defaulted'
                    ? 'bg-danger-subtle text-danger'
                    : 'bg-warning-subtle text-warning',
                )}
              >
                {kind === 'defaulted' ? (
                  <Landmark className="size-5" />
                ) : (
                  <CalendarClock className="size-5" />
                )}
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-sm font-medium">
                  {t(`alerts.loan.${kind}`, {
                    lender: t(`finances.debts.lender.${loan.lender}`),
                    owed: money(loan.outstanding),
                    date: new Intl.DateTimeFormat(i18n.language, {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    }).format(loan.dueAt),
                  })}
                </span>{' '}
                <span className="text-sm text-muted-foreground">{t('alerts.toFinances')}</span>
              </span>
              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        ))}
        {alerts.map((alert) => {
          const key =
            alert.kind === 'unhoused'
              ? alert.kind
              : `${alert.kind}:${'lease' in alert ? alert.lease.id : alert.property.id}`;
          const { icon: AlertIcon, tone } = KINDS[alert.kind];
          return (
            <li key={key}>
              <Link
                to={alert.kind === 'unhoused' ? '/personnel' : '/immobilier'}
                className="flex items-center gap-3 rounded-xl bg-surface-raised p-3 transition-colors duration-(--motion-fast) hover:bg-muted"
              >
                <span
                  aria-hidden="true"
                  className={cn('grid size-9 shrink-0 place-items-center rounded-lg', tone)}
                >
                  <AlertIcon className="size-5" />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-sm font-medium">
                    {alert.kind === 'unhoused'
                      ? t('alerts.unhoused', {
                          count: alert.workers,
                          number: number.format(alert.workers),
                        })
                      : t(`alerts.${alert.kind}`, {
                          property: describe('lease' in alert ? alert.lease : alert.property),
                        })}
                  </span>{' '}
                  <span className="text-sm text-muted-foreground">
                    {t(alert.kind === 'unhoused' ? 'alerts.toStaff' : 'alerts.toProperty')}
                  </span>
                </span>
                <ChevronRight
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted-foreground"
                />
              </Link>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
