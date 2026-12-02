import { randomUUID } from 'node:crypto';
import { createDb } from '@oikos/db';
import { expect, test, type Page } from '@playwright/test';
import { sql } from 'kysely';
import {
  chooseLanguage,
  expectNoHorizontalScroll,
  foundHouseForm,
  seriousViolations,
  signIn,
} from './helpers';

// Notifications dans l'onglet Messages (#760) : le nombre de non lus de la navigation, la liste en feuille, l'écran
// concerné au clic, au clavier, dans les deux thèmes et les deux langues. Les notifications sont posées en base comme
// le moteur les écrit (tâche d'envoi, #759) : seule leur lecture et leur affichage sont l'objet de ce test.
const db = createDb(process.env['DATABASE_URL'] ?? '');

// Le nombre de l'onglet Messages additionne les notifications et les messages non lus des canaux de la maison
// (`chat.ts`). Le canal d'une cité est commun à toutes ses maisons, et les autres suites écrivent dans celui de
// Kallistè : fondée là, la maison verrait leurs messages en plus de ses 2 notifications (#1407). Emporion est une
// cité où aucune suite n'écrit ; il n'existe pas de canal commun au monde, seulement un canal par cité et les
// conversations privées, que ce test n'ouvre pas.
const EMPORION_ID = '01900000-0000-7000-8000-000000000128';
test.afterAll(() => db.destroy());

async function house(page: Page) {
  const id = randomUUID();
  const email = `e2e-${id}@example.test`;
  await signIn(page, email);
  await foundHouseForm(
    page,
    `Alertes ${[...id.replace(/[^a-f]/g, '')].slice(0, 8).join('')}`,
    page.locator(`input[value="${EMPORION_ID}"]`),
  );
  await expect(page.getByRole('heading', { name: /Maison Alertes/ })).toBeVisible();
  const { rows } = await sql<{
    id: string;
  }>`select id from auth.users where email = ${email}`.execute(db);
  return rows[0]?.id ?? '';
}
const notify = (user: string, type: string, params: object, minutesAgo: number) =>
  sql`insert into game.notifications (user_id, type, event_id, params, created_at)
    values (${user}, ${type}, ${randomUUID()}, ${JSON.stringify(params)}::jsonb, now() - ${`${minutesAgo} minutes`}::interval)`.execute(
    db,
  );

test('non lus sur l’onglet, liste en feuille au clavier, écran concerné, puis plus de non lus', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' });
  const user = await house(page);
  await notify(user, 'ship_arrived', { city: 'elaia' }, 10);
  await notify(user, 'omen', { days: 1 }, 5);
  await page.reload();

  const nav = page.getByRole('navigation', { name: 'Navigation principale' });
  await expect(nav.getByRole('link', { name: /^Messages\s*, 2 non lus$/ })).toBeVisible();
  await nav.getByRole('link', { name: 'Messages' }).click();
  const entry = page.getByRole('button', { name: /^Notifications/ });
  await expect(entry).toContainText('2 non lues');

  // Au clavier : Entrée ouvre la feuille, le foyer y entre.
  await entry.focus();
  await page.keyboard.press('Enter');
  const sheet = page.getByRole('dialog', { name: 'Notifications' });
  await expect(sheet).toBeVisible();
  const items = sheet.getByRole('list', { name: 'Notifications reçues' }).getByRole('listitem');
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText(
    "Un présage pèse sur votre maison : il s'accomplira demain.",
  );
  await expect(items.nth(1)).toContainText('Votre navire est à quai à Elaia.');
  await expect(items.nth(0)).toContainText('Nouvelle');
  expect(await seriousViolations(page)).toEqual([]);
  await expectNoHorizontalScroll(page);
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await seriousViolations(page)).toEqual([]);

  // Montrée, la liste est vue : la navigation et l'entrée n'ont plus de non lus.
  await expect(nav.getByRole('link', { name: 'Messages', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(entry).toBeFocused();
  await expect(entry).toHaveText('Notifications');

  // Le lien d'une notification mène à son écran et referme la feuille.
  await entry.click();
  await sheet
    .getByRole('listitem')
    .filter({ hasText: 'Navire arrivé' })
    .getByRole('link', { name: "Voir l'écran" })
    .click();
  await expect(page).toHaveURL(/\/carte$/);
  await expect(sheet).toHaveCount(0);

  // Le réglage de langue change aussi les notifications.
  await chooseLanguage(page, 'en');
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Messages' })
    .click();
  await page.getByRole('button', { name: /^Notifications/ }).click();
  await expect(page.getByRole('dialog', { name: 'Notifications' })).toContainText(
    'Your ship has docked in Elaia.',
  );
});

test('une notification déjà lue au compte ne compte pas', async ({ page }) => {
  const user = await house(page);
  await notify(user, 'loan_due', { outstanding: 120, days: 3 }, 30);
  await sql`update game.notifications set read_at = now() where user_id = ${user}`.execute(db);
  await page.reload();
  const nav = page.getByRole('navigation', { name: 'Navigation principale' });
  await expect(nav.getByRole('link', { name: 'Messages', exact: true })).toBeVisible();
  await nav.getByRole('link', { name: 'Messages' }).click();
  await expect(page.getByRole('button', { name: /^Notifications/ })).toHaveText('Notifications');
});
