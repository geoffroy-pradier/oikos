import { z } from 'zod';

export * from './onboarding';

/**
 * Réglages du client joueur qui ne relèvent pas de l'équilibrage : ils ne sont pas versionnés en base,
 * mais restent hors du code des applications (règle 1 du `CLAUDE.md`).
 */
export const CLIENT_SETTINGS = Object.freeze({
  /**
   * Intervalle, en minutes, entre deux vérifications d'une nouvelle version du client par le service
   * worker (`registration.update()`), tant que l'onglet est visible et en ligne. Une version trouvée est
   * proposée par le bandeau, jamais imposée (`docs/specs/10-ux-ui.md`).
   */
  updateCheckMinutes: 60,
  /**
   * Intervalle, en secondes, entre deux relectures des messages de l'onglet Messages tant que Realtime ne
   * les apporte pas (abonnement refusé, coupé ou pas encore établi) ; l'écran le dit (ADR 0008).
   */
  chatPollSeconds: 15,
  /**
   * Intervalle, en secondes, entre deux relectures de sécurité des messages quand Realtime les apporte : une
   * diffusion peut tomber en panne sans que l'abonnement le sache (partition du jour manquante, fonction de
   * Realtime changée), le message n'est alors manqué que jusqu'à cette relecture (ADR 0008).
   */
  chatSafetyRereadSeconds: 120,
  /**
   * Notifications lues d'un coup pour la liste de l'onglet Messages et le nombre de non lus (les plus récentes
   * d'abord). Au-delà, le compte de non lus est un minimum (« 50 et plus »). La conservation, elle, est
   * `notifications.retentionDays`.
   */
  notificationsListed: 50,
  /**
   * Lectures gardées sur l'appareil pour la consultation hors ligne (`docs/specs/10-ux-ui.md`) : une lecture de
   * plus de `offlineReadMaxRows` lignes n'est pas gardée, et au-delà de `offlineReadMaxEntries` lectures les plus
   * anciennes partent, pour rester loin du plafond du stockage du navigateur.
   */
  offlineReadMaxRows: 200,
  offlineReadMaxEntries: 60,
});

const routeBudgetSchema = z.strictObject({
  /** Fichiers source des écrans de la route, tels que le manifeste de construction les nomme. */
  screens: z.array(z.string().min(1)),
  /** Poids maximal, en ko (1 ko = 1 000 octets) compressés en gzip, des morceaux JS et CSS chargés pour la route. */
  maxGzipKb: z.number().positive(),
});

const performanceBudgetSchema = z.strictObject({
  /** Premier affichage maximal, en ms, sur le profil réseau ci-dessous (`docs/specs/10-ux-ui.md`). */
  firstDisplayMs: z.number().int().positive(),
  /**
   * Profil 4G simulé, celui de « 4G » de WebPageTest (9 Mbit/s descendants, 170 ms aller-retour) : débit
   * descendant en kbit/s, délai aller-retour en ms, allers-retours de la mise en place de la connexion
   * (résolution DNS, TCP, TLS). Le profil « Slow 4G » de Lighthouse (1,6 Mbit/s, 150 ms) est plus sévère : le
   * poids de base du client (React, Supabase, textes) y dépasse seul 2,5 s.
   */
  network: z.strictObject({
    downKbps: z.number().positive(),
    rttMs: z.number().positive(),
    connectRoundTrips: z.number().int().min(0),
  }),
  /** Par adresse du routeur de `apps/web`. */
  routes: z.record(z.string().min(1), routeBudgetSchema),
});
export type PerformanceBudget = z.infer<typeof performanceBudgetSchema>;

/**
 * Budgets de performance du client, contrôlés par `ci` sur la construction (`apps/web/scripts/check-budgets.mjs`).
 * Le premier affichage se calcule, sans navigateur, à partir des octets chargés et du profil réseau : voir
 * `apps/web/src/perf-budget.ts`. Un budget qui bouge se justifie dans la demande de fusion.
 */
export const PERFORMANCE_BUDGET: PerformanceBudget = Object.freeze(
  performanceBudgetSchema.parse({
    firstDisplayMs: 2500,
    network: { downKbps: 9000, rttMs: 170, connectRoundTrips: 3 },
    routes: {
      '/': { screens: ['src/screens/Home.tsx'], maxGzipKb: 520 },
      '/sites': { screens: ['src/screens/Sites.tsx'], maxGzipKb: 520 },
      '/comptes': { screens: ['src/screens/Accounts.tsx'], maxGzipKb: 520 },
      '/finances': { screens: ['src/screens/Finances.tsx'], maxGzipKb: 520 },
      '/personnel': { screens: ['src/screens/Staff.tsx'], maxGzipKb: 520 },
      '/immobilier': { screens: ['src/screens/Property.tsx'], maxGzipKb: 520 },
      '/carte': { screens: ['src/screens/Map.tsx'], maxGzipKb: 520 },
      '/carte/navire/$shipId': { screens: ['src/screens/Ship.tsx'], maxGzipKb: 520 },
      '/agora': { screens: ['src/screens/Agora.tsx'], maxGzipKb: 520 },
      '/agora/marchands': { screens: ['src/screens/Merchants.tsx'], maxGzipKb: 520 },
      '/agora/banques': { screens: ['src/screens/Banks.tsx'], maxGzipKb: 520 },
      '/cite': { screens: ['src/screens/City.tsx'], maxGzipKb: 520 },
      '/cite/temple': { screens: ['src/screens/Temple.tsx'], maxGzipKb: 520 },
      '/cite/liturgie': { screens: ['src/screens/Liturgy.tsx'], maxGzipKb: 520 },
      '/messages': { screens: ['src/screens/Messages.tsx'], maxGzipKb: 520 },
      '/boutique': { screens: ['src/screens/Shop.tsx'], maxGzipKb: 520 },
      '/maison/$houseId': { screens: ['src/screens/HouseProfile.tsx'], maxGzipKb: 520 },
    },
  }),
);

const permille = z.number().int().min(0).max(1000);
/**
 * Place d'une cité sur le dessin de l'archipel (onglet Carte, #696), en millièmes de sa largeur et de sa
 * hauteur depuis le coin haut gauche. Affichage seulement : aucune distance n'en est tirée, la durée d'une
 * route vient de la configuration du jeu.
 */
export const cityMapPositionSchema = z.strictObject({ x: permille, y: permille });
export type CityMapPosition = z.infer<typeof cityMapPositionSchema>;

/**
 * Place de chaque cité sur le dessin, par identifiant de cité de la configuration (`cities`). Le dessin est
 * dans le client, ces places aussi : une cité ajoutée par Olympe n'en a pas tant que le client ne dessine
 * pas son île, et la carte la place alors par la règle de repli (l'ellipse, `docs/specs/10-ux-ui.md`).
 */
export const CITY_MAP_POSITIONS: Readonly<Record<string, CityMapPosition>> = Object.freeze(
  z.record(z.string().min(1), cityMapPositionSchema).parse({
    kalliste: { x: 500, y: 514 },
    elaia: { x: 790, y: 229 },
    ampelos: { x: 255, y: 571 },
    halos: { x: 720, y: 743 },
    delphis: { x: 590, y: 136 },
    dikaia: { x: 420, y: 307 },
    emporion: { x: 690, y: 493 },
    gamelia: { x: 885, y: 679 },
    agrotera: { x: 85, y: 671 },
    phrourion: { x: 250, y: 871 },
    myrrhine: { x: 450, y: 843 },
    chalkeia: { x: 600, y: 921 },
  }),
);
