import { createHash } from 'node:crypto';
import type { GameConfig, LoadedConfig } from '@oikos/config';
import type { PaymentProvider } from '@oikos/payments';
import {
  domainEventSchema,
  type AdminRole,
  type CommandError,
  type DomainEvent,
} from '@oikos/contracts';
import {
  sanctionRefusal,
  transactionConflict,
  violatedConstraint,
  type Db,
  type GameDatabase,
} from '@oikos/db';
import { sql, type ControlledTransaction } from 'kysely';
import type { z } from 'zod';

export type CommandResult<T> = { ok: true; data: T } | { ok: false; error: CommandError };

export interface CommandContext {
  /** Transaction de la commande : toute écriture passe par elle. */
  trx: Db;
  /** Compte authentifié, tiré du jeton, jamais de l'entrée. */
  userId: string;
  /** Déclare un événement de domaine, enregistré si la commande réussit. */
  emit(event: DomainEvent): void;
  /** Configuration active à l'arrivée de la commande : seule source des valeurs d'équilibrage. */
  config: GameConfig;
  /**
   * Instant de la commande, lu sur l'horloge de la base (début de la transaction), tronqué à la milliseconde :
   * une colonne écrite à `now()` (microsecondes) se compare à `now()` dans la requête, pas à cette valeur (#611).
   */
  now: Date;
  /**
   * Configuration active à un instant, lue dans la transaction de la commande (aucune autre connexion) :
   * `configAt(now)` est la version en vigueur à l'instant de la base, même si une clôture est passée
   * depuis le chargement de `config`, fait avant la transaction à l'horloge de l'API (#234).
   * Une commande lit cette version et une seule : `configAt(now)` rend toujours la même, et c'est elle que le journal
   * des commandes garde (`config_version_id`, #1467) ; une commande qui l'appelle ne lit donc pas `config`.
   */
  configAt(at: Date): Promise<GameConfig>;
  /** Rôle d'administration du compte, pour une commande d'administration ; `null` sinon. */
  adminRole: AdminRole | null;
  /** Réglages de l'API, tirés de son environnement au démarrage. */
  settings: ApiSettings;
}

export interface ApiSettings {
  /** Monde de test : l'auteur d'une version de configuration peut la programmer lui-même (15.2). */
  allowSelfReview: boolean;
  /** Nouvel essai sur conflit entre transactions ; absent : `DEFAULT_RETRY`. */
  retry?: RetrySettings;
  /** Limite technique du calendrier des événements d'Olympe ; absente : 1 000 (réglée plus bas par les tests). */
  maxAdminEvents?: number;
  /** Fournisseur de paiement (`PAYMENT_PROVIDER`, ADR 0015) ; absent : la boutique est fermée (`SHOP_CLOSED`). */
  payments?: PaymentProvider;
}
/** Réglages par défaut : ceux de la production. */
export const DEFAULT_SETTINGS: ApiSettings = { allowSelfReview: false };

/**
 * Nouvel essai d'une commande dont la transaction échoue en interblocage (40P01) ou en échec de sérialisation
 * (40001), que PostgreSQL a annulée en entier (#333). Réglage technique de l'API, tiré de son environnement
 * (`API_COMMAND_MAX_ATTEMPTS`, `API_COMMAND_RETRY_DELAY_MS`, voir `.env.example`) : pas une valeur d'équilibrage.
 */
export interface RetrySettings {
  /** Essais au plus, le premier compris : 1 n'en fait aucun nouveau. */
  maxAttempts: number;
  /** Attente avant le n-ième nouvel essai : n fois `delayMs`, plus un tirage uniforme entre 0 et `delayMs`. */
  delayMs: number;
}
export const DEFAULT_RETRY: RetrySettings = { maxAttempts: 3, delayMs: 50 };

/** Réglages du nouvel essai tirés de l'environnement ; une variable absente prend la valeur par défaut. */
export function retryFromEnv(env: Record<string, string | undefined>): RetrySettings {
  const read = (name: string, fallback: number, min: number) => {
    const raw = env[name] ?? String(fallback);
    const value = /^\d{1,5}$/.test(raw) ? Number(raw) : Number.NaN;
    if (!(value >= min)) throw new Error(`${name} must be an integer of at least ${min}`);
    return value;
  };
  return {
    maxAttempts: read('API_COMMAND_MAX_ATTEMPTS', DEFAULT_RETRY.maxAttempts, 1),
    delayMs: read('API_COMMAND_RETRY_DELAY_MS', DEFAULT_RETRY.delayMs, 0),
  };
}

