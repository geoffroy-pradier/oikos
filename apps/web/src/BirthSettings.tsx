import { AGE_RULES } from '@oikos/config/age';
import { BIRTH_YEAR_MIN, birthSchema } from '@oikos/contracts';
import { Button, Check, Select } from '@oikos/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { correctBirth, declareBirth } from './api';
import { useRows } from './data';

interface BirthRow {
  birth_year: number;
  birth_month: number;
}
const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const KNOWN_ERRORS = [
  'BIRTH_REQUIRED',
  'BIRTH_NOT_YOUNGER',
  'BIRTH_IN_FUTURE',
  'BIRTH_NOT_DECLARED',
  'BIRTH_ALREADY_DECLARED',
  'TOO_YOUNG',
];

/**
 * Naissance déclarée du compte (#1227), dans les Réglages : lue par `public.my_birth`, corrigée vers un âge plus jeune
 * par `account.correctBirth`. La vieillir passe par l'équipe. Un compte sans déclaration en fait une, aux bornes de la
 * fondation, par `account.declareBirth` (#1319 ; docs/specs/18-indicateurs-risques-conformite.md, Conformité).
 */
export function BirthSettings({ accessToken }: { accessToken: string }) {
  const { t, i18n } = useTranslation();
  const { rows, failed, reload } = useRows<BirthRow>(
    'my_birth',
    'birth_year, birth_month',
    'birth_year',
  );
  const [choice, setChoice] = useState({ month: '', year: '' });
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [done, setDone] = useState<'declared' | 'corrected' | null>(null);
  const [busy, setBusy] = useState(false);
  const monthName = (month: number) =>
    new Intl.DateTimeFormat(i18n.language, { month: 'long', timeZone: 'UTC' }).format(
      Date.UTC(2000, month - 1, 15),
    );
  const current = rows?.[0];

  let body;
  if (!rows) {
    body = (
      <p role={failed ? 'alert' : 'status'} className="text-sm text-muted-foreground">
        {failed ? t('shell.birth.loadFailed') : t('app.loading')}
      </p>
    );
  } else {
    const submit = async (event: React.FormEvent) => {
      event.preventDefault();
      setDone(null);
      const birth = { year: Number(choice.year), month: Number(choice.month) };
      if (choice.month === '' || choice.year === '') return setErrorCode('BIRTH_REQUIRED');
      if (!birthSchema.safeParse(birth).success) return setErrorCode('BIRTH_IN_FUTURE');
      // Même sens que la commande et la base : seule une naissance plus tardive rajeunit la déclaration.
      if (current && birth.year * 12 + birth.month <= current.birth_year * 12 + current.birth_month)
        return setErrorCode('BIRTH_NOT_YOUNGER');
      setErrorCode(null);
      setBusy(true);
      // L'âge minimal se compte au fuseau du jeu : la commande en décide (`TOO_YOUNG`), comme à la fondation.
      const answer = current
        ? await correctBirth({ birth }, accessToken)
        : await declareBirth({ birth }, accessToken);
      setBusy(false);
      if (!answer.ok) {
        setErrorCode(answer.error.code);
        // Déclarée entre-temps, d'un autre appareil : relue, elle s'affiche et le formulaire, vidé, la corrige.
        if (answer.error.code === 'BIRTH_ALREADY_DECLARED') {
          setChoice({ month: '', year: '' });
          await reload();
        }
        return;
      }
      setChoice({ month: '', year: '' });
      setDone(current ? 'corrected' : 'declared');
      await reload();
    };
    const errorText = errorCode
      ? t(`shell.birth.errors.${KNOWN_ERRORS.includes(errorCode) ? errorCode : 'INTERNAL'}`, {
          age: AGE_RULES.minimumAge,
        })
      : undefined;
    // Le refus se dit sous un seul champ : l'année si elle seule manque, le mois sinon.
    const errorOn = errorCode === 'BIRTH_REQUIRED' && choice.month !== '' ? 'year' : 'month';
    const years = Array.from(
      { length: new Date().getFullYear() - Math.max(current?.birth_year ?? 0, BIRTH_YEAR_MIN) + 1 },
      (_, index) => new Date().getFullYear() - index,
    );
    const field = (part: 'month' | 'year', values: number[], label: (v: number) => string) => (
      <Select
        id={`settings-birth-${part}`}
        label={t(`shell.birth.${part}`)}
        aria-describedby="settings-birth-why"
        error={errorText && errorOn === part ? errorText : undefined}
        value={choice[part]}
        onChange={(event) => {
          setChoice({ ...choice, [part]: event.target.value });
          setErrorCode(null);
          setDone(null);
        }}
      >
        <option value="">{t('shell.birth.choose')}</option>
        {values.map((value) => (
          <option key={value} value={String(value)}>
            {label(value)}
          </option>
        ))}
      </Select>
    );
    body = (
      <form className="flex flex-col gap-3" onSubmit={(event) => void submit(event)} noValidate>
        {current ? (
          <p>
            {t('shell.birth.declared', {
              birth: `${monthName(current.birth_month)} ${current.birth_year}`,
            })}
          </p>
        ) : (
          <p>{t('shell.birth.none')}</p>
        )}
        <p id="settings-birth-why" className="text-sm text-muted-foreground">
          {current
            ? t('shell.birth.why')
            : t('shell.birth.whyDeclare', { minimum: AGE_RULES.minimumAge })}
        </p>
        <div className="grid grid-cols-2 gap-3">
          {field('month', MONTHS, monthName)}
          {field('year', years, String)}
        </div>
        <Button
          type="submit"
          variant="secondary"
          icon={<Check aria-hidden="true" />}
          loading={busy}
        >
          {current ? t('shell.birth.correct') : t('shell.birth.declare')}
        </Button>
        <p role="status" className="text-sm text-muted-foreground">
          {done ? t(`shell.birth.${done}Done`) : ''}
        </p>
      </form>
    );
  }
  return (
    <section aria-labelledby="settings-birth-title" className="flex flex-col gap-2">
      <h3 id="settings-birth-title" className="text-sm font-medium">
        {t('shell.birth.title')}
      </h3>
      {body}
    </section>
  );
}
