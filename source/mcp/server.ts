import {Hookable, McpArg, McpServer, McpTool} from "raiton/framework"
import {KnowledgeRuntime} from "../kernel.ts"

function kernel() {
  return KnowledgeRuntime.require()
}

/**
 * MCP surface of @raiton/knowledge.
 *
 * Tools declare scopes and audit annotations. They delegate to the same
 * services as HTTP, CLI and Studio: tenant resolution, ACL filtering and
 * citation verification are never reimplemented here.
 */
@Hookable()
@McpServer({
  name: "knowledge",
  version: "0.1.0-beta.3",
  path: "/__raiton/mcp/knowledge",
  description: "RAG et mémoire : connecteurs, ingestion, retrieval hybride, citations, permissions et fraîcheur.",
  exposeDestructive: false,
  rateLimitPerMinute: 120,
})
export class KnowledgeMcpServer {
  @McpTool({
    name: "knowledge.search",
    description: "Recherche dans les collections autorisées et retourne des citations vérifiables.",
    scopes: ["knowledge:read"],
    annotations: {readOnlyHint: true, destructiveHint: false, idempotentHint: true},
  })
  async search(
    @McpArg("query", "Question ou requête de recherche") query: string,
    @McpArg({name: "collectionId", description: "Collection ciblée", required: false}) collectionId?: string,
    @McpArg({name: "topK", description: "Nombre de passages", required: false}) topK?: number,
    @McpArg({name: "tenantId", description: "Tenant", required: false}) tenantId?: string,
  ) {
    return kernel().retrieval.search({
      query,
      collectionId,
      topK: topK ? Number(topK) : undefined,
      tenantId,
      actor: {actorId: "mcp", tenantId},
    })
  }

  @McpTool({
    name: "knowledge.ingest",
    description: "Lance ou relance l'ingestion versionnée d'une source.",
    scopes: ["knowledge:write"],
    annotations: {readOnlyHint: false, destructiveHint: false, idempotentHint: true},
  })
  async ingest(
    @McpArg("sourceId", "Identifiant de la source") sourceId: string,
    @McpArg({name: "force", description: "Réindexe même si le hash est inchangé", required: false}) force?: boolean,
    @McpArg({name: "tenantId", description: "Tenant", required: false}) tenantId?: string,
  ) {
    return kernel().ingestion.ingest({
      sourceId,
      force: Boolean(force),
      tenantId,
      actor: {actorId: "mcp", tenantId},
    })
  }

  @McpTool({
    name: "knowledge.collections",
    description: "Liste les collections, sources et l'état de fraîcheur.",
    scopes: ["knowledge:read"],
    annotations: {readOnlyHint: true, destructiveHint: false, idempotentHint: true},
  })
  async collections(
    @McpArg({name: "tenantId", description: "Tenant", required: false}) tenantId?: string,
  ) {
    const runtime = kernel()
    const collections = await runtime.retrieval.listCollections({tenantId})
    const sources = await runtime.connectors.listSources({tenantId})
    const freshness = runtime.config.capabilities.includes("freshness")
      ? await runtime.freshness.due(tenantId)
      : null
    return {collections, sources, freshness}
  }

  @McpTool({
    name: "knowledge.reindex",
    description: "Réindexe une collection, un document ou une source.",
    scopes: ["knowledge:write"],
    annotations: {readOnlyHint: false, destructiveHint: true, idempotentHint: true},
  })
  async reindex(
    @McpArg({name: "sourceId", description: "Source à réindexer", required: false}) sourceId?: string,
    @McpArg({name: "documentId", description: "Document à réindexer", required: false}) documentId?: string,
    @McpArg({name: "collectionId", description: "Collection à réindexer", required: false}) collectionId?: string,
    @McpArg({name: "reason", description: "Motif", required: false}) reason?: string,
    @McpArg({name: "tenantId", description: "Tenant", required: false}) tenantId?: string,
  ) {
    return kernel().ingestion.reindex({
      sourceId,
      documentId,
      collectionId,
      reason: reason ?? "mcp",
      tenantId,
      actor: {actorId: "mcp", tenantId},
    })
  }
}
