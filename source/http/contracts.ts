import {t} from "raiton/contracts"

const actor = {
  actorId: t.optional(t.string()),
  correlationId: t.optional(t.string()),
}

const tenant = {
  tenantId: t.optional(t.string()),
  organizationId: t.optional(t.string()),
}

const principal = t.optional(t.object({
  principalId: t.optional(t.string()),
  tenantId: t.optional(t.string()),
  organizationId: t.optional(t.string()),
  scopes: t.optional(t.array(t.string())),
  roles: t.optional(t.array(t.string())),
}))

// Sources -------------------------------------------------------------------

export const ConnectSourceBody = t.object({
  name: t.string().min(1),
  kind: t.optional(t.string()),
  collectionId: t.optional(t.string()),
  collection: t.optional(t.string()),
  uri: t.optional(t.string()),
  config: t.optional(t.any()),
  acl: t.optional(t.any()),
  freshnessDays: t.optional(t.number()),
  metadata: t.optional(t.any()),
  ...tenant,
  ...actor,
})

export const SourceQuery = t.object({
  collectionId: t.optional(t.string()),
  kind: t.optional(t.string()),
  status: t.optional(t.string()),
  ...tenant,
})

export const SourceOutput = t.object({
  id: t.string(),
  tenantId: t.optional(t.string()),
  collectionId: t.string(),
  name: t.string(),
  kind: t.string(),
  uri: t.optional(t.string()),
  connector: t.string(),
  status: t.string(),
  acl: t.any(),
  freshnessDays: t.number(),
  config: t.optional(t.any()),
  metadata: t.optional(t.any()),
  documentCount: t.number(),
  lastSyncedAt: t.optional(t.string()),
  createdAt: t.string(),
  updatedAt: t.string(),
})

export const DeleteSourceBody = t.object({sourceId: t.string().min(1), ...tenant, ...actor})

export const DeleteSourceOutput = t.object({
  source: SourceOutput,
  orphaned: t.number(),
})

export const ResyncBody = t.object({sourceId: t.string().min(1), ...tenant, ...actor})

export const ResyncOutput = t.object({
  source: SourceOutput,
  fetched: t.number(),
  created: t.number(),
  updated: t.number(),
  unchanged: t.number(),
  orphaned: t.array(t.any()),
  cursor: t.any(),
})

// Ingestion -----------------------------------------------------------------

export const IngestBody = t.object({
  sourceId: t.string().min(1),
  force: t.optional(t.boolean()),
  pipelineVersion: t.optional(t.string()),
  strategy: t.optional(t.string()),
  ...tenant,
  ...actor,
})

export const IndexJobOutput = t.object({
  id: t.string(),
  tenantId: t.optional(t.string()),
  kind: t.string(),
  status: t.string(),
  sourceId: t.optional(t.string()),
  collectionId: t.optional(t.string()),
  documentId: t.optional(t.string()),
  pipelineVersion: t.string(),
  documents: t.number(),
  chunks: t.number(),
  embedded: t.number(),
  indexed: t.number(),
  skipped: t.number(),
  failed: t.number(),
  orphaned: t.number(),
  errors: t.array(t.string()),
  startedAt: t.string(),
  completedAt: t.optional(t.string()),
  metadata: t.optional(t.any()),
})

export const IngestOutput = t.object({
  job: IndexJobOutput,
  source: SourceOutput,
  documents: t.number(),
  chunks: t.number(),
  embedded: t.number(),
  indexed: t.number(),
  skipped: t.number(),
  failed: t.number(),
  invalidated: t.number(),
  errors: t.array(t.string()),
})

export const JobsQuery = t.object({
  sourceId: t.optional(t.string()),
  collectionId: t.optional(t.string()),
  status: t.optional(t.string()),
  kind: t.optional(t.string()),
  ...tenant,
})

// Retrieval and citations ---------------------------------------------------

export const SearchHttpQuery = t.object({
  query: t.string().min(1),
  collectionId: t.optional(t.string()),
  topK: t.optional(t.number()),
  threshold: t.optional(t.number()),
  strategy: t.optional(t.string()),
  rerank: t.optional(t.boolean()),
  filters: t.optional(t.any()),
  clientFilters: t.optional(t.any()),
  principal,
  ...tenant,
})

export const CitationOutput = t.object({
  id: t.string(),
  tenantId: t.optional(t.string()),
  chunkId: t.string(),
  documentId: t.string(),
  sourceId: t.string(),
  collectionId: t.string(),
  sourceName: t.string(),
  documentTitle: t.string(),
  documentVersion: t.number(),
  chunkIndex: t.number(),
  snippet: t.string(),
  uri: t.optional(t.string()),
  freshness: t.any(),
  confidence: t.number(),
  embeddingModel: t.optional(t.string()),
  embeddingVersion: t.optional(t.string()),
  createdAt: t.string(),
})

