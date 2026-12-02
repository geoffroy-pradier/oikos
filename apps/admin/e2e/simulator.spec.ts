import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { createDb } from '@oikos/db';
import { expect, test, type Page } from '@playwright/test';
import { sql } from 'kysely';
import { enroll, expectNoHorizontalScroll, grantSuperAdmin, signIn } from './helpers';

/**
 * Module Simulateur d'Olympe (15.1, 15.2 ; #762) : lancement en feuille au clavier, liste et état des simulations,
 * rapport (graphique doublé de son tableau), lien depuis chaque version des Paramètres. Il n'y a pas de moteur dans
 * ces suites : la simulation demandée reste en attente, et le rapport lu est une simulation que le test inscrit,
 * passée par les mêmes états que le moteur lui fait passer (la base n'en admet pas d'autres).
 */
const REPORT = {
  seed: 'banc-equilibrage-281',
  days: 30,
  unsimulated: ['clock.dayLengthSeconds'],
  reference: {
    'inflation/athenes': 250,
    'supply/world': 20_000,
    'flow/world/faucet_rewards': 500,
    'flow/world/sink_upkeep': -300,
    'coverage/athenes/poor': 9_000,
    'population/athenes': 50,
    'margin/world/bake': 12,
    'gini/world/last': 4_100,
  },
  candidate: {
    'inflation/athenes': 400,
    'supply/world': 21_000,
    'flow/world/faucet_rewards': 500,
    'flow/world/sink_upkeep': -450,
    'coverage/athenes/poor': 8_800,
    'population/athenes': 50,
    'margin/world/bake': 9,
    'gini/world/last': 4_300,
  },
  deltas: { 'supply/world': 1_000, 'margin/world/bake': -3 },
  deltaPercents: { 'supply/world': 5, 'margin/world/bake': -25 },
};

/** Termine toute simulation qui attend ou tourne (aucun moteur ici), pour que la base en admette une autre. */
async function endActiveSimulations() {
  const db = createDb(process.env['DATABASE_URL'] ?? '');
  try {
    await sql`update admin.simulations set state = 'running' where state = 'queued'`.execute(db);
    await sql`update admin.simulations set state = 'failed', error = 'e2e' where state = 'running'`.execute(
      db,
    );
  } finally {
    await db.destroy();
  }
}

/** Inscrit une simulation terminée de la version en vigueur, avec son rapport, et rend le numéro de cette version. */
async function seedFinishedSimulation() {
  const db = createDb(process.env['DATABASE_URL'] ?? '');
  try {
    const { rows } = await sql<{ id: string; number: number }>`
      select v.id, v.number from config.versions v
      order by v.number desc limit 1`.execute(db);
    const version = rows[0];
    if (!version) throw new Error('Aucune version de configuration');
    const id = randomUUID();
    await sql`insert into admin.simulations (id, requested_by, version_id, candidate, days, seed)
      values (${id}, ${randomUUID()}, ${version.id}, '{}'::jsonb, 30, 'banc-equilibrage-281')`.execute(
      db,
    );
    await sql`update admin.simulations set state = 'running' where id = ${id}`.execute(db);
    await sql`update admin.simulations set state = 'done', report = ${JSON.stringify(REPORT)}::jsonb
      where id = ${id}`.execute(db);
    return { id, number: version.number, versionId: version.id };
  } finally {
    await db.destroy();
  }
}

async function forget(id: string) {
  const db = createDb(process.env['DATABASE_URL'] ?? '');
  try {
    await sql`delete from admin.simulations where id = ${id}`.execute(db);
  } finally {
    await db.destroy();
  }
}

async function open(page: Page) {
  const email = `olympe-${randomUUID()}@example.test`;
  await signIn(page, email);
  await grantSuperAdmin(email);
  await enroll(page);
  await expect(page.getByRole('heading', { name: 'Vigie', level: 1 })).toBeVisible();
}
const modules = (page: Page) => page.getByRole('navigation', { name: 'Modules' });

test.beforeEach(endActiveSimulations);
test.afterEach(endActiveSimulations);

