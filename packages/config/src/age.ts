/**
 * Âges légaux (docs/specs/18-indicateurs-risques-conformite.md, Conformité ; 09-monetisation.md ; #750) : inscription à
 * partir de 15 ans, âge du consentement numérique en France, et achats réservés aux majeurs. Ce sont des règles de
 * droit, pas des valeurs d'équilibrage : elles ne sont ni versionnées en base ni réglables par Olympe, mais restent hors
 * du code des applications (règle 1 du `CLAUDE.md`). L'API et le client joueur lisent les mêmes.
 */
export const AGE_RULES = Object.freeze({
  /** Années révolues pour fonder une maison, donc pour jouer (`house.create`, `TOO_YOUNG`). */
  minimumAge: 15,
  /** Années révolues pour acheter (spécification 9). */
  adultAge: 18,
});
