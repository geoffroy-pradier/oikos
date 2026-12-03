import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Plusieurs tests de l'horloge parcourent une année tick par tick (clôtures, bascules de saison).
    // Ils prennent moins d'une demi-seconde seuls, mais dépassent le délai par défaut de 5 s quand le job
    // `static` fait tourner les tests de tous les paquets en même temps sur un runner chargé : rouge
    // intermittent de `main` le 3 décembre 2026.
    testTimeout: 30_000,
  },
});
