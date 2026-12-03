import type { Db } from '@oikos/db';
import {
  OperationNodeTransformer,
  QueryNode,
  sql,
  TableNode,
  type KyselyPlugin,
  type OperationNode,
  type QueryId,
  type SelectQueryNode,
  type ValueNode,
} from 'kysely';

/**
 * La base vue à travers `db`, où `game.worlds` ne contient que les mondes donnés : toute lecture de la table
 * des mondes est restreinte à eux, le reste de la base est inchangé (mêmes connexions, mêmes transactions).
 *
 * Pour les essais des passages « tous les mondes » (`advanceAllWorlds`, `closeAllWorlds`, `runAllStewards`, tâches
 * d'IA) sur une base partagée (#878, #1130, #1520) : sans elle, un passage parcourt aussi les mondes laissés par les
 * fichiers d'essai précédents ou voisins, et rattrape leurs ticks. Sa durée dépend alors de ce que la base contient, et il
 * joue chez les autres, ou eux chez lui.
 */
export function onlyWorlds(db: Db, worldIds: readonly string[]): Db {
  const filter = sql`game.worlds.id = any(${[...worldIds]}::uuid[])`.toOperationNode();
  const isWorlds = (node: OperationNode) =>
    TableNode.is(node) &&
    node.table.schema?.name === 'game' &&
    node.table.identifier.name === 'worlds';
  class Narrow extends OperationNodeTransformer {
    protected override transformSelectQuery(
      node: SelectQueryNode,
      queryId?: QueryId,
    ): SelectQueryNode {
      const query = super.transformSelectQuery(node, queryId);
      return query.from?.froms.some(isWorlds) ? QueryNode.cloneWithWhere(query, filter) : query;
    }
  }
  const narrow = new Narrow();
  const plugin: KyselyPlugin = {
    transformQuery: ({ node, queryId }) => narrow.transformNode(node, queryId),
    transformResult: async ({ result }) => result,
  };
  return db.withPlugin(plugin);
}

/**
 * La base vue à travers `db`, en panne pour un monde : toute requête qui porte l'identifiant de ce monde échoue sur
 * `message`, avant d'atteindre la base ; les autres mondes ne voient rien.
 *
 * Pour les essais d'un passage « tous les mondes » (#1520) : un monde en échec est rapporté et ne retient pas les
 * suivants. Un fournisseur d'IA qui lève ne fait pas échouer un monde, la passerelle rend alors le repli (règle 6).
 */
export function failingWorld(db: Db, worldId: string, message = 'panne simulée'): Db {
  class Refuse extends OperationNodeTransformer {
    protected override transformValue(node: ValueNode, queryId?: QueryId): ValueNode {
      if (node.value === worldId) throw new Error(message);
      return super.transformValue(node, queryId);
    }
  }
  const refuse = new Refuse();
  return db.withPlugin({
    transformQuery: ({ node, queryId }) => refuse.transformNode(node, queryId),
    transformResult: async ({ result }) => result,
  });
}
