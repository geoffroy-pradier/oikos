import { createDb } from '@oikos/db';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Request, type Response } from '@playwright/test';
import { sql } from 'kysely';
import { totp } from './totp';

const MAILPIT = process.env['MAILPIT_URL'] ?? 'http://127.0.0.1:54324';

/** Récupère le lien magique envoyé à `email` dans la boîte de réception locale. */
async function magicLink(email: string, skip = 0): Promise<string> {
  for (let attempt = 0; attempt < 40; attempt++) {
    const search = await fetch(
      `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
    );
    const { messages } = (await search.json()) as { messages: { ID: string }[] };
    // Les messages arrivent du plus récent au plus ancien : on attend qu'il y en ait un de plus.
    const latest = messages.length > skip ? messages[0] : undefined;
    if (latest) {
      const message = await fetch(`${MAILPIT}/api/v1/message/${latest.ID}`);
      const { Text } = (await message.json()) as { Text: string };
      const link = /https?:\/\/\S*\/auth\/v1\/verify\S+/.exec(Text)?.[0];
      if (link) return link.replace(/[)\]>.]+$/, '');
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Aucun lien magique reçu pour ${email}`);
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
export async function signIn(page: Page, email: string, previousLinks = 0) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Connexion à Olympe' })).toBeVisible();
  await page.getByLabel('Adresse e-mail').fill(email);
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
  const landing = await page.goto(await magicLink(email, previousLinks));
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
 * Inscrit un rôle en base pour un compte. Le super-administrateur n'est nommé par personne, comme le tout premier,
 * créé par un humain ; tout autre rôle doit l'être par un autre compte (`roles_granted_unless_root`) : un
 * super-administrateur s'il en existe un, sinon n'importe quel autre compte de la base.
 */
export async function grantRole(email: string, role: string) {
  const db = createDb(process.env['DATABASE_URL'] ?? '');
  try {
    const inserted = await sql`insert into admin.roles (user_id, role, granted_by)
      select target.id, ${role}, case when ${role} = 'super_admin' then null else coalesce(
        (select r.user_id from admin.roles r where r.role = 'super_admin' and r.user_id <> target.id limit 1),
        (select u.id from auth.users u where u.id <> target.id limit 1)) end
      from auth.users target where target.email = ${email}`.execute(db);
    if (inserted.numAffectedRows !== 1n)
      throw new Error(`Aucun compte ${email} à qui donner le rôle ${role}`);
  } finally {
    await db.destroy();
  }
}

/** Inscrit le super-administrateur en base, comme un humain le fait pour le tout premier. */
export const grantSuperAdmin = (email: string) => grantRole(email, 'super_admin');

export async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/** Enrôle une application d'authentification et rend sa clé. */
export async function enroll(page: Page): Promise<string> {
  await expect(page.getByRole('heading', { name: 'Double authentification' })).toBeVisible();
  await expect(page.getByRole('img', { name: "Code QR d'enrôlement" })).toBeVisible();
  const secret = (await page.locator('code').first().innerText()).trim();
  await page.getByLabel('Code à six chiffres').fill(totp(secret));
  await page.keyboard.press('Enter');
  return secret;
}

/**
 * Violations graves (sérieuses ou critiques) des règles WCAG A et AA relevées par axe sur la page, une fois les
 * animations finies : axe mesure les couleurs telles qu'affichées, et un fondu lui montrerait des teintes intermédiaires.
 */
export async function seriousViolations(page: Page) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined)),
    ),
  );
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

/** Contrôle l'écran affiché dans chaque thème, choisi au clavier par le bouton d'Olympe, sans violation AA grave. */
export async function auditThemes(page: Page, screen: string) {
  const dark = page.getByRole('button', { name: 'Thème sombre' });
  for (const [scheme, pressed] of [
    ['clair', 'false'],
    ['sombre', 'true'],
  ] as const) {
    if ((await dark.getAttribute('aria-pressed')) !== pressed) await dark.press('Enter');
    await expect(dark).toHaveAttribute('aria-pressed', pressed);
    expect.soft(await seriousViolations(page), `${screen}, thème ${scheme}`).toEqual([]);
  }
}
