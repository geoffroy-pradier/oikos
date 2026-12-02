import { randomBytes, createECDH, randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { expectNoHorizontalScroll, foundHouseForm, seriousViolations, signIn } from './helpers';

// Réglages > Notifications (#760), de bout en bout : abonner et désabonner l'appareil, régler un type, au clavier, dans
// les deux thèmes, en français et en anglais. Le navigateur n'a pas de service push en test : l'autorisation et
// l'abonnement du navigateur sont simulés (`PushManager`, `Notification`), tout le reste (commandes, vues, règles par
// ligne) est le vrai.
test.use({ serviceWorkers: 'allow' });

async function fakeBrowserPush(page: Page, permission: 'granted' | 'denied') {
  const ecdh = createECDH('prime256v1');
  const keys = {
    p256dh: ecdh.generateKeys().toString('base64url'),
    auth: randomBytes(16).toString('base64url'),
  };
  const endpoint = `https://fcm.googleapis.com/fcm/send/${randomUUID()}`;
  await page.addInitScript(
    ({ endpoint, keys, permission }) => {
      // L'état du navigateur survit au rechargement de la page (stockage de session), comme le vrai.
      const store = window.sessionStorage;
      const subscription = {
        endpoint,
        toJSON: () => ({ endpoint, keys }),
        unsubscribe: () => (store.removeItem('fake-push'), Promise.resolve(true)),
      } as unknown as PushSubscription;
      Object.defineProperty(Notification, 'permission', {
        get: () => (store.getItem('fake-permission') as NotificationPermission | null) ?? 'default',
      });
      Notification.requestPermission = () => (
        store.setItem('fake-permission', permission),
        Promise.resolve(permission)
      );
      PushManager.prototype.subscribe = () => (
        store.setItem('fake-push', '1'),
        Promise.resolve(subscription)
      );
      PushManager.prototype.getSubscription = () =>
        Promise.resolve(store.getItem('fake-push') ? subscription : null);
    },
    { endpoint, keys, permission },
  );
}

async function openNotifications(page: Page) {
  const settings = page.getByRole('button', { name: 'Réglages' });
  await settings.focus();
  await page.keyboard.press('Enter');
  const sheet = page.getByRole('dialog', { name: 'Réglages' });
  await expect(sheet).toBeVisible();
  return sheet.getByRole('region', { name: 'Notifications' });
}

async function newHouse(page: Page) {
  const id = randomUUID();
  const houseName = `Notifs ${[...id.replace(/[^a-f]/g, '')].slice(0, 8).join('')}`;
  await signIn(page, `e2e-${id}@example.test`);
  await foundHouseForm(page, houseName);
  await expect(page.getByRole('heading', { name: `Maison ${houseName}` })).toBeVisible();
}

test('abonner l’appareil et régler un type, au clavier ; le réglage survit au rechargement', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' });
  await fakeBrowserPush(page, 'granted');
  await newHouse(page);
  let section = await openNotifications(page);
  await expect(section.getByText("Aucun appareil n'est abonné à ce compte")).toBeVisible();
  await expect(section.getByText("Cet appareil n'est pas abonné.")).toBeVisible();

  // L'autorisation est demandée au geste du joueur, au clavier.
  const enable = section.getByRole('button', { name: 'Activer sur cet appareil' });
  await enable.focus();
  await page.keyboard.press('Enter');
  await expect(section.getByText('Cet appareil est maintenant abonné.')).toBeVisible();
  await expect(section.getByText('1 appareil est abonné à ce compte.')).toBeVisible();
  const disable = section.getByRole('button', { name: 'Désactiver sur cet appareil' });
  await expect(disable).toBeVisible();

  // Un type se coupe à l'espace ; son état est celui de la base.
  const ship = section.getByRole('switch', { name: 'Navire arrivé' });
  await expect(ship).toBeChecked();
  await ship.focus();
  await page.keyboard.press('Space');
  await expect(section.getByText('Réglage enregistré.')).toBeVisible();
  await expect(ship).not.toBeChecked();
  await expect(section.getByRole('switch', { name: 'Ordre exécuté' })).toBeChecked();
  expect(await seriousViolations(page)).toEqual([]);
  await expectNoHorizontalScroll(page);

  // Thème sombre.
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await seriousViolations(page)).toEqual([]);

  await page.reload();
  section = await openNotifications(page);
  await expect(section.getByRole('switch', { name: 'Navire arrivé' })).not.toBeChecked();
  await expect(section.getByText('1 appareil est abonné à ce compte.')).toBeVisible();

  // Désactiver retire l'appareil du compte.
  await section.getByRole('button', { name: 'Désactiver sur cet appareil' }).click();
  await expect(section.getByText("Cet appareil n'est plus abonné.")).toBeVisible();
  await expect(section.getByText("Aucun appareil n'est abonné à ce compte")).toBeVisible();
});

test('autorisation refusée par le navigateur : l’écran le dit, en français et en anglais', async ({
  page,
}) => {
  await fakeBrowserPush(page, 'denied');
  await newHouse(page);
  const section = await openNotifications(page);
  await section.getByRole('button', { name: 'Activer sur cet appareil' }).click();
  await expect(section.getByText(/Le navigateur refuse les notifications d'OIKOS/)).toBeVisible();
  await expect(section.getByRole('button', { name: /appareil$/ })).toHaveCount(0);
  expect(await seriousViolations(page)).toEqual([]);

  await page.getByRole('dialog').getByLabel('Langue').selectOption('en');
  const english = page
    .getByRole('dialog', { name: 'Settings' })
    .getByRole('region', { name: 'Notifications' });
  await expect(english.getByText(/The browser blocks OIKOS notifications/)).toBeVisible();
  await expect(english.getByRole('switch', { name: 'Ship arrived' })).toBeVisible();
  await expectNoHorizontalScroll(page);
});
