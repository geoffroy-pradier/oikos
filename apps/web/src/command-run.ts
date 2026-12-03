import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CommandResponse } from './api';
import { outcomeKnown } from './pending-keys';

/**
 * Envoi d'une commande depuis une feuille : une seule à la fois, sous une clé d'idempotence liée à la saisie. Issue
 * inconnue (`outcomeKnown` : sans réponse, hors ligne), la même saisie repart sous la même clé ; toute autre issue la rend. Un refus est traduit dans
 * `errorScope.<code>` puis `errors.<code>`, jamais montré brut.
 */
export function useCommandRun(errorScope: string) {
  const { t } = useTranslation();
  const keys = useRef(new Map<string, string>());
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  async function run<T>(
    input: unknown,
    send: (key: string) => Promise<CommandResponse<T>>,
  ): Promise<CommandResponse<T> | null> {
    if (running.current) return null;
    running.current = true;
    setBusy(true);
    setRefusal(null);
    const intent = JSON.stringify(input);
    const key = keys.current.get(intent) ?? crypto.randomUUID();
    keys.current.set(intent, key);
    try {
      const result = await send(key);
      if (outcomeKnown(result)) keys.current.delete(intent);
      if (!result.ok) {
        const { code } = result.error;
        setRefusal(t([`${errorScope}.${code}`, `errors.${code}`, 'errors.INTERNAL']));
      }
      return result;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return { run, busy, refusal, clearRefusal: () => setRefusal(null) };
}
