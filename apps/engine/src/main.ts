import { dbCallStore, fakeProvider } from '@oikos/ai';
import { createConfigLoader, ensureInitialConfig, INITIAL_CONFIG } from '@oikos/config';
import { createDb } from '@oikos/db';
import { PgBoss } from 'pg-boss';
import { purgeMessages, purgeStewardInstructions } from './chat-retention';
import { writeAllChronicles } from './chronicle/task';
import { CLOSE_STEPS } from './close-steps';
import { answerAllMerchantDialogues } from './merchant-dialogue/task';
import { cancelClockChangingActivations, purgeTelemetry } from './maintenance';
import { triageAllReports } from './moderation-triage/task';
import { runNotifications } from './notifications/task';
import { rewriteAllOracles } from './oracle/task';
import { advanceAllWorlds, closeAllWorlds, databaseNow } from './scheduler';
import { answerAllStewardInstructions } from './steward-instruction/task';
import { purgeStewardOperations } from './steward-retention';
import { runNextSimulation, stopSimulations } from './simulations';
import { vapidFromEnv } from './push/vapid-env';
import { runAllStewards } from './stewards';
import { TICK_STEPS } from './tick-steps';

const QUEUE = 'world-clock';
const CHRONICLE_QUEUE = 'city-chronicle';
const ORACLE_QUEUE = 'pythia-oracles';
const STEWARD_INSTRUCTION_QUEUE = 'steward-instructions';
const MERCHANT_DIALOGUE_QUEUE = 'merchant-dialogues';
const REPORT_TRIAGE_QUEUE = 'report-triage';
const SIMULATION_QUEUE = 'simulations';
const NOTIFICATION_QUEUE = 'push-notifications';

const databaseUrl = process.env['DATABASE_URL'];
if (!databaseUrl) throw new Error('Missing environment variable DATABASE_URL');

const db = createDb(databaseUrl);
await ensureInitialConfig(db, INITIAL_CONFIG);
// Une activation programmée avant le refus des changements d'horloge (#123) n'est pas appliquée (#213).
await cancelClockChangingActivations(db);
const loader = createConfigLoader(db);
// Passerelle IA (ADR 0005) : le fournisseur réel est le ticket #269. D'ici là, `AI_PROVIDER=fake` : le fournisseur
// factice, sans réponse, ne sert qu'à un usage activé par erreur ; la passerelle rend alors le repli.
if ((process.env['AI_PROVIDER'] ?? 'fake') !== 'fake')
  console.warn('AI_PROVIDER: only the fake provider exists yet (#269); every AI usage falls back');
const ai = { provider: fakeProvider([]), store: dbCallStore(db) };

