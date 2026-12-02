import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, type Request, type Response } from '@playwright/test';

/** Cité du monde de test (`seed.sql`). D'autres suites créent des cités : on la choisit par son identifiant. */
export const KALLISTE_ID = '01900000-0000-7000-8000-000000000101';

const MAILPIT = process.env['MAILPIT_URL'] ?? 'http://127.0.0.1:54324';

/** Texte du dernier courriel reçu par `email` dans la boîte de réception locale (#757). */
export async function mailText(email: string): Promise<string> {
  for (let attempt = 0; attempt < 40; attempt++) {
    const search = await fetch(
      `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
    );
    const { messages } = (await search.json()) as { messages: { ID: string }[] };
    const first = messages[0];
    if (first) {
      const message = await fetch(`${MAILPIT}/api/v1/message/${first.ID}`);
      return ((await message.json()) as { Text: string }).Text;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Aucun courriel reçu pour ${email}`);
}

/** Récupère le lien magique envoyé à `email` dans la boîte de réception locale. */
async function magicLink(email: string): Promise<string> {
  for (let attempt = 0; attempt < 40; attempt++) {
    const search = await fetch(
      `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
    );
    const { messages } = (await search.json()) as { messages: { ID: string }[] };
    const first = messages[0];
    if (first) {
      const message = await fetch(`${MAILPIT}/api/v1/message/${first.ID}`);
      const { Text } = (await message.json()) as { Text: string };
      const link = /https?:\/\/\S*\/auth\/v1\/verify\S+/.exec(Text)?.[0];
      if (link) return link.replace(/[)\]>.]+$/, '');
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Aucun lien magique reçu pour ${email}`);
}

/**
 * Attend la fin des animations et transitions en cours : axe mesure les couleurs telles qu'affichées, et une
 * apparition en fondu lui montrerait des teintes intermédiaires, au contraste insuffisant (#937).
 */
export async function settleAnimations(page: Page) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        // Une animation sans fin (indicateur de chargement) ne s'achève jamais : on ne l'attend pas.
        .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined)),
    ),
  );
}

/** Violations graves (sérieuses ou critiques) des règles WCAG A et AA relevées par axe sur la page. */
export async function seriousViolations(page: Page) {
  await settleAnimations(page);
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map((violation) => ({
      rule: violation.id,
      targets: violation.nodes.map((node) => node.target.join(' ')),
    }));
}

export async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/**
 * Ouvre la feuille d'ordre de l'agora (« Vendre » ou « Acheter ») et y saisit la quantité et le prix limite.
 * Entrée mène ensuite au récapitulatif, que `placeOrder` confirme au clavier.
 */
export async function fillOrder(
  page: Page,
  side: 'Vendre' | 'Acheter' | 'Sell' | 'Buy',
  quantity: number | string,
  price: number | string,
  language: 'fr' | 'en' = 'fr',
) {
  await page.getByRole('button', { name: side, exact: true }).click();
  await page
    .getByLabel(language === 'en' ? 'Quantity' : 'Quantité', { exact: true })
    .fill(String(quantity));
  await page
    .getByLabel(
      language === 'en' ? 'Limit price per unit (obols)' : 'Prix limite par unité (oboles)',
    )
    .fill(String(price));
}

/** Confirme l'ordre au récapitulatif de la feuille, au clavier. */
export const placeOrder = (page: Page) =>
  page.getByRole('button', { name: "Déposer l'ordre" }).press('Enter');

/** Comme `placeOrder`, dans l'interface en anglais. */
export const placeOrderEn = (page: Page) =>
  page.getByRole('button', { name: 'Place order' }).press('Enter');

/**
 * Acquiert un site par sa feuille, au clavier : la production (`recipe`, sinon la première proposée), « Continuer »,
 * puis la confirmation au prix vu.
 */
export async function acquireSite(page: Page, recipe?: RegExp) {
  await page.getByRole('button', { name: 'Acquérir un site' }).press('Enter');
  const sheet = page.getByRole('dialog', { name: 'Acquérir un site' });
  if (recipe) await sheet.getByRole('radio', { name: recipe }).check();
  await sheet.getByRole('button', { name: 'Continuer' }).press('Enter');
  await sheet.getByRole('button', { name: /^Acquérir pour / }).press('Enter');
}

/** Demande de lien magique à Supabase Auth, telle que l'envoie l'écran de connexion. */
const isOtpRequest = (request: Request) =>
  request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/auth/v1/otp');

/** Une réponse en une ligne : statut et début du corps (le code et le message de Supabase Auth). */
async function summary(response: Response) {
  const body = await response.text().catch(() => '');
  return `HTTP ${response.status()} ${body.replace(/\s+/g, ' ').slice(0, 300)}`.trim();
}

/**
 * Ce qu'il est advenu de la demande de lien : jamais partie, en échec réseau, refusée (statut et message de
 * Supabase Auth) ou toujours sans réponse. L'écran a déjà eu son délai : la réponse n'est guère plus attendue.
 */