export const RetrievalResultOutput = t.object({
  chunkId: t.string(),
  documentId: t.string(),
  sourceId: t.string(),
  collectionId: t.string(),
  content: t.string(),
  score: t.number(),
  vectorScore: t.number(),
  lexicalScore: t.number(),
  rerankScore: t.number(),
  chunkIndex: t.number(),
  documentTitle: t.string(),
  documentVersion: t.number(),
  sourceName: t.string(),
  embeddingModel: t.optional(t.string()),
  embeddingVersion: t.optional(t.string()),
  metadata: t.optional(t.any()),
  citation: t.optional(CitationOutput),
})

export const SearchOutput = t.object({
  query: t.string(),
  tenantId: t.optional(t.string()),
  collectionId: t.optional(t.string()),
  strategy: t.string(),
  fallback: t.optional(t.string()),
  topK: t.number(),
  threshold: t.number(),
  rerank: t.boolean(),
  embeddingModel: t.string(),
  embeddingVersion: t.string(),
  results: t.array(RetrievalResultOutput),
  citations: t.array(CitationOutput),
  permissions: t.any(),
  tookMs: t.number(),
  searchedAt: t.string(),
})

export const DocumentQuery = t.object({documentId: t.string().min(1), principal, ...tenant})

export const DocumentsQuery = t.object({
  collectionId: t.optional(t.string()),
  sourceId: t.optional(t.string()),
  principal,
  ...tenant,
})

export const DocumentOutput = t.object({
  id: t.string(),
  tenantId: t.optional(t.string()),
  sourceId: t.string(),
  collectionId: t.string(),
  externalId: t.string(),
  title: t.string(),
  mimeType: t.string(),
  language: t.optional(t.string()),
  content: t.string(),
  contentHash: t.string(),
  version: t.number(),
  status: t.string(),
  pipelineVersion: t.string(),
  classification: t.string(),
  acl: t.any(),
  provenance: t.any(),
  metadata: t.optional(t.any()),
  chunkCount: t.number(),
  indexedAt: t.optional(t.string()),
  invalidatedAt: t.optional(t.string()),
  createdAt: t.string(),
  updatedAt: t.string(),
})

export const CollectionsQuery = t.object({principal, ...tenant})

export const CollectionOutput = t.object({
  id: t.string(),
  tenantId: t.optional(t.string()),
  name: t.string(),
  description: t.optional(t.string()),
  embeddingModel: t.string(),
  embeddingDimensions: t.number(),
  embeddingVersion: t.string(),
  strategy: t.string(),
  chunkSize: t.number(),
  chunkOverlap: t.number(),
  vectorStore: t.string(),
  aclMode: t.string(),
  metadata: t.optional(t.any()),
  createdAt: t.string(),
  updatedAt: t.string(),
})

export const CitationsQuery = t.object({
  documentId: t.optional(t.string()),
  sourceId: t.optional(t.string()),
  collectionId: t.optional(t.string()),
  ...tenant,
})

export const VerifyCitationHttpQuery = t.object({citationId: t.string().min(1), principal, ...tenant})

export const CitationVerificationOutput = t.object({
  valid: t.boolean(),
  reason: t.optional(t.string()),
  citation: t.optional(CitationOutput),
})

// Freshness and reindex -----------------------------------------------------

export const InvalidateDocumentBody = t.object({
  documentId: t.string().min(1),
  reason: t.optional(t.string()),
  ...tenant,
  ...actor,
})

export const ReindexBody = t.object({
  sourceId: t.optional(t.string()),
  documentId: t.optional(t.string()),
  collectionId: t.optional(t.string()),
  reason: t.optional(t.string()),
  ...tenant,
  ...actor,
})

export const ReindexOutput = t.object({
  job: IndexJobOutput,
  targets: t.array(t.string()),
  invalidated: t.number(),
  reindexed: t.number(),
  embedded: t.number(),
  errors: t.array(t.string()),
})

export const FreshnessOutput = t.object({
  checkedAt: t.string(),
  ttlDays: t.number(),
  sources: t.array(t.any()),
  staleDocuments: t.number(),
  dueSources: t.number(),
  command: t.string(),
})

export const DriftHttpQuery = t.object({collectionId: t.optional(t.string()), ...tenant})

export const DriftOutput = t.object({
  checkedAt: t.string(),
  collectionId: t.optional(t.string()),
  embeddingModel: t.string(),
  findings: t.array(t.any()),
  drifted: t.boolean(),
})

// Quality and health --------------------------------------------------------

