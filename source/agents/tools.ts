import {defineTool} from "raiton/framework"
import {KnowledgeRuntime} from "../kernel.ts"

function kernel() {
  return KnowledgeRuntime.require()
}

/**
 * Agent tools exposed when @raiton/agents or @raiton/ai is active.
 *
 * They are thin adapters over the same services as REST/CLI/MCP and never
 * delegate an authorization or citation decision to a model.
 */
export const knowledgeSearchTool = defineTool({
  name: "knowledge.search",
  description: "Recherche dans la connaissance autorisée et retourne des passages cités.",
  scopes: ["knowledge:read"],
  inputSchema: {
    type: "object",
    required: ["query"],
    properties: {
      query: {type: "string"},
      collectionId: {type: "string"},
      topK: {type: "number"},
      tenantId: {type: "string"},
    },
  },
  async execute(input) {
    return kernel().retrieval.search({
      query: String(input.query),
      collectionId: input.collectionId as string | undefined,
      topK: input.topK as number | undefined,
      tenantId: input.tenantId as string | undefined,
      actor: {actorId: "agent", tenantId: input.tenantId as string | undefined},
    })
  },
})

export const knowledgeIngestTool = defineTool({
  name: "knowledge.ingest",
  description: "Lance l'ingestion versionnée d'une source connectée.",
  scopes: ["knowledge:write"],
  inputSchema: {
    type: "object",
    required: ["sourceId"],
    properties: {
      sourceId: {type: "string"},
      force: {type: "boolean"},
      tenantId: {type: "string"},
    },
  },
  async execute(input) {
    return kernel().ingestion.ingest({
      sourceId: String(input.sourceId),
      force: Boolean(input.force),
      tenantId: input.tenantId as string | undefined,
      actor: {actorId: "agent", tenantId: input.tenantId as string | undefined},
    })
  },
})

export const knowledgeCollectionsTool = defineTool({
  name: "knowledge.collections",
  description: "Liste les collections, sources et retards de fraîcheur.",
  scopes: ["knowledge:read"],
  inputSchema: {
    type: "object",
    properties: {tenantId: {type: "string"}},
  },
  async execute(input) {
    const runtime = kernel()
    const tenantId = input.tenantId as string | undefined
    return {
      collections: await runtime.retrieval.listCollections({tenantId}),
      sources: await runtime.connectors.listSources({tenantId}),
      freshness: runtime.config.capabilities.includes("freshness")
        ? await runtime.freshness.due(tenantId)
        : null,
    }
  },
})

export const knowledgeReindexTool = defineTool({
  name: "knowledge.reindex",
  description: "Réindexe une collection, un document ou une source.",
  scopes: ["knowledge:write"],
  destructive: true,
  inputSchema: {
    type: "object",
    properties: {
      sourceId: {type: "string"},
      documentId: {type: "string"},
      collectionId: {type: "string"},
      reason: {type: "string"},
      tenantId: {type: "string"},
    },
  },
  async execute(input) {
    return kernel().ingestion.reindex({
      sourceId: input.sourceId as string | undefined,
      documentId: input.documentId as string | undefined,
      collectionId: input.collectionId as string | undefined,
      reason: (input.reason as string | undefined) ?? "agent",
      tenantId: input.tenantId as string | undefined,
      actor: {actorId: "agent", tenantId: input.tenantId as string | undefined},
    })
  },
})

export const KNOWLEDGE_AGENT_TOOLS = [
  knowledgeSearchTool,
  knowledgeIngestTool,
  knowledgeCollectionsTool,
  knowledgeReindexTool,
] as const