test('simulateur : lancer une simulation au clavier, la voir en attente, une seule à la fois', async ({
  page,
}) => {
  await open(page);
  await modules(page).getByRole('button', { name: 'Simulateur' }).click();
  await expect(page.getByRole('heading', { name: 'Simulateur', level: 1 })).toBeVisible();
  await expectNoHorizontalScroll(page);

  // La feuille s'ouvre au bouton, se remplit au clavier, et Entrée envoie.
  const launch = page.getByRole('button', { name: 'Lancer une simulation' });
  // Le bouton attend la liste des versions : désactivé avant, il ne prendrait pas le foyer.
  await expect(launch).toBeEnabled();
  await launch.focus();
  await page.keyboard.press('Enter');
  const sheet = page.getByRole('dialog', { name: 'Lancer une simulation' });
  await expect(sheet).toBeVisible();
  await expectNoHorizontalScroll(page);
  await sheet.getByLabel('Jours mesurés').fill('1');
  await sheet.getByRole('button', { name: 'Lancer', exact: true }).click();
  await expect(sheet.getByText(/nombre entier de jours, de 2 à 30/)).toBeVisible();
  await sheet.getByLabel('Jours mesurés').fill('2');
  await sheet.getByLabel(/Graine/).fill(`graine-e2e-${randomUUID()}`);
  await page.keyboard.press('Enter');

  await expect(sheet).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'Simulation demandée' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Simulateur', level: 1 })).toBeFocused();
  const queued = page.getByRole('row').filter({ hasText: 'En attente' });
  await expect(queued).toHaveCount(1);
  await expect(queued.getByRole('rowheader')).toHaveText(/^Version \d+$/);

  // Une seule à la fois : la seconde demande est refusée, la feuille reste ouverte.
  await launch.click();
  await sheet.getByRole('button', { name: 'Lancer', exact: true }).click();
  await expect(sheet.getByRole('alert').filter({ hasText: 'une seule à la fois' })).toBeVisible();
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
});

test('simulateur : du lien d’une version au rapport, graphiques doublés de leur tableau, thèmes clair et sombre', async ({
  page,
}) => {
  const simulation = await seedFinishedSimulation();
  try {
    await open(page);
    await modules(page).getByRole('button', { name: 'Paramètres' }).click();
    const link = page.getByRole('button', {
      name: `Simulations de la version ${simulation.number}`,
    });
    await link.click();
    await expect(page.getByRole('heading', { name: 'Simulateur', level: 1 })).toBeVisible();
    await expect(page.getByLabel('Filtrer par version')).toHaveValue(simulation.versionId);
    await expectNoHorizontalScroll(page);

    // Ouvre le rapport au clavier : le foyer va à son titre.
    const reports = page.getByRole('button', {
      name: `Ouvrir le rapport de Version ${simulation.number}`,
    });
    await reports.first().focus();
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('heading', { name: `Rapport de Version ${simulation.number}`, level: 2 }),
    ).toBeFocused();
    await expect(page.getByText('clock.dayLengthSeconds')).toBeVisible();
    // Un graphique par groupe d'indicateurs, chacun avec son tableau.
    await expect(page.getByRole('img', { name: /Graphique, Masse monétaire/ })).toBeVisible();
    await expect(page.getByRole('heading', { level: 3 })).toHaveCount(7);
    const supply = page.locator('details').filter({ hasText: 'Valeurs du tableau' }).nth(1);
    await supply.getByText(/Valeurs du tableau/).click();
    // Tableau sur ordinateur, fiches empilées sur téléphone : les mêmes valeurs, dans le même ordre.
    await expect(supply).toContainText(/Monde.*20.000.*21.000.*\+1.000.*\+5.%/s);
    await expectNoHorizontalScroll(page);

    for (const theme of ['clair', 'sombre']) {
      if (theme === 'sombre') await page.getByRole('button', { name: 'Thème sombre' }).click();
      const { violations } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
        .analyze();
      expect(
        violations.map((v) => `${v.id}: ${v.nodes.length}`),
        `thème ${theme}`,
      ).toEqual([]);
    }

    // Retour : le foyer revient au bouton de la ligne.
    await page.getByRole('button', { name: 'Retour aux simulations' }).click();
    await expect(reports.first()).toBeFocused();
  } finally {
    await forget(simulation.id);
  }
});