export const QualityBody = t.object({
  questions: t.array(t.any()),
  collectionId: t.optional(t.string()),
  topK: t.optional(t.number()),
  threshold: t.optional(t.number()),
  principal,
  ...tenant,
  ...actor,
})

export const QualityOutput = t.object({
  id: t.string(),
  tenantId: t.optional(t.string()),
  collectionId: t.string(),
  embeddingModel: t.string(),
  embeddingVersion: t.string(),
  period: t.any(),
  questions: t.number(),
  recall: t.number(),
  precision: t.number(),
  citationValidity: t.number(),
  drift: t.boolean(),
  threshold: t.number(),
  details: t.array(t.any()),
  measuredAt: t.string(),
})

export const QualityQuery = t.object({collectionId: t.optional(t.string()), limit: t.optional(t.number()), ...tenant})

export const HealthOutput = t.object({
  status: t.string(),
  mode: t.string(),
  adapter: t.string(),
  embeddingProvider: t.string(),
  embeddingModel: t.string(),
  embeddingVersion: t.string(),
  vectorStore: t.string(),
  capabilities: t.array(t.string()),
  contractVersion: t.string(),
  migrations: t.any(),
  counts: t.any(),
  checks: t.array(t.any()),
})

/**
 * Schema-first surface consumed by REST, OpenAPI, MCP, Studio and AI structured
 * outputs. Every entry delegates to the same CQRS handler and guards.
 */
export const KNOWLEDGE_HTTP_CONTRACTS = {
  "knowledge.source.connect": {method: "POST", path: "/knowledge/sources", input: ConnectSourceBody, output: SourceOutput, scopes: ["knowledge:write"]},
  "knowledge.source.delete": {method: "DELETE", path: "/knowledge/sources", input: DeleteSourceBody, output: DeleteSourceOutput, scopes: ["knowledge:admin"]},
  "knowledge.sources": {method: "GET", path: "/knowledge/sources", input: SourceQuery, output: t.array(SourceOutput), scopes: ["knowledge:read"]},
  "knowledge.source.resync": {method: "POST", path: "/knowledge/sources/resync", input: ResyncBody, output: ResyncOutput, scopes: ["knowledge:write"]},
  "knowledge.ingest": {method: "POST", path: "/knowledge/ingest", input: IngestBody, output: IngestOutput, scopes: ["knowledge:write"]},
  "knowledge.jobs": {method: "GET", path: "/knowledge/jobs", input: JobsQuery, output: t.array(IndexJobOutput), scopes: ["knowledge:read"]},
  "knowledge.search": {method: "GET", path: "/knowledge/search", input: SearchHttpQuery, output: SearchOutput, scopes: ["knowledge:read"]},
  "knowledge.document.get": {method: "GET", path: "/knowledge/documents/get", input: DocumentQuery, output: DocumentOutput, scopes: ["knowledge:read"]},
  "knowledge.documents": {method: "GET", path: "/knowledge/documents", input: DocumentsQuery, output: t.array(DocumentOutput), scopes: ["knowledge:read"]},
  "knowledge.collections": {method: "GET", path: "/knowledge/collections", input: CollectionsQuery, output: t.array(CollectionOutput), scopes: ["knowledge:read"]},
  "knowledge.citations": {method: "GET", path: "/knowledge/citations", input: CitationsQuery, output: t.array(CitationOutput), scopes: ["knowledge:read"]},
  "knowledge.citation.verify": {method: "GET", path: "/knowledge/citations/verify", input: VerifyCitationHttpQuery, output: CitationVerificationOutput, scopes: ["knowledge:read"]},
  "knowledge.document.invalidate": {method: "POST", path: "/knowledge/documents/invalidate", input: InvalidateDocumentBody, output: DocumentOutput, scopes: ["knowledge:write"]},
  "knowledge.reindex": {method: "POST", path: "/knowledge/reindex", input: ReindexBody, output: ReindexOutput, scopes: ["knowledge:reindex"]},
  "knowledge.freshness": {method: "GET", path: "/knowledge/freshness", input: t.object({...tenant}), output: FreshnessOutput, scopes: ["knowledge:read"]},
  "knowledge.drift": {method: "GET", path: "/knowledge/drift", input: DriftHttpQuery, output: DriftOutput, scopes: ["knowledge:read"]},
  "knowledge.quality.measure": {method: "POST", path: "/knowledge/quality/measure", input: QualityBody, output: QualityOutput, scopes: ["knowledge:read"]},
  "knowledge.quality.list": {method: "GET", path: "/knowledge/quality", input: QualityQuery, output: t.array(QualityOutput), scopes: ["knowledge:read"]},
  "knowledge.health": {method: "GET", path: "/knowledge/health", input: t.object({}), output: HealthOutput, scopes: ["knowledge:read"]},
} as const