/**
 * Charge la configuration active à un instant (`createConfigLoader(db).at`), sur la connexion donnée
 * (la transaction d'une commande), sinon sur le pool.
 */
export type ConfigSource = (at: Date, executor?: Db) => Promise<LoadedConfig>;

export interface CommandDefinition<I = unknown, O = unknown> {
  name: string;
  input: z.ZodType<I>;
  output: z.ZodType<O>;
  /** Codes d'erreur métier que la commande peut rendre (documentation du contrat). */
  errors: readonly string[];
  /**
   * Commande d'administration : rôles autorisés. Le compte doit porter l'un d'eux dans `admin.roles` et
   * sa session avoir passé la double authentification, sinon `FORBIDDEN` (refus journalisé).
   */
  admin?: readonly AdminRole[];
  /**
   * Le journal ne garde de l'entrée que sa taille et l'empreinte de sa forme canonique, comme pour une commande
   * d'administration refusée : le texte d'un joueur (message, 6.6) n'y est pas écrit. Une empreinte n'est pas
   * un secret : celle d'un texte court se devine par essais (ADR 0002). Le rejeu d'une clé compare toujours
   * l'entrée, par cette empreinte, sans tenir compte de l'ordre des clés.
   */
  redactInput?: boolean;
  /**
   * Champ que le journal ne garde pas quand la commande est refusée avec ce code (#1419) : le nom qu'un filtre de
   * vocabulaire (`MESSAGE_REJECTED`) a refusé. Le reste de l'entrée (capital, droit) y reste, et après un succès l'entrée
   * est complète : le nom y est aussi dans la table du jeu. `path` va du premier niveau de l'entrée au champ. Le rejeu
   * d'une clé accepte l'entrée sans ce champ : la même clé, envoyée de nouveau avec un autre nom, rend le premier refus.
   */
  redactOnRefusal?: { code: string; path: readonly string[] };
  /**
   * Données personnelles de l'entrée (#750) : ces clés de premier niveau sont retirées de l'entrée avant le journal, qui
   * ne les garde ni en clair ni dans l'empreinte (celle d'un mois et d'une année de naissance se devinerait en quelques
   * milliers d'essais). La réponse ne doit pas les porter non plus. Le rejeu d'une clé compare l'entrée sans elles :
   * la même clé, envoyée de nouveau avec une autre valeur de ces seuls champs, rend la première réponse.
   */
  personalFields?: readonly string[];
  /**
   * Sanctions qui refusent la commande (#275), relues en base à chaque commande. Par défaut, une commande de jeu
   * est refusée à un compte suspendu ou exclu (`SUSPENDED`) ; `chat` la refuse aussi à un compte réduit au
   * silence (`SILENCED`) ; `exempt` ne la refuse jamais (l'appel d'une sanction, et l'annulation d'un ordre, qui ne
   * crée rien : #528). Une commande d'administration n'y est pas soumise : son rôle, relu de même, en décide.
   */
  moderation?: 'chat' | 'exempt';
  /** Erreurs métier déduites d'une contrainte de la base, qui fait foi sous concurrence. */
  errorByConstraint?: Record<string, CommandError>;
  handler(context: CommandContext, input: I): Promise<CommandResult<O>>;
}

export const defineCommand = <I, O>(definition: CommandDefinition<I, O>) => definition;

export interface CommandRequest {
  userId: string;
  /** Niveau d'assurance de la session ; absent : session simple. */
  aal?: 'aal1' | 'aal2';
  idempotencyKey: string;
  input: unknown;
}

export interface CommandOutcome {
  response: CommandResult<unknown>;
  /** Vrai si la réponse vient du journal : la commande n'a pas été exécutée une seconde fois. */
  replayed: boolean;
}

const failure = (code: string, message: string, fields?: string[]): CommandResult<never> => ({
  ok: false,
  error: fields ? { code, message, fields } : { code, message },
});

/**
 * Ce que les journaux du processus gardent d'une erreur de base (#1295) : sa classe, son code, les noms du schéma, de
 * la table, de la colonne et de la contrainte, et trois champs anodins (routine, indication, position dans la requête).
 * Ni son message, ni son détail (« Failing row contains… », « Key (…)=(…) »), ni sa pile, qui peuvent porter les valeurs
 * de la ligne. Toute autre erreur est rendue telle quelle.
 */
