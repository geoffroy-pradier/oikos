import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { signIn } from './helpers';

// Refus de Supabase Auth (#1136) : l'échec de `signIn` cite le message affiché et la réponse reçue, au lieu d'un
// statut introuvable. Les refus sont simulés : la CLI n'applique pas ces limites.
const refusal = {
  status: 429,
  contentType: 'application/json',
  headers: { 'access-control-allow-origin': '*' },
  body: JSON.stringify({
    code: 429,
    error_code: 'over_request_rate_limit',
    msg: 'Request rate limit reached',
  }),
};

test('demande de lien refusée : l’échec de connexion dit pourquoi', async ({ page }) => {
  await page.route(
    (url) => url.pathname.endsWith('/auth/v1/otp'),
    (route) => route.fulfill(refusal),
  );
  const email = `olympe-${randomUUID()}@example.test`;
  const failure = String(await signIn(page, email).catch((error: unknown) => error));
  const shown = "L'envoi a échoué. Réessayez dans un instant.";
  expect(failure).toContain(`Connexion de ${email} en échec : l'écran affiche « ${shown} »`);
  expect(failure).toContain('Supabase Auth a répondu HTTP 429');
  expect(failure).toContain('over_request_rate_limit');
  await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toHaveText(shown);
  await expect(page.getByRole('status').filter({ hasText: email })).toHaveCount(0);
});

test('lien magique refusé à l’ouverture : l’échec de connexion cite la réponse de Supabase Auth', async ({
  page,
}) => {
  await page.route(
    (url) => url.pathname.endsWith('/auth/v1/verify'),
    (route) => route.fulfill(refusal),
  );
  const email = `olympe-${randomUUID()}@example.test`;
  const failure = String(await signIn(page, email).catch((error: unknown) => error));
  expect(failure).toContain(`Lien magique de ${email} refusé : HTTP 429`);
  expect(failure).toContain('Request rate limit reached');
});

test('lien magique expiré : la redirection de Supabase Auth porte l’erreur, que l’échec de connexion cite', async ({
  page,
  baseURL,
}) => {
  const error = 'error=access_denied&error_code=otp_expired';
  const description = 'error_description=Email+link+is+invalid+or+has+expired';
  await page.route(
    (url) => url.pathname.endsWith('/auth/v1/verify'),
    (route) =>
      route.fulfill({ status: 303, headers: { location: `${baseURL}/#${error}&${description}` } }),
  );
  const email = `olympe-${randomUUID()}@example.test`;
  const failure = String(await signIn(page, email).catch((reason: unknown) => reason));
  expect(failure).toContain(
    `Lien magique de ${email} refusé par Supabase Auth : Email link is invalid or has expired.`,
  );
});
