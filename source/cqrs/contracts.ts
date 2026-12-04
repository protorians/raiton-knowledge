import {defineCommand, defineQuery, t} from "raiton/contracts"

const ctx = {
  actorId: t.optional(t.string()),
  tenantId: t.optional(t.string()),
  organizationId: t.optional(t.string()),
  correlationId: t.optional(t.string()),
}

// Sources and connectors -----------------------------------------------------

export const ConnectSourceCommand = defineCommand({
  name: "knowledge.source.connect",
  version: 1,
  payload: t.object({
    name: t.string().min(1),
    kind: t.optional(t.string()),
    collectionId: t.optional(t.string()),
    collection: t.optional(t.string()),
    uri: t.optional(t.string()),
    config: t.optional(t.any()),
    acl: t.optional(t.any()),
    freshnessDays: t.optional(t.number()),
    metadata: t.optional(t.any()),
    ...ctx,
  }),
})

export const DeleteSourceCommand = defineCommand({
  name: "knowledge.source.delete",
  version: 1,
  payload: t.object({sourceId: t.string().min(1), ...ctx}),
})

export const ListSourcesQuery = defineQuery({
  name: "knowledge.sources",
  version: 1,
  payload: t.object({
    collectionId: t.optional(t.string()),
    kind: t.optional(t.string()),
    status: t.optional(t.string()),
    ...ctx,
  }),
})

export const ResyncSourceCommand = defineCommand({
  name: "knowledge.source.resync",
  version: 1,
  payload: t.object({sourceId: t.string().min(1), ...ctx}),
})

// Ingestion -----------------------------------------------------------------

export const IngestCommand = defineCommand({
  name: "knowledge.ingest",
  version: 1,
  payload: t.object({
    sourceId: t.string().min(1),
    force: t.optional(t.boolean()),
    pipelineVersion: t.optional(t.string()),
    strategy: t.optional(t.string()),
    ...ctx,
  }),
})

export const ListJobsQuery = defineQuery({
  name: "knowledge.jobs",
  version: 1,
  payload: t.object({
    sourceId: t.optional(t.string()),
    collectionId: t.optional(t.string()),
    status: t.optional(t.string()),
    kind: t.optional(t.string()),
    ...ctx,
  }),
})

// Retrieval and citations ---------------------------------------------------

export const SearchQuery = defineQuery({
  name: "knowledge.search",
  version: 1,
  payload: t.object({
    query: t.string().min(1),
    collectionId: t.optional(t.string()),
    topK: t.optional(t.number()),
    threshold: t.optional(t.number()),
    strategy: t.optional(t.string()),
    rerank: t.optional(t.boolean()),
    filters: t.optional(t.any()),
    clientFilters: t.optional(t.any()),
    principal: t.optional(t.any()),
    ...ctx,
  }),
})

export const GetDocumentQuery = defineQuery({
  name: "knowledge.document.get",
  version: 1,
  payload: t.object({documentId: t.string().min(1), ...ctx}),
})

export const ListDocumentsQuery = defineQuery({
  name: "knowledge.documents",
  version: 1,
  payload: t.object({
    collectionId: t.optional(t.string()),
    sourceId: t.optional(t.string()),
    status: t.optional(t.string()),
    ...ctx,
  }),
})

export const ListCollectionsQuery = defineQuery({
  name: "knowledge.collections",
  version: 1,
  payload: t.object({...ctx}),
})

export const ListCitationsQuery = defineQuery({
  name: "knowledge.citations",
  version: 1,
  payload: t.object({
    documentId: t.optional(t.string()),
    sourceId: t.optional(t.string()),
    collectionId: t.optional(t.string()),
    ...ctx,
  }),
})

export const VerifyCitationQuery = defineQuery({
  name: "knowledge.citation.verify",
  version: 1,
  payload: t.object({citationId: t.string().min(1), ...ctx}),
})

// Freshness and reindex -----------------------------------------------------

export const InvalidateDocumentCommand = defineCommand({
  name: "knowledge.document.invalidate",
  version: 1,
  payload: t.object({
    documentId: t.string().min(1),
    reason: t.optional(t.string()),
    ...ctx,
  }),
})

export const ReindexCommand = defineCommand({
  name: "knowledge.reindex",
  version: 1,
  payload: t.object({
    sourceId: t.optional(t.string()),
    documentId: t.optional(t.string()),
    collectionId: t.optional(t.string()),
    reason: t.optional(t.string()),
    ...ctx,
  }),
})

export const FreshnessQuery = defineQuery({
  name: "knowledge.freshness",
  version: 1,
  payload: t.object({...ctx}),
})

export const DriftQuery = defineQuery({
  name: "knowledge.drift",
  version: 1,
  payload: t.object({collectionId: t.optional(t.string()), ...ctx}),
})

// Quality and health --------------------------------------------------------

export const MeasureQualityCommand = defineCommand({
  name: "knowledge.quality.measure",
  version: 1,
  payload: t.object({
    questions: t.array(t.any()),
    collectionId: t.optional(t.string()),
    topK: t.optional(t.number()),
    threshold: t.optional(t.number()),
    ...ctx,
  }),
})

export const ListQualityQuery = defineQuery({
  name: "knowledge.quality.list",
  version: 1,
  payload: t.object({collectionId: t.optional(t.string()), limit: t.optional(t.number()), ...ctx}),
})

export const KnowledgeHealthQuery = defineQuery({
  name: "knowledge.health",
  version: 1,
  payload: t.object({}),
})