export function errorWithoutData(error: unknown): unknown {
  if (typeof error !== 'object' || error === null || !('severity' in error)) return error;
  const fields = [
    'name',
    'severity',
    'code',
    'schema',
    'table',
    'column',
    'constraint',
    'routine',
    'hint',
    'position',
  ] as const;
  const kept = fields.map((field) => [field, (error as Record<string, unknown>)[field]] as const);
  return Object.fromEntries(kept.filter(([, value]) => typeof value === 'string'));
}

/** Forme canonique d'une valeur JSON : clés triées. Postgres ne conserve pas l'ordre des clés d'un `jsonb`. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

const sameJson = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);

/**
 * Sanction en vigueur qui refuse une commande au compte, lue par la condition partagée avec le moteur
 * (`sanctionRefusal`, #563) : une suspension ou une exclusion validée (`SUSPENDED`), sinon un silence si la commande
 * écrit dans la discussion (`SILENCED`).
 */
async function moderationRefusal(
  trx: Db,
  command: CommandDefinition,
  userId: string,
): Promise<CommandResult<never> | null> {
  if (command.admin || command.moderation === 'exempt') return null;
  const refusal = await sanctionRefusal(trx, userId, { speech: command.moderation === 'chat' });
  if (refusal === 'SUSPENDED') return failure('SUSPENDED', 'This account is suspended.');
  return refusal === 'SILENCED' ? failure('SILENCED', 'This account is silenced.') : null;
}

/** Entrée journalisée à la place d'une entrée que Postgres ne peut pas stocker. */
const UNSTORABLE_INPUT = '{"unstorable":true}';

/**
 * Texte JSON de l'entrée et sa forme canonique (clés triées), ou `null` si elle ne peut pas être stockée en
 * `jsonb` : caractère nul, demi-paire de substitution isolée, imbrication trop profonde pour la sérialiser
 * ou pour la mettre sous forme canonique (`canonicalJson`, récursive, atteint la limite de la pile avant
 * `JSON.stringify`). Le journal doit pouvoir s'écrire quelle que soit l'entrée reçue : rien ici ne lève.
 */
export function storableInput(input: unknown): { text: string; canonical: string } | null {
  try {
    const text = JSON.stringify(input ?? null);
    if (/\\u(0000|d[89a-f][0-9a-f]{2})/i.test(text)) return null;
    return { text, canonical: canonicalJson(input) };
  } catch {
    return null;
  }
}

/** Entrée telle que le journal la voit : sans les données personnelles d'un objet (`personalFields`). */
export function journalInput(input: unknown, personalFields: readonly string[] = []): unknown {
  if (
    personalFields.length === 0 ||
    typeof input !== 'object' ||
    input === null ||
    Array.isArray(input)
  )
    return input;
  return Object.fromEntries(Object.entries(input).filter(([key]) => !personalFields.includes(key)));
}

/** Copie de l'entrée sans le champ du chemin donné (`redactOnRefusal`) ; l'entrée elle-même si le chemin n'y est pas. */
export function withoutPath(input: unknown, path: readonly string[]): unknown {
  const [head, ...rest] = path;
  if (head === undefined || typeof input !== 'object' || input === null || Array.isArray(input))
    return input;
  if (!Object.hasOwn(input, head)) return input;
  const record = input as Record<string, unknown>;
  if (rest.length === 0)
    return Object.fromEntries(Object.entries(record).filter(([k]) => k !== head));
  return { ...record, [head]: withoutPath(record[head], rest) };
}

const forbiddenResponse = () =>
  failure('FORBIDDEN', 'Administrator role and two-factor session required.');

/** Texte JSON de l'entrée, ou `null` si elle ne peut pas être stockée (voir `storableInput`). */
export function storableJson(input: unknown): string | null {
  return storableInput(input)?.text ?? null;
}