async function otpOutcome(request: Request | undefined) {
  if (!request) return "aucune demande de lien n'est partie vers Supabase Auth";
  const failure = request.failure();
  if (failure) return `demande de lien en échec réseau (${failure.errorText})`;
  const response = await Promise.race([
    request.response(),
    new Promise<'pending'>((resolve) => setTimeout(() => resolve('pending'), 500)),
  ]);
  if (response === 'pending') return "Supabase Auth n'a pas encore répondu à la demande de lien";
  return response ? `Supabase Auth a répondu ${await summary(response)}` : 'demande sans réponse';
}

/**
 * Connexion par lien magique d'un nouveau compte : saisie et envoi au clavier. Un échec dit sa cause (#953) : le
 * message affiché et la réponse de Supabase Auth, à la demande du lien comme à son ouverture, au lieu d'un statut
 * introuvable. Le délai reste celui de `expect` : seul le message d'échec change.
 */
export async function signIn(page: Page, email: string) {
  await page.goto('/');
  await page.getByLabel(/^(Adresse e-mail|Email address)$/).fill(email);
  let otp: Request | undefined;
  const watch = (request: Request) => {
    if (isOtpRequest(request)) otp ??= request;
  };
  page.on('request', watch);
  await page.keyboard.press('Enter');
  const sent = page.getByRole('status').filter({ hasText: email });
  const refused = page.getByRole('alert').filter({ hasText: /\S/ });
  const confirmed = await expect(sent.or(refused).first())
    .toBeVisible()
    .then(() => sent.isVisible())
    .catch(() => false)
    .finally(() => page.off('request', watch));
  if (!confirmed) {
    const shown = (await refused.count())
      ? `l'écran affiche « ${(await refused.first().innerText()).trim()} »`
      : "l'écran n'affiche ni la confirmation d'envoi ni d'erreur";
    throw new Error(`Connexion de ${email} en échec : ${shown} ; ${await otpOutcome(otp)}.`);
  }
  // Supabase Auth vérifie le lien, puis renvoie vers le jeu ; en cas de refus, l'erreur est dans l'adresse.
  const landing = await page.goto(await magicLink(email));
  if (landing && !landing.ok()) {
    throw new Error(`Lien magique de ${email} refusé : ${await summary(landing)}.`);
  }
  const verified = await landing?.request().redirectedFrom()?.response();
  const target = new URL(verified?.headers()['location'] ?? page.url(), page.url());
  const error = new URLSearchParams(`${target.search.slice(1)}&${target.hash.slice(1)}`).get(
    'error_description',
  );
  if (error) throw new Error(`Lien magique de ${email} refusé par Supabase Auth : ${error}.`);
}

/**
 * Change la langue par la feuille des Réglages de la coquille, puis la referme à Échap. Le bouton se nomme
 * dans la langue en cours ; seul celui de la mise en page affichée est visible.
 */
export async function chooseLanguage(page: Page, language: 'fr' | 'en') {
  await page.getByRole('button', { name: /^(Réglages|Settings)$/ }).click();
  await page
    .getByRole('dialog')
    .getByLabel(/^(Langue|Language)$/)
    .selectOption(language);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/**
 * Fonde la maison par les cinq étapes (nom, âge, blason, cité, récapitulatif), au clavier pour le nom. L'âge déclaré
 * (#750) est celui d'un compte majeur : mars 2000.
 * `city` : la carte de cité à choisir, Kallistè par défaut.
 */
export async function foundHouseForm(
  page: Page,
  houseName: string,
  city: Locator = page.locator(`input[value="${KALLISTE_ID}"]`),
  language: 'fr' | 'en' = 'fr',
) {
  const label =
    language === 'en'
      ? { name: 'House name', month: 'Birth month', year: 'Birth year', next: 'Continue' }
      : {
          name: 'Nom de la maison',
          month: 'Mois de naissance',
          year: 'Année de naissance',
          next: 'Continuer',
        };
  const found = language === 'en' ? 'Found the house' : 'Fonder la maison';
  const name = page.getByLabel(label.name);
  await name.fill(houseName);
  await name.press('Enter');
  await page.getByLabel(label.month).selectOption('3');
  await page.getByLabel(label.year).selectOption('2000');
  await page.getByRole('button', { name: label.next }).click();
  await page.getByRole('button', { name: label.next }).click();
  await city.check();
  await page.getByRole('button', { name: label.next }).click();
  await page.getByRole('button', { name: found }).click();
}

/**
 * Onglet Cité (#697) : ouvre une de ses sous-sections en pastilles (Vie politique, Assemblée, Trésor,
 * Événements, Chronique) et attend qu'elle soit affichée.
 */
export async function citySection(page: Page, name: string) {
  const tab = page.getByRole('tab', { name, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}
