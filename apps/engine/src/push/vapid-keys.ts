// Génère une paire de clés VAPID pour le poste local : `pnpm vapid:keys >> .env` (voir `.env.example`). Jamais pour la
// production, dont la paire est saisie par un humain (#769).
import { generateVapidKeys, vapidEnvLines } from './vapid';

process.stdout.write(vapidEnvLines(generateVapidKeys()));