/**
 * Exécute une commande : une transaction, une clé d'idempotence, une ligne de journal, des événements.
 * - Réussite : effets, événements et ligne `ok` sont validés ensemble.
 * - Erreur métier : les effets éventuels sont annulés, la ligne `rejected` est validée (la clé est consommée).
 * - Erreur inattendue : tout est annulé, une ligne `failed` sans clé est écrite à part (la clé reste utilisable).
 * - Interblocage ou échec de sérialisation (#333) : la base a tout annulé, journal et événements compris ; tout est
 *   rejoué, configuration, horloge et verrou de la clé compris, jusqu'à `retry.maxAttempts` essais. Un essai annulé
 *   n'écrit rien, pas même une trace : seule l'issue du dernier est journalisée et rendue. Si une requête de même
 *   clé a validé entre-temps, le nouvel essai rend sa réponse, en rejeu. Au-delà, erreur inattendue.
 */
export async function executeCommand(
  db: Db,
  command: CommandDefinition,
  request: CommandRequest,
  loadConfig: ConfigSource,
  settings: ApiSettings = DEFAULT_SETTINGS,
): Promise<CommandOutcome> {
  const { maxAttempts, delayMs } = settings.retry ?? DEFAULT_RETRY;
  const startedAt = performance.now();
  for (let attempt = 1; ; attempt += 1) {
    const retryable = attempt < maxAttempts;
    const outcome = await attemptCommand(
      db,
      command,
      request,
      loadConfig,
      settings,
      startedAt,
      retryable,
    );
    if (outcome) return outcome;
    // Attente croissante, tirée au hasard : deux commandes annulées ensemble ne se recroisent pas au même instant.
    await new Promise((resolve) => setTimeout(resolve, (attempt + Math.random()) * delayMs));
  }
}