// File de tâches dans Postgres (pg-boss) : pas de Redis. L'horloge passe chaque minute ; le moteur joue
// alors tous les ticks échus, dans l'ordre. Une tâche en échec est reprise sans double effet.
// Le schéma `pgboss` est créé par les migrations et appartient au rôle de service : le moteur y installe
// ses tables, sans droit de création dans la base.
const boss = new PgBoss({ connectionString: databaseUrl, createSchema: false });
boss.on('error', (error) => console.error('pg-boss error', error));
await boss.start();
await boss.createQueue(QUEUE);
await boss.schedule(QUEUE, '* * * * *');
await boss.work(QUEUE, async () => {
  // Un seul instant présent pour tout le passage, lu à l'horloge de la base, pas à celle de ce processus.
  const now = await databaseNow(db);
  const ticks = await advanceAllWorlds(db, { now, config: loader, steps: TICK_STEPS });
  // Les clôtures quotidiennes ont leur propre échéancier, par jour de jeu : un tick en échec ne les retient pas.
  const closes = await closeAllWorlds(db, { now, config: loader, steps: CLOSE_STEPS });
  for (const { worldId, played } of ticks)
    if (played.length > 0) console.log(`World ${worldId}: played ticks ${played.join(', ')}`);
  for (const { worldId, played } of closes)
    if (played.length > 0) console.log(`World ${worldId}: closed game days ${played.join(', ')}`);
  // Opérations des intendants (#279), puis des règles des maisons PNJ (#716), pour le dernier tick de chaque monde,
  // après la clôture qui paie leur salaire : chacune dans sa transaction, hors de celle du tick. Un monde en échec
  // est signalé, il ne retient pas les autres.
  // Comme les purges : un échec est signalé, il n'arrête pas le passage.
  const stewards = await runAllStewards(db, { config: loader }).catch((error: unknown) => {
    console.error('Stewards failed', error);
    return [];
  });
  for (const { worldId, run, npc, error } of stewards) {
    if (error) console.error(`World ${worldId}: stewards failed: ${error}`);
    else if (run && run.acted + run.refused + run.failed > 0)
      console.log(
        `World ${worldId}: stewards acted ${run.acted}, refused ${run.refused}, failed ${run.failed}`,
      );
    if (npc && npc.acted + npc.refused + npc.failed > 0)
      console.log(
        `World ${worldId}: NPC houses acted ${npc.acted}, refused ${npc.refused}, failed ${npc.failed}`,
      );
  }
  // Rétention de la télémétrie (#213) : un échec est signalé, il n'arrête ni ticks ni clôtures.
  await purgeTelemetry(db, { now, config: loader }).catch((error: unknown) =>
    console.error('Telemetry purge failed', error),
  );
  // Conservation limitée des messages (#273), tâche à part : même traitement d'un échec.
  await purgeMessages(db, { now, config: loader }).catch((error: unknown) =>
    console.error('Message purge failed', error),
  );
  // Texte des consignes d'intendant (#280), à la même conservation : même traitement d'un échec.
  await purgeStewardInstructions(db, { now, config: loader }).catch((error: unknown) =>
    console.error('Steward instruction purge failed', error),
  );
  // Opérations des intendants (#561), à leur propre conservation : même traitement d'un échec.
  await purgeStewardOperations(db, { now, config: loader }).catch((error: unknown) =>
    console.error('Steward operation purge failed', error),
  );
  for (const { worldId, error } of [...ticks, ...closes])
    if (error) throw new Error(`World ${worldId}: ${error}`);
});
// Chronique des cités (#271), dans sa propre file : les appels à l'IA, longs, ne retardent ni ticks ni clôtures,
// et son échec ne les retient pas. Elle suit la clôture d'au moins `chronicle.settleSeconds`.
await boss.createQueue(CHRONICLE_QUEUE);
await boss.schedule(CHRONICLE_QUEUE, '* * * * *');
await boss.work(CHRONICLE_QUEUE, async () => {
  const now = await databaseNow(db);
  for (const { worldId, written } of await writeAllChronicles(db, { now, config: loader, ...ai }))
    if (written > 0) console.log(`World ${worldId}: wrote ${written} chronicles`);
});
// Oracles de la Pythie (#270), dans leur propre file, pour la même raison : chaque oracle de repli d'un événement à
// venir est essayé une fois par l'IA, après la clôture qui l'a planifié. IA coupée, la tâche ne fait rien.
await boss.createQueue(ORACLE_QUEUE);
await boss.schedule(ORACLE_QUEUE, '* * * * *');
await boss.work(ORACLE_QUEUE, async () => {
  const now = await databaseNow(db);
  for (const { worldId, attempted, rewritten } of await rewriteAllOracles(db, {
    now,
    config: loader,
    ...ai,
  }))
    if (attempted > 0)
      console.log(`World ${worldId}: rewrote ${rewritten} of ${attempted} oracles`);
});
// Consignes d'intendant (#280), dans leur propre file : chaque consigne en attente est traduite une fois par l'IA et ses
// règles simulées à blanc ; IA coupée, elle reçoit aussitôt son refus et le joueur garde le formulaire.
await boss.createQueue(STEWARD_INSTRUCTION_QUEUE);
await boss.schedule(STEWARD_INSTRUCTION_QUEUE, '* * * * *');
await boss.work(STEWARD_INSTRUCTION_QUEUE, async () => {
  const now = await databaseNow(db);
  for (const { worldId, answered, proposed } of await answerAllStewardInstructions(db, {
    now,
    config: loader,
    ...ai,
  }))
    if (answered > 0)
      console.log(
        `World ${worldId}: answered ${answered} steward instructions, ${proposed} with rules`,
      );
});
// Pré-tri des signalements (#763), dans sa propre file : chaque message signalé, pas encore essayé, est rangé une fois
// par l'IA dans une catégorie, avec un résumé. IA coupée, la tâche ne fait rien et la file garde son ordre.
await boss.createQueue(REPORT_TRIAGE_QUEUE);
await boss.schedule(REPORT_TRIAGE_QUEUE, '* * * * *');
await boss.work(REPORT_TRIAGE_QUEUE, async () => {
  const now = await databaseNow(db);
  for (const { worldId, attempted, categorized } of await triageAllReports(db, {
    now,
    config: loader,
    ...ai,
  }))
    if (attempted > 0)
      console.log(`World ${worldId}: triaged ${categorized} of ${attempted} reported messages`);
});
// Messages aux marchands (#746), dans leur propre file : chaque message en attente est lu une fois par l'IA ; IA coupée,
// il reçoit aussitôt son refus et le joueur garde le formulaire de contre-offre.
await boss.createQueue(MERCHANT_DIALOGUE_QUEUE);
await boss.schedule(MERCHANT_DIALOGUE_QUEUE, '* * * * *');
await boss.work(MERCHANT_DIALOGUE_QUEUE, async () => {
  const now = await databaseNow(db);
  for (const { worldId, answered, proposed } of await answerAllMerchantDialogues(db, {
    now,
    config: loader,
    ...ai,
  }))
    if (answered > 0)
      console.log(
        `World ${worldId}: answered ${answered} merchant messages, ${proposed} with an offer`,
      );
});
// Simulations d'Olympe (#761), dans leur propre file : une à la fois, sur la base de `SIMULATOR_DATABASE_URL`, jamais sur
// celle du jeu. Une simulation dure plusieurs minutes : la tâche peut durer plus que le délai par défaut de pg-boss.
await boss.createQueue(SIMULATION_QUEUE, { expireInSeconds: 3 * 3600 });
await boss.schedule(SIMULATION_QUEUE, '* * * * *');
await boss.work(SIMULATION_QUEUE, async () => {
  const run = await runNextSimulation(db, { simulatorUrl: process.env['SIMULATOR_DATABASE_URL'] });
  if (run) console.log(`Simulation ${run.id}: ${run.state}`, run.error ?? '');
});
// Notifications push (#759), dans leur propre file, hors de toute transaction de jeu : la liste se remplit des
// événements de domaine, puis les envois partent vers les appareils. Sans clé VAPID, rien n'est poussé. Le journal ne
// porte que des nombres : jamais un point d'envoi ni une clé.
// Des clés absentes ou invalides n'arrêtent jamais le moteur.
const { vapid, reason: vapidRefusal } = vapidFromEnv(process.env);
if (vapidRefusal) console.warn(`${vapidRefusal}: notifications are listed, not pushed`);
await boss.createQueue(NOTIFICATION_QUEUE);
await boss.schedule(NOTIFICATION_QUEUE, '* * * * *');
await boss.work(NOTIFICATION_QUEUE, async () => {
  const now = await databaseNow(db);
  const { filled, planned, delivered, purged } = await runNotifications(db, {
    now,
    config: loader,
    vapid,
  });
  if (filled.created + filled.invalid + filled.passed + purged > 0 || filled.stuck)
    console.log(
      `Notifications: ${filled.created} new, ${filled.invalid} invalid events, cursor ${filled.cursor}${filled.stuck ? ' (waiting)' : ''}, ${filled.passed} missing event ranks passed, ${purged} purged`,
    );
  if (planned && delivered && planned.pushes + planned.skipped + delivered.retry > 0)
    console.log(
      `Pushes: ${planned.pushes} planned (${planned.grouped} grouped), ${planned.skipped} skipped, ${delivered.sent} sent, ${delivered.expired} expired, ${delivered.retry} to retry, ${delivered.rejected} rejected, ${delivered.refused} refused`,
    );
});
console.log('OIKOS engine started');

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    // Un simulateur ne survit pas au moteur : sa simulation sera notée interrompue au redémarrage.
    stopSimulations();
    void boss
      .stop()
      .then(() => db.destroy())
      .then(() => process.exit(0));
  });
}
