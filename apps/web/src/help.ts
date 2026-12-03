/**
 * Aide contextuelle (#1475) : pour chaque écran, les termes du glossaire (`docs/glossary.md`) qu'un joueur y
 * rencontre. Les textes sont dans les catalogues (`help.screens.<écran>`, `help.terms.<terme>`), jamais ici.
 * Une aide dit ce qu'est un terme, jamais un chiffre d'équilibrage : ceux-ci restent dans la configuration.
 */
export const HELP_SCREENS = {
  home: ['oikos', 'wealth', 'drachma', 'honor', 'hybris'],
  sites: ['oikos', 'steward', 'drachma'],
  agora: ['agora', 'escrow', 'drachma'],
  city: ['polis', 'metic', 'citizen', 'archon', 'league', 'conflict'],
  temple: ['charis', 'offering', 'grace', 'hybris', 'nemesis', 'pythia'],
  liturgy: ['liturgy', 'splendor', 'evasion', 'liquidWealth', 'honor'],
  map: ['coaster', 'roundShip', 'escort', 'convoy', 'portDues', 'laidUp'],
  banks: ['bank', 'vault', 'deposit', 'bottomry', 'bankRun'],
  property: ['property', 'lease', 'condition', 'resale'],
  finances: ['drachma', 'liquidWealth', 'wealth'],
  staff: ['steward', 'drachma'],
  merchants: ['merchant', 'visit', 'counterOffer', 'dialogue'],
} as const satisfies Record<string, readonly string[]>;

export type HelpScreen = keyof typeof HELP_SCREENS;