/** Un essai d'une commande ; `null` si la base l'a annulé sur un conflit et qu'un nouvel essai est permis. */
async function attemptCommand(
  db: Db,
  command: CommandDefinition,
  { userId, aal, idempotencyKey, input }: CommandRequest,
  loadConfig: ConfigSource,
  settings: ApiSettings,
  startedAt: number,
  retryable: boolean,
): Promise<CommandOutcome | null> {
  const duration = () => Math.round(performance.now() - startedAt);
  // Le journal ne voit jamais les données personnelles : ni l'entrée journalisée, ni son empreinte, ni le rejeu.
  const storable = storableInput(journalInput(input, command.personalFields));
  const loggedInput = storable?.text ?? UNSTORABLE_INPUT;
  // Entrée d'une commande d'administration refusée ou en panne avant le contrôle du rôle : le journal n'en
  // garde que la taille et l'empreinte. Sans cela, un compte sans rôle remplirait le journal (en ajout
  // seul) avec des corps de la taille d'une configuration.
  // Empreinte de la forme canonique (clés triées), comme la comparaison des entrées journalisées en clair : la
  // même entrée, clés dans un autre ordre, se rejoue sous la même clé.
  // Calculée par `storableInput`, qui ne lève pas : une entrée trop profonde est journalisée comme non stockable.
  const canonicalInput = storable?.canonical ?? UNSTORABLE_INPUT;
  const redactedInput = JSON.stringify({
    redacted: true,
    bytes: Buffer.byteLength(canonicalInput),
    sha256: createHash('sha256').update(canonicalInput).digest('hex'),
  });
  let authorized = !command.admin;
  // Entrée d'un refus qui doit taire le nom refusé (`redactOnRefusal`) : sans ce champ, et rien d'autre en moins.
  const refusal = command.redactOnRefusal;
  const refusedStorable = refusal
    ? storableInput(withoutPath(journalInput(input, command.personalFields), refusal.path))
    : null;
  const refusedInput = refusedStorable?.text ?? loggedInput;
  const replayInputs = [loggedInput, redactedInput, refusedInput];
  const inputLogged = (code?: string) =>
    !authorized || command.redactInput
      ? redactedInput
      : code !== undefined && code === refusal?.code
        ? refusedInput
        : loggedInput;
  let trx: ControlledTransaction<GameDatabase> | undefined;
  // Contexte porté au journal, que la commande réussisse, soit refusée ou tombe en panne.
  const context: {
    aal: 'aal1' | 'aal2';
    admin_role: string | null;
    config_version_id: string | null;
  } = { aal: aal ?? 'aal1', admin_role: null, config_version_id: null };
  // Version en vigueur à l'instant de la transaction, lue une fois : elle remplace au journal celle chargée avant.
  let inForce: Promise<LoadedConfig> | undefined;
  try {
    // Chargée avant la transaction : le chargeur lit par le pool, jamais pendant qu'on tient une connexion.
    // Journalisée, sauf si la commande lit la version de l'instant de sa transaction (`configAt(now)`).
    const { config, id: configVersionId } = await loadConfig(new Date());
    context.config_version_id = configVersionId;
    trx = await db.startTransaction().setIsolationLevel('read committed').execute();
    // Deux requêtes portant la même clé s'exécutent l'une après l'autre : la seconde rejoue la première.
    // (Suppose le niveau READ COMMITTED, fixé ci-dessus : la seconde doit voir la ligne validée par la première.)
    const clock = await sql<{ now: Date }>`
      select now() as now, pg_advisory_xact_lock(hashtextextended(${`${userId}:${idempotencyKey}`}, 0))
    `.execute(trx);
    const now = clock.rows[0]?.now;
    if (!now) throw new Error('The database returned no clock');
    // Le rôle est relu en base à chaque commande : un rôle retiré cesse d'agir immédiatement. Relu avant le rejeu
    // (#1095) : un rôle retiré ou une session sans second facteur ne relit pas la réponse d'une commande
    // d'administration journalisée sous la même clé.
    const adminRole = command.admin
      ? ((
          await trx
            .selectFrom('admin.roles')
            .select('role')
            .where('user_id', '=', userId)
            .executeTakeFirst()
        )?.role ?? null)
      : null;
    context.admin_role = adminRole;
    const forbidden =
      command.admin !== undefined &&
      (aal !== 'aal2' || !adminRole || !command.admin.includes(adminRole));
    const previous = await trx
      .selectFrom('game.command_log')
      .select(['command', 'input', 'response'])
      .where('user_id', '=', userId)
      .where('idempotency_key', '=', idempotencyKey)
      .executeTakeFirst();
    if (previous) {
      await trx.rollback().execute();
      const sameInput = replayInputs.some((text) => sameJson(previous.input, JSON.parse(text)));
      if (previous.command !== command.name || !sameInput) {
        const message = 'This idempotency key was already used for another command or input.';
        return { response: failure('IDEMPOTENCY_KEY_REUSED', message), replayed: false };
      }
      // Sans ligne nouvelle : la clé est déjà prise par la ligne qui aurait été rejouée.
      if (forbidden) return { response: forbiddenResponse(), replayed: false };
      return { response: previous.response as CommandResult<unknown>, replayed: true };
    }

    const events: DomainEvent[] = [];
    let response: CommandResult<unknown>;
    const parsed = command.input.safeParse(input);
    // La sanction est relue en base à chaque commande, comme le rôle : levée ou finie, elle cesse d'agir.
    const sanctioned = await moderationRefusal(trx, command, userId);
    if (forbidden) {
      response = forbiddenResponse();
    } else if (sanctioned) {
      response = sanctioned;
    } else if (((authorized = true), storable === null)) {
      response = failure('VALIDATION_FAILED', 'Input cannot be stored.');
    } else if (!parsed.success) {
      const fields = [...new Set(parsed.error.issues.map((issue) => issue.path.join('.')))];
      response = failure('VALIDATION_FAILED', 'Invalid input.', fields);
    } else {
      const effects = await trx.savepoint('command').execute();
      try {
        response = await command.handler(
          {
            trx: effects,
            userId,
            emit: (event) => events.push(domainEventSchema.parse(event)),
            config,
            now,
            configAt: async (at) => {
              if (at.getTime() !== now.getTime()) return (await loadConfig(at, effects)).config;
              inForce ??= loadConfig(at, effects).then((loaded) => {
                context.config_version_id = loaded.id;
                return loaded;
              });
              return (await inForce).config;
            },
            adminRole,
            settings,
          },
          parsed.data,
        );
        if (response.ok) response = { ok: true, data: command.output.parse(response.data) };
      } catch (error) {
        const mapped = command.errorByConstraint?.[violatedConstraint(error) ?? ''];
        if (!mapped) throw error;
        response = { ok: false, error: mapped };
      }
      // Une commande refusée ne laisse aucun effet, même si elle avait commencé à écrire.
      if (!response.ok) await effects.rollbackToSavepoint('command').execute();
    }

    const logged = await trx
      .insertInto('game.command_log')
      .values({
        user_id: userId,
        command: command.name,
        idempotency_key: idempotencyKey,
        input: inputLogged(response.ok ? undefined : response.error.code),
        status: response.ok ? 'ok' : 'rejected',
        error_code: response.ok ? null : response.error.code,
        response: JSON.stringify(response),
        duration_ms: duration(),
        ...context,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    if (response.ok && events.length > 0) {
      await trx
        .insertInto('game.domain_events')
        .values(
          events.map((event) => ({
            command_id: logged.id,
            type: event.type,
            payload: JSON.stringify(event.payload),
          })),
        )
        .execute();
    }
    try {
      await trx.commit().execute();
    } catch (error) {
      // Contrôle de la base à la validation (déclencheur différé) : tout est annulé, journal compris. Un
      // refus que la commande connaît reste une erreur métier, avec sa ligne « rejected » écrite à part,
      // sous la même clé et le même verrou : le rejeu rend le même refus.
      const mapped = command.errorByConstraint?.[violatedConstraint(error) ?? ''];
      if (!mapped) throw error;
      await trx.rollback().execute();
      const rejected: CommandResult<unknown> = { ok: false, error: mapped };
      return await db.transaction().execute(async (log): Promise<CommandOutcome> => {
        await sql`select pg_advisory_xact_lock(hashtextextended(${`${userId}:${idempotencyKey}`}, 0))`.execute(
          log,
        );
        const written = await log
          .insertInto('game.command_log')
          .values({
            user_id: userId,
            command: command.name,
            idempotency_key: idempotencyKey,
            input: inputLogged(mapped.code),
            status: 'rejected',
            error_code: mapped.code,
            response: JSON.stringify(rejected),
            duration_ms: duration(),
            ...context,
          })
          .onConflict((conflict) => conflict.columns(['user_id', 'idempotency_key']).doNothing())
          .returning('id')
          .executeTakeFirst();
        if (written) return { response: rejected, replayed: false };
        // Une requête de même clé attendait le verrou, que l'échec a libéré : elle s'est exécutée et sa
        // ligne fait foi, comme pour tout rejeu (son effet est validé, notre refus ne l'est pas).
        const stored = await log
          .selectFrom('game.command_log')
          .select(['command', 'input', 'response'])
          .where('user_id', '=', userId)
          .where('idempotency_key', '=', idempotencyKey)
          .executeTakeFirstOrThrow();
        const sameInput = replayInputs.some((text) => sameJson(stored.input, JSON.parse(text)));
        if (stored.command !== command.name || !sameInput) {
          const message = 'This idempotency key was already used for another command or input.';
          return { response: failure('IDEMPOTENCY_KEY_REUSED', message), replayed: false };
        }
        return { response: stored.response as CommandResult<unknown>, replayed: true };
      });
    }
    return { response, replayed: false };
  } catch (error) {
    // Sur une connexion morte (session fermée par la base), l'annulation échoue à son tour : la base a
    // déjà tout annulé. Ce second échec ne doit pas empêcher la réponse ni la trace d'audit.
    if (trx && !trx.isCommitted && !trx.isRolledBack)
      await trx
        .rollback()
        .execute()
        .catch((rollbackError: unknown) =>
          console.error(`Command ${command.name}: rollback failed`, rollbackError),
        );
    // Conflit entre transactions : rien n'est validé, rien n'est écrit ; l'appelant rejoue la commande entière.
    const conflict = transactionConflict(error);
    if (conflict && retryable) {
      // Texte guetté par la garde des tests d'intégration (`conflicts.integration-fixtures.ts`).
      console.warn(`Command ${command.name}: transaction conflict ${conflict}, retrying`);
      return null;
    }
    // Une commande dont le journal tait l'entrée la tait aussi dans les journaux du processus (#1295).
    const hidesInput = command.redactInput === true || (command.personalFields?.length ?? 0) > 0;
    console.error(`Command ${command.name} failed`, hidesInput ? errorWithoutData(error) : error);
    const response = failure('INTERNAL', 'Unexpected error.');
    // Trace d'audit hors transaction, sans clé : la commande pourra être retentée avec la même clé.
    await db
      .insertInto('game.command_log')
      .values({
        user_id: userId,
        command: command.name,
        idempotency_key: null,
        input: authorized && !command.redactInput ? loggedInput : redactedInput,
        status: 'failed',
        error_code: 'INTERNAL',
        response: JSON.stringify(response),
        duration_ms: duration(),
        ...context,
      })
      .execute()
      .catch((logError: unknown) => console.error('Audit log write failed', logError));
    return { response, replayed: false };
  }
}
