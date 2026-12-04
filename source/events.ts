import {defineEvent, t} from "raiton/contracts"

const envelope = {
  eventId: t.string(),
  occurredAt: t.string(),
  tenantId: t.optional(t.string()),
  actorId: t.optional(t.string()),
  correlationId: t.optional(t.string()),
}

export const KnowledgeInstallationCompleted = defineEvent({
  name: "knowledge.installation.completed",
  version: 1,
  payload: t.object({
    ...envelope,
    mode: t.string(),
    capabilities: t.array(t.string()),
    adapter: t.string(),
    embeddingModel: t.string(),
    vectorStore: t.string(),
  }),
})

export const KnowledgeStarted = defineEvent({
  name: "knowledge.started",
  version: 1,
  payload: t.object({
    ...envelope,
    capabilities: t.array(t.string()),
    adapter: t.string(),
    embeddingModel: t.string(),
    embeddingVersion: t.string(),
    vectorStore: t.string(),
    health: t.optional(t.string()),
  }),
})

export const KnowledgeSourceConnected = defineEvent({
  name: "knowledge.source.connected",
  version: 1,
  payload: t.object({
    ...envelope,
    sourceId: t.string(),
    collectionId: t.string(),
    kind: t.string(),
    name: t.string(),
  }),
})

export const KnowledgeSourceResynced = defineEvent({
  name: "knowledge.source.resynced",
  version: 1,
  payload: t.object({
    ...envelope,
    sourceId: t.string(),
    fetched: t.number(),
    created: t.number(),
    updated: t.number(),
    unchanged: t.number(),
    orphaned: t.number(),
  }),
})

export const KnowledgeSourceOrphaned = defineEvent({
  name: "knowledge.source.orphaned",
  version: 1,
  payload: t.object({
    ...envelope,
    sourceId: t.string(),
    documentId: t.string(),
    externalId: t.string(),
  }),
})

export const KnowledgeIngestionStarted = defineEvent({
  name: "knowledge.ingestion.started",
  version: 1,
  payload: t.object({
    ...envelope,
    jobId: t.string(),
    sourceId: t.string(),
    collectionId: t.string(),
    pipelineVersion: t.string(),
  }),
})

export const KnowledgeIngestionCompleted = defineEvent({
  name: "knowledge.ingestion.completed",
  version: 1,
  payload: t.object({
    ...envelope,
    jobId: t.string(),
    sourceId: t.string(),
    documents: t.number(),
    chunks: t.number(),
    embedded: t.number(),
    indexed: t.number(),
    skipped: t.number(),
  }),
})

export const KnowledgeIngestionFailed = defineEvent({
  name: "knowledge.ingestion.failed",
  version: 1,
  payload: t.object({
    ...envelope,
    jobId: t.string(),
    sourceId: t.string(),
    failed: t.number(),
    errors: t.array(t.string()),
  }),
})

export const KnowledgeChunksIndexed = defineEvent({
  name: "knowledge.chunks.indexed",
  version: 1,
  payload: t.object({
    ...envelope,
    documentId: t.string(),
    sourceId: t.string(),
    collectionId: t.string(),
    chunks: t.number(),
    embeddingModel: t.string(),
    embeddingVersion: t.string(),
  }),
})

export const KnowledgeEmbeddingsRecalculated = defineEvent({
  name: "knowledge.embeddings.recalculated",
  version: 1,
  payload: t.object({
    ...envelope,
    collectionId: t.string(),
    chunks: t.number(),
    model: t.string(),
    version: t.string(),
    dimensions: t.number(),
  }),
})

export const KnowledgeVectorStoreUnavailable = defineEvent({
  name: "knowledge.vector-store.unavailable",
  version: 1,
  payload: t.object({
    ...envelope,
    provider: t.string(),
    reason: t.string(),
  }),
})

export const KnowledgeRetrievalExecuted = defineEvent({
  name: "knowledge.retrieval.executed",
  version: 1,
  payload: t.object({
    ...envelope,
    queryHash: t.string(),
    collectionId: t.optional(t.string()),
    strategy: t.string(),
    results: t.number(),
    citations: t.number(),
    denied: t.number(),
    fallback: t.optional(t.string()),
  }),
})

export const KnowledgeCitationBuilt = defineEvent({
  name: "knowledge.citation.built",
  version: 1,
  payload: t.object({
    ...envelope,
    citationId: t.string(),
    documentId: t.string(),
    sourceId: t.string(),
    chunkId: t.string(),
    confidence: t.number(),
  }),
})

export const KnowledgeDocumentInvalidated = defineEvent({
  name: "knowledge.document.invalidated",
  version: 1,
  payload: t.object({
    ...envelope,
    documentId: t.string(),
    sourceId: t.string(),
    reason: t.string(),
  }),
})

export const KnowledgeReindexRequested = defineEvent({
  name: "knowledge.reindex.requested",
  version: 1,
  payload: t.object({
    ...envelope,
    scope: t.string(),
    targets: t.array(t.string()),
    reason: t.string(),
  }),
})

export const KnowledgeDriftDetected = defineEvent({
  name: "knowledge.drift.detected",
  version: 1,
  payload: t.object({
    ...envelope,
    collectionId: t.string(),
    embeddingModel: t.string(),
    period: t.string(),
    findings: t.number(),
    severity: t.string(),
  }),
})

export const KnowledgeQualityMeasured = defineEvent({
  name: "knowledge.quality.measured",
  version: 1,
  payload: t.object({
    ...envelope,
    measurementId: t.string(),
    collectionId: t.string(),
    embeddingModel: t.string(),
    recall: t.number(),
    precision: t.number(),
    citationValidity: t.number(),
    drift: t.boolean(),
  }),
})

export const KnowledgePermissionsDenied = defineEvent({
  name: "knowledge.permissions.denied",
  version: 1,
  payload: t.object({
    ...envelope,
    principalId: t.optional(t.string()),
    resourceType: t.string(),
    resourceId: t.string(),
    reason: t.string(),
  }),
})

export const KnowledgeFilterContradiction = defineEvent({
  name: "knowledge.permissions.contradiction",
  version: 1,
  payload: t.object({
    ...envelope,
    principalId: t.optional(t.string()),
    authoritativeTenantId: t.optional(t.string()),
    attemptedTenantId: t.optional(t.string()),
    filters: t.array(t.string()),
  }),
})

export const KNOWLEDGE_EVENTS = {
  KnowledgeInstallationCompleted,
  KnowledgeStarted,
  KnowledgeSourceConnected,
  KnowledgeSourceResynced,
  KnowledgeSourceOrphaned,
  KnowledgeIngestionStarted,
  KnowledgeIngestionCompleted,
  KnowledgeIngestionFailed,
  KnowledgeChunksIndexed,
  KnowledgeEmbeddingsRecalculated,
  KnowledgeVectorStoreUnavailable,
  KnowledgeRetrievalExecuted,
  KnowledgeCitationBuilt,
  KnowledgeDocumentInvalidated,
  KnowledgeReindexRequested,
  KnowledgeDriftDetected,
  KnowledgeQualityMeasured,
  KnowledgePermissionsDenied,
  KnowledgeFilterContradiction,
} as const
