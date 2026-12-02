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
} from 'kysely';

/**
 * La base vue à travers `db`, où `game.worlds` ne contient que les mondes donnés : toute lecture de la table
 * des mondes est restreinte à eux, le reste de la base est inchangé (mêmes connexions, mêmes transactions).
 *
 * Pour les essais des passages « tous les mondes » (`advanceAllWorlds`, `closeAllWorlds`, `runAllStewards`) sur une
 * base partagée (#878, #1130) : sans elle, un passage parcourt aussi les mondes laissés par les fichiers d'essai
 * précédents ou voisins, et rattrape leurs ticks. Sa durée dépend alors de ce que la base contient, et il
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
