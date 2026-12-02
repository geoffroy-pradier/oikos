# ADR 0016 — Base de simulation distincte, simulateur lancé par le moteur

Date : 2026-12-02 · Statut : acceptée

## Contexte

Le module Simulateur d'Olympe (15.1, 15.2, #761) doit rejouer des jours de jeu avec une configuration candidate.
Le simulateur existe : c'est la commande locale de #284 (`apps/api/src/simulate.ts`), qui joue le banc d'équilibrage sur des mondes neufs, avec les vrais ticks, clôtures et commandes.
Il écrit beaucoup, et il écrit en propriétaire : il crée des mondes, des maisons et des versions de configuration.
Le jouer dans la base du jeu mêlerait ses mondes à ceux des joueurs.
La copie du monde réel que vise 15.1 attend le serveur.

## Décision

- **Une seconde base**, désignée par `SIMULATOR_DATABASE_URL` (`.env.example`) : une base migrée, distincte de celle du jeu, où le simulateur crée ses mondes.
  Le moteur y lance les simulations demandées, une à la fois, et ne garde dans la base du jeu que la demande et son issue (`admin.simulations`).
- **Son identité est vérifiée par la base, pas par le texte de l'adresse** : avant chaque simulation, le moteur prend un verrou consultatif de clé tirée au hasard sur sa propre connexion, puis essaie de le prendre par `SIMULATOR_DATABASE_URL`.
  Un verrou consultatif ne vaut que dans sa base : s'il est refusé, les deux adresses désignent la même base, et la simulation est refusée, son échec noté.
  Une adresse absente est refusée de même.
- **Une adresse explicite** : `SIMULATOR_DATABASE_URL` doit nommer son hôte, son port, son utilisateur et sa base, sinon elle est refusée avant toute connexion.
  node-postgres compléterait une adresse incomplète par `PGHOST`, `PGPORT`, `PGUSER` et `PGDATABASE` : le moteur, qui vérifie, les voit, le simulateur, qui joue, ne les reçoit pas, et les deux viseraient des bases différentes.
- **Le moteur exécute les sources de `apps/api`** : il lance `apps/api/src/simulate.ts` par `node --import tsx`, dans un groupe de processus à lui, avec une liste fermée de variables d'environnement où `DATABASE_URL` est la base de simulation.
  Le moteur ne dépend pas du paquet de l'API, qui dépend déjà du moteur : la frontière est un processus, pas un import.

## Conséquences

- Dans l'image empaquetée du serveur (`infra/docker/bundle.mjs`), ni les sources de l'API ni `tsx` ne sont présents : toute simulation y échouera, son erreur notée. Le simulateur d'Olympe ne sert qu'en local tant que la copie du monde réel n'est pas faite.
- L'isolement ne tient qu'à l'adresse : rien n'empêche le simulateur d'écrire où cette adresse le mène. La vérification par verrou écarte la base du jeu, pas une autre base qu'on ne voulait pas toucher.
  Sur un serveur, `SIMULATOR_DATABASE_URL` devra désigner un rôle qui n'a le droit `CONNECT` que sur la base de simulation, jamais le compte `postgres:postgres` du développement local.
- Fin prévue : la copie du monde réel (15.1), sur le serveur, remplacera les mondes neufs du banc ; elle demandera sa propre décision sur la copie, l'anonymisation et le rôle de connexion.
