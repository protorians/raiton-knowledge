/**
 * Public contracts of @raiton/knowledge.
 *
 * The module owns the knowledge layer of the ecosystem: connectors, versioned
 * ingestion, chunking, embeddings, vector stores, hybrid retrieval, verifiable
 * citations, permissions and freshness. It orchestrates the host Raiton runtime
 * and never reimplements auth, queues, an LLM or an ORM.
 */

// ---------------------------------------------------------------------------
// Capabilities
// ---------------------------------------------------------------------------

export const CAPABILITIES = [
  "foundation",
  "connectors",
  "ingestion",
  "chunking",
  "embeddings",
  "vector-stores",
  "retrieval",
  "citations",
  "permissions",
  "freshness",
] as const

export type CapabilityId = (typeof CAPABILITIES)[number]

export const CAPABILITY_CODES = {
  foundation: "001",
  connectors: "002",
  ingestion: "003",
  chunking: "004",
  embeddings: "005",
  "vector-stores": "006",
  retrieval: "007",
  citations: "008",
  permissions: "009",
  freshness: "010",
} as const

export type CapabilityCode = (typeof CAPABILITY_CODES)[CapabilityId]
export type CapabilityInput = CapabilityId | CapabilityCode | string

export interface CapabilityDefinition {
  id: CapabilityId
  code: CapabilityCode
  label: string
  summary: string
  requires: readonly CapabilityId[]
  aliases: readonly string[]
  service: string | null
  routes: readonly string[]
  commands: readonly string[]
  mcpTools: readonly string[]
  events: readonly string[]
}

export const CAPABILITY_DEFINITIONS: readonly CapabilityDefinition[] = [
  {
    id: "foundation",
    code: "001",
    label: "Socle et configuration",
    summary: "Noyau, configuration validée, adaptateur, plugin Raiton, diagnostic et cycle de vie.",
    requires: [],
    aliases: ["core", "socle", "base"],
    service: "KnowledgeKernel",
    routes: ["/knowledge/health"],
    commands: ["init", "doctor", "capabilities", "generate"],
    mcpTools: [],
    events: ["KnowledgeStarted", "KnowledgeInstallationCompleted"],
  },
  {
    id: "connectors",
    code: "002",
    label: "Connecteurs",
    summary: "Sources fichiers, URLs, mémoire, stockage, bases, CMS et SaaS avec curseur, reprise et provenance.",
    requires: ["foundation"],
    aliases: ["connector", "sources", "sync"],
    service: "ConnectorService",
    routes: ["/knowledge/sources", "/knowledge/sources/resync"],
    commands: ["ingest"],
    mcpTools: ["knowledge.ingest"],
    events: ["KnowledgeSourceConnected", "KnowledgeSourceResynced", "KnowledgeSourceOrphaned"],
  },
  {
    id: "ingestion",
    code: "003",
    label: "Ingestion",
    summary: "Pipelines versionnés, normalisation, validation, déduplication et suivi de provenance.",
    requires: ["connectors"],
    aliases: ["ingest", "pipeline"],
    service: "IngestionService",
    routes: ["/knowledge/ingest", "/knowledge/jobs"],
    commands: ["ingest"],
    mcpTools: ["knowledge.ingest"],
    events: ["KnowledgeIngestionStarted", "KnowledgeIngestionCompleted", "KnowledgeIngestionFailed"],
  },
  {
    id: "chunking",
    code: "004",
    label: "Chunking",
    summary: "Découpage fixe, structurel et par phrases avec recouvrement et conservation des métadonnées.",
    requires: ["ingestion"],
    aliases: ["chunks", "split"],
    service: "ChunkingService",
    routes: ["/knowledge/chunks"],
    commands: ["ingest"],
    mcpTools: [],
    events: ["KnowledgeChunksIndexed"],
  },
  {
    id: "embeddings",
    code: "005",
    label: "Embeddings",
    summary: "Fournisseur délégué, versionnement du modèle, validation des dimensions et recalcul contrôlé.",
    requires: ["ingestion"],
    aliases: ["embedding", "vectors"],
    service: "EmbeddingService",
    routes: ["/knowledge/embeddings"],
    commands: ["reindex"],
    mcpTools: ["knowledge.reindex"],
    events: ["KnowledgeEmbeddingsRecalculated"],
  },
  {
    id: "vector-stores",
    code: "006",
    label: "Vector stores",
    summary: "Contrat de stockage vectoriel, store mémoire et adaptateurs pgvector, Qdrant, Weaviate et Pinecone.",
    requires: ["embeddings"],
    aliases: ["vector-store", "vectorstore", "vectors"],
    service: "VectorStoreService",
    routes: ["/knowledge/vector-stores"],
    commands: ["doctor"],
    mcpTools: [],
    events: ["KnowledgeVectorStoreUnavailable"],
  },
  {
    id: "retrieval",
    code: "007",
    label: "Retrieval hybride",
    summary: "Recherche texte + vecteurs, filtres serveur, seuils, rerank déterministe et index de secours déclaré.",
    requires: ["vector-stores"],
    aliases: ["search", "retrieve", "rag"],
    service: "RetrievalService",
    routes: ["/knowledge/search"],
    commands: ["search"],
    mcpTools: ["knowledge.search"],
    events: ["KnowledgeRetrievalExecuted"],
  },
  {
    id: "citations",
    code: "008",
    label: "Citations",
    summary: "Sources, documents, versions, passages, fraîcheur et confiance vérifiables.",
    requires: ["retrieval"],
    aliases: ["citation", "provenance"],
    service: "CitationService",
    routes: ["/knowledge/citations"],
    commands: ["search"],
    mcpTools: ["knowledge.search"],
    events: ["KnowledgeCitationBuilt"],
  },
  {
    id: "permissions",
    code: "009",
    label: "Permissions",
    summary: "Filtrage par principal, organisation, tenant et ACL de source avant scoring et rerank.",
    requires: ["retrieval"],
    aliases: ["acl", "access", "security"],
    service: "PermissionService",
    routes: ["/knowledge/collections"],
    commands: ["search"],
    mcpTools: ["knowledge.search", "knowledge.collections"],
    events: ["KnowledgePermissionsDenied", "KnowledgeFilterContradiction"],
  },
  {
    id: "freshness",
    code: "010",
    label: "Fraîcheur",
    summary: "TTL, invalidation événementielle, réindexation due, diagnostic du retard et détection de dérive.",
    requires: ["ingestion"],
    aliases: ["ttl", "stale", "reindex"],
    service: "FreshnessService",
    routes: ["/knowledge/freshness"],
    commands: ["reindex", "doctor"],
    mcpTools: ["knowledge.reindex"],
    events: ["KnowledgeDocumentInvalidated", "KnowledgeReindexRequested", "KnowledgeDriftDetected"],
  },
]

export const CAPABILITY_BY_ID: Readonly<Record<CapabilityId, CapabilityDefinition>> = Object.fromEntries(
  CAPABILITY_DEFINITIONS.map(definition => [definition.id, definition]),
) as Record<CapabilityId, CapabilityDefinition>

export const CAPABILITY_BY_CODE: Readonly<Record<string, CapabilityDefinition>> = Object.fromEntries(
  CAPABILITY_DEFINITIONS.map(definition => [definition.code, definition]),
) as Record<string, CapabilityDefinition>

/** Capabilities with a working implementation in this revision. */
export const IMPLEMENTED_CAPABILITIES: readonly CapabilityId[] = [...CAPABILITIES]

// ---------------------------------------------------------------------------
// Common value objects
// ---------------------------------------------------------------------------

export type KnowledgeMode = "single" | "multi"
export type KnowledgeErrorOutcome = "success" | "failure" | "denied"
export type ClassificationLevel = "public" | "internal" | "confidential" | "restricted"

export interface KnowledgeActor {
  actorId?: string
  tenantId?: string
  organizationId?: string
  scopes?: readonly string[]
  correlationId?: string
}

export interface KnowledgeEventContext {
  tenantId?: string
  actorId?: string
  correlationId?: string
}

export interface KnowledgePrincipal {
  principalId?: string
  tenantId?: string
  organizationId?: string
  scopes?: readonly string[]
  roles?: readonly string[]
}

/** Tenant-scoped resource understood by the permission evaluator. */
export interface TenantResource {
  tenantId?: string
  sourceId?: string
  collectionId?: string
  acl?: SourceAcl
}

// ---------------------------------------------------------------------------
// Sources and connectors
// ---------------------------------------------------------------------------

export type SourceKind = "memory" | "file" | "url" | "storage" | "database" | "cms" | "saas"
export type SourceStatus = "connected" | "syncing" | "ready" | "degraded" | "orphaned" | "disabled"

export type AclVisibility = "tenant" | "organization" | "principal" | "public"

export interface SourceAcl {
  visibility: AclVisibility
  principals?: string[]
  organizations?: string[]
  classification?: ClassificationLevel
}

export interface ConnectorCursor {
  id: string
  tenantId?: string
  sourceId: string
  value: string | null
  version: number
  lastSyncAt?: string
  lastFullSyncAt?: string
  updatedAt: string
}

export interface Source {
  id: string
  tenantId?: string
  collectionId: string
  name: string
  kind: SourceKind
  uri?: string
  connector: string
  status: SourceStatus
  acl: SourceAcl
  freshnessDays: number
  config?: Record<string, unknown>
  metadata?: Record<string, unknown>
  documentCount: number
  lastSyncedAt?: string
  createdAt: string
  updatedAt: string
}

export interface ConnectorDocument {
  externalId: string
  title: string
  content: string
  mimeType?: string
  uri?: string
  language?: string
  revision?: string
  hash?: string
  acl?: SourceAcl
  metadata?: Record<string, unknown>
}

export interface ConnectorBatch {
  documents: ConnectorDocument[]
  cursor: string | null
  /** External identifiers known to have been removed by the source. */
  deletedExternalIds?: string[]
  hasMore?: boolean
}

export interface ConnectorFetchInput {
  source: Source
  cursor?: ConnectorCursor | null
  tenantId?: string
}

export interface ConnectSourceInput {
  name: string
  kind?: SourceKind
  collectionId?: string
  collection?: string
  uri?: string
  config?: Record<string, unknown>
  acl?: SourceAcl
  freshnessDays?: number
  tenantId?: string
  metadata?: Record<string, unknown>
  actor?: KnowledgeActor
}

export interface KnowledgeConnector {
  readonly name: string
  readonly kind: SourceKind
  fetch(input: ConnectorFetchInput): Promise<ConnectorBatch>
}

// ---------------------------------------------------------------------------
// Documents, chunks, collections
// ---------------------------------------------------------------------------

export type DocumentStatus = "pending" | "indexed" | "stale" | "orphaned" | "failed" | "invalidated"
export type ChunkStatus = "active" | "invalidated"

export interface DocumentProvenance {
  connector: string
  externalId: string
  uri?: string
  path?: string
  revision?: string
  fetchedAt: string
  hash: string
}

export interface KnowledgeDocument {
  id: string
  tenantId?: string
  sourceId: string
  collectionId: string
  externalId: string
  title: string
  mimeType: string
  language?: string
  content: string
  contentHash: string
  version: number
  status: DocumentStatus
  pipelineVersion: string
  classification: ClassificationLevel
  acl: SourceAcl
  provenance: DocumentProvenance
  metadata?: Record<string, unknown>
  chunkCount: number
  indexedAt?: string
  invalidatedAt?: string
  createdAt: string
  updatedAt: string
}

export type ChunkStrategy = "fixed" | "heading" | "sentence"

export interface Chunk {
  id: string
  tenantId?: string
  documentId: string
  sourceId: string
  collectionId: string
  index: number
  content: string
  contentHash: string
  offset: number
  length: number
  strategy: ChunkStrategy
  heading?: string
  status: ChunkStatus
  embeddingModel?: string
  embeddingVersion?: string
  metadata?: Record<string, unknown>
  createdAt: string
  updatedAt: string
}

export interface ChunkDraft {
  content: string
  offset: number
  index: number
  heading?: string
  metadata?: Record<string, unknown>
}

export interface Collection {
  id: string
  tenantId?: string
  name: string
  description?: string
  embeddingModel: string
  embeddingDimensions: number
  embeddingVersion: string
  strategy: ChunkStrategy
  chunkSize: number
  chunkOverlap: number
  vectorStore: string
  aclMode: AclMode
  metadata?: Record<string, unknown>
  createdAt: string
  updatedAt: string
}

export interface EmbeddingRecord {
  id: string
  tenantId?: string
  chunkId: string
  documentId: string
  sourceId: string
  collectionId: string
  model: string
  version: string
  dimensions: number
  vector: number[]
  contentHash: string
  createdAt: string
  updatedAt: string
}

// ---------------------------------------------------------------------------
// Retrieval and citations
// ---------------------------------------------------------------------------

export type RetrievalStrategy = "hybrid" | "vector" | "lexical"
export type RetrievalFallback = "none" | "lexical"

export interface RetrievalFilters {
  sourceId?: string
  collectionId?: string
  sourceIds?: string[]
  language?: string
  classification?: ClassificationLevel
  metadata?: Record<string, unknown>
}

export interface RetrievalQuery {
  query: string
  tenantId?: string
  collectionId?: string
  principal?: KnowledgePrincipal
  topK?: number
  threshold?: number
  strategy?: RetrievalStrategy
  rerank?: boolean
  filters?: RetrievalFilters
  /** Untrusted filters supplied by a client; the server intersects them. */
  clientFilters?: RetrievalFilters
  actor?: KnowledgeActor
}

export interface RetrievalResultItem {
  chunkId: string
  documentId: string
  sourceId: string
  collectionId: string
  content: string
  score: number
  vectorScore: number
  lexicalScore: number
  rerankScore: number
  chunkIndex: number
  documentTitle: string
  documentVersion: number
  sourceName: string
  embeddingModel?: string
  embeddingVersion?: string
  metadata?: Record<string, unknown>
  citation?: Citation
}

export interface RetrievalPermissionSummary {
  principalId?: string
  tenantId?: string
  filtered: number
  contradictions: string[]
  denied: number
}

export interface RetrievalResult {
  query: string
  tenantId?: string
  collectionId?: string
  strategy: RetrievalStrategy
  fallback?: RetrievalFallback
  topK: number
  threshold: number
  rerank: boolean
  embeddingModel: string
  embeddingVersion: string
  results: RetrievalResultItem[]
  citations: Citation[]
  permissions: RetrievalPermissionSummary
  tookMs: number
  searchedAt: string
}

export interface Citation {
  id: string
  tenantId?: string
  chunkId: string
  documentId: string
  sourceId: string
  collectionId: string
  sourceName: string
  documentTitle: string
  documentVersion: number
  chunkIndex: number
  snippet: string
  uri?: string
  freshness: CitationFreshness
  confidence: number
  embeddingModel?: string
  embeddingVersion?: string
  createdAt: string
}

export interface CitationFreshness {
  indexedAt?: string
  ageDays: number
  stale: boolean
  status: DocumentStatus
}

export interface CitationInput {
  chunk: Chunk
  document: KnowledgeDocument
  source: Source
  score: number
  principal?: KnowledgePrincipal
  tenantId?: string
}

export interface CitationVerification {
  valid: boolean
  reason?: string
  citation?: Citation
}

// ---------------------------------------------------------------------------
// Jobs and freshness
// ---------------------------------------------------------------------------

export type IndexJobKind = "ingestion" | "reindex" | "embedding" | "freshness" | "quality"
export type IndexJobStatus = "queued" | "running" | "completed" | "partial" | "failed"

export interface IndexJob {
  id: string
  tenantId?: string
  kind: IndexJobKind
  status: IndexJobStatus
  sourceId?: string
  collectionId?: string
  documentId?: string
  pipelineVersion: string
  documents: number
  chunks: number
  embedded: number
  indexed: number
  skipped: number
  failed: number
  orphaned: number
  errors: string[]
  metadata?: Record<string, unknown>
  startedAt: string
  completedAt?: string
  createdAt: string
  updatedAt: string
}

export interface ResyncResult {
  source: Source
  fetched: number
  created: number
  updated: number
  unchanged: number
  orphaned: KnowledgeDocument[]
  cursor: ConnectorCursor
}

export interface IngestionInput {
  sourceId: string
  tenantId?: string
  force?: boolean
  pipelineVersion?: string
  strategy?: ChunkStrategy
  actor?: KnowledgeActor
}

export interface IngestionResult {
  job: IndexJob
  source: Source
  resync: ResyncResult
  documents: number
  chunks: number
  embedded: number
  indexed: number
  skipped: number
  failed: number
  invalidated: number
  errors: string[]
}

export interface ReindexInput {
  sourceId?: string
  documentId?: string
  collectionId?: string
  tenantId?: string
  reason?: string
  actor?: KnowledgeActor
}

export interface ReindexResult {
  job: IndexJob
  targets: string[]
  invalidated: number
  reindexed: number
  embedded: number
  errors: string[]
}

export interface FreshnessSourceStatus {
  sourceId: string
  collectionId: string
  name: string
  lastSyncedAt?: string
  lagHours: number
  due: boolean
  staleDocuments: number
  command: string
}

export interface FreshnessReport {
  checkedAt: string
  ttlDays: number
  sources: FreshnessSourceStatus[]
  staleDocuments: number
  dueSources: number
  command: string
}

export interface DriftFinding {
  id: string
  tenantId?: string
  collectionId: string
  sourceId?: string
  embeddingModel: string
  kind: "stale-source" | "model-version" | "missing-embedding" | "orphaned-document"
  severity: "warning" | "critical"
  message: string
  remediation: string
  detectedAt: string
}

export interface DriftReport {
  checkedAt: string
  collectionId?: string
  embeddingModel: string
  findings: DriftFinding[]
  drifted: boolean
}

// ---------------------------------------------------------------------------
// Quality
// ---------------------------------------------------------------------------

export interface ReferenceQuestion {
  id: string
  question: string
  collectionId?: string
  tenantId?: string
  expectedDocumentIds?: string[]
  expectedChunkIds?: string[]
  topK?: number
  metadata?: Record<string, unknown>
}

export interface QualityInput {
  questions: ReferenceQuestion[]
  collectionId?: string
  tenantId?: string
  topK?: number
  threshold?: number
  principal?: KnowledgePrincipal
  actor?: KnowledgeActor
}

export interface QualityMeasurement {
  id: string
  tenantId?: string
  collectionId: string
  embeddingModel: string
  embeddingVersion: string
  period: {from: string; to: string}
  questions: number
  recall: number
  precision: number
  citationValidity: number
  drift: boolean
  threshold: number
  details: QualityQuestionResult[]
  measuredAt: string
}

export interface QualityQuestionResult {
  questionId: string
  recall: number
  precision: number
  citationValidity: number
  returned: number
  matched: number
}

// ---------------------------------------------------------------------------
// ACL, audit, health
// ---------------------------------------------------------------------------

export type AclMode = "source" | "collection" | "tenant" | "strict"

export interface AclEntry {
  id: string
  tenantId?: string
  sourceId?: string
  collectionId?: string
  scope: AclVisibility
  principalId?: string
  organizationId?: string
  allow: boolean
  createdAt: string
  updatedAt: string
}

export interface GrantAclInput {
  sourceId?: string
  collectionId?: string
  scope: AclVisibility
  principalId?: string
  organizationId?: string
  allow?: boolean
  tenantId?: string
  actor?: KnowledgeActor
}

export type KnowledgeAuditAction =
  | "source.connect"
  | "source.delete"
  | "source.resync"
  | "ingestion.start"
  | "ingestion.complete"
  | "ingestion.fail"
  | "retrieval.execute"
  | "retrieval.deny"
  | "retrieval.contradiction"
  | "citation.build"
  | "reindex.request"
  | "document.invalidate"
  | "freshness.sweep"
  | "quality.measure"
  | "acl.grant"

export interface KnowledgeAuditEntry {
  id: string
  action: KnowledgeAuditAction
  outcome: KnowledgeErrorOutcome
  resourceType: string
  resourceId: string
  tenantId?: string
  actorId?: string
  correlationId?: string
  context?: Record<string, unknown>
  occurredAt: string
}

export interface KnowledgeCheck {
  name: string
  status: "pass" | "warn" | "fail"
  message: string
  remediation?: string
}

export interface KnowledgeHealthReport {
  status: "healthy" | "degraded" | "unhealthy"
  mode: KnowledgeMode
  adapter: string
  embeddingProvider: string
  embeddingModel: string
  embeddingVersion: string
  vectorStore: string
  capabilities: CapabilityId[]
  contractVersion: string
  migrations: {applied: number; pending: string[]}
  counts: {
    sources: number
    collections: number
    documents: number
    chunks: number
    embeddings: number
    citations: number
    jobs: number
    acls: number
  }
  checks: KnowledgeCheck[]
}

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export type KnowledgeOrm = "prisma" | "drizzle" | "typeorm" | "kysely" | "sequelize" | "generic"
export type KnowledgeDialect = "postgres" | "mysql" | "sqlite"
export type VectorStoreProvider = "memory" | "pgvector" | "qdrant" | "weaviate" | "pinecone"
export type VectorMetric = "cosine" | "dot" | "euclidean"

export interface ConnectorsConfig {
  defaultKind: SourceKind
  allowedKinds: SourceKind[]
  maxDocumentBytes: number
  fetchTimeoutMs: number
}

export interface IngestionConfig {
  pipelineVersion: string
  normalizeWhitespace: boolean
  minDocumentLength: number
  failurePolicy: "abort" | "continue"
  batchSize: number
}

export interface ChunkingConfig {
  strategy: ChunkStrategy
  chunkSize: number
  overlap: number
  maxChunkSize: number
  preserveHeadings: boolean
}

export interface EmbeddingsConfig {
  provider: "deterministic" | "custom"
  model: string
  version: string
  dimensions: number
  batchSize: number
}

export interface VectorStoresConfig {
  provider: VectorStoreProvider
  collection: string
  metric: VectorMetric
}

export interface RetrievalConfig {
  topK: number
  maxTopK: number
  threshold: number
  strategy: RetrievalStrategy
  rerank: boolean
  lexicalWeight: number
  vectorWeight: number
  fallback: RetrievalFallback
}

export interface CitationsConfig {
  requireAccessibleSource: boolean
  minConfidence: number
  maxSnippetLength: number
}

export interface PermissionsConfig {
  aclMode: AclMode
  enforce: boolean
  auditContradictions: boolean
  allowClientFilters: boolean
}

export interface FreshnessConfig {
  ttlDays: number
  reindexGraceHours: number
  driftThresholdDays: number
  maxStalenessDays: number
}

export interface QualityConfig {
  recallThreshold: number
  precisionThreshold: number
  citationValidityThreshold: number
  driftDropThreshold: number
}

export interface PersistenceConfig {
  orm: string | null
  dialect: KnowledgeDialect
  directory: string
}

export interface KnowledgeConfig {
  mode: KnowledgeMode
  capabilities: CapabilityId[]
  connectors: ConnectorsConfig
  ingestion: IngestionConfig
  chunking: ChunkingConfig
  embeddings: EmbeddingsConfig
  vectorStores: VectorStoresConfig
  retrieval: RetrievalConfig
  citations: CitationsConfig
  permissions: PermissionsConfig
  freshness: FreshnessConfig
  quality: QualityConfig
  persistence: PersistenceConfig
}

export interface KnowledgeConfigInput {
  mode?: KnowledgeMode
  capabilities?: CapabilityInput[]
  connectors?: Partial<ConnectorsConfig>
  ingestion?: Partial<IngestionConfig>
  chunking?: Partial<ChunkingConfig>
  embeddings?: Partial<EmbeddingsConfig>
  vectorStores?: Partial<VectorStoresConfig>
  retrieval?: Partial<RetrievalConfig>
  citations?: Partial<CitationsConfig>
  permissions?: Partial<PermissionsConfig>
  freshness?: Partial<FreshnessConfig>
  quality?: Partial<QualityConfig>
  persistence?: Partial<PersistenceConfig>
}

// ---------------------------------------------------------------------------
// Adapter filters
// ---------------------------------------------------------------------------

export interface SourceFilter {
  tenantId?: string
  collectionId?: string
  kind?: SourceKind
  status?: SourceStatus
  name?: string
}

export interface CollectionFilter {
  tenantId?: string
  name?: string
  vectorStore?: string
}

export interface DocumentFilter {
  tenantId?: string
  sourceId?: string
  collectionId?: string
  status?: DocumentStatus
  externalId?: string
  contentHash?: string
  language?: string
  classification?: ClassificationLevel
}

export interface ChunkFilter {
  tenantId?: string
  documentId?: string
  sourceId?: string
  collectionId?: string
  status?: ChunkStatus
  strategy?: ChunkStrategy
}

export interface EmbeddingFilter {
  tenantId?: string
  chunkId?: string
  documentId?: string
  sourceId?: string
  collectionId?: string
  model?: string
  version?: string
}

export interface CitationFilter {
  tenantId?: string
  documentId?: string
  sourceId?: string
  collectionId?: string
}

export interface IndexJobFilter {
  tenantId?: string
  sourceId?: string
  collectionId?: string
  status?: IndexJobStatus
  kind?: IndexJobKind
}

export interface CursorFilter {
  tenantId?: string
  sourceId?: string
}

export interface AclFilter {
  tenantId?: string
  sourceId?: string
  collectionId?: string
  principalId?: string
  organizationId?: string
}

export interface AuditFilter {
  tenantId?: string
  action?: KnowledgeAuditAction
  actorId?: string
  resourceId?: string
  since?: string
  limit?: number
}

export interface QualityFilter {
  tenantId?: string
  collectionId?: string
  since?: string
  limit?: number
}

// ---------------------------------------------------------------------------
// Adapters
// ---------------------------------------------------------------------------

/**
 * ORM-agnostic persistence contract. The core never imports an ORM.
 * Implementations must be tenant-aware and fail closed on unknown tenants.
 */
export interface KnowledgeAdapter {
  readonly name: string
  readonly capabilities: readonly string[]

  createSource(source: Source): Promise<void>
  updateSource(source: Source): Promise<void>
  getSource(id: string): Promise<Source | null>
  listSources(filter?: SourceFilter): Promise<Source[]>
  deleteSource(id: string): Promise<void>

  createCollection(collection: Collection): Promise<void>
  updateCollection(collection: Collection): Promise<void>
  getCollection(id: string): Promise<Collection | null>
  listCollections(filter?: CollectionFilter): Promise<Collection[]>
  deleteCollection(id: string): Promise<void>

  createDocument(document: KnowledgeDocument): Promise<void>
  updateDocument(document: KnowledgeDocument): Promise<void>
  getDocument(id: string): Promise<KnowledgeDocument | null>
  listDocuments(filter?: DocumentFilter): Promise<KnowledgeDocument[]>
  deleteDocument(id: string): Promise<void>

  createChunks(chunks: Chunk[]): Promise<void>
  updateChunk(chunk: Chunk): Promise<void>
  getChunk(id: string): Promise<Chunk | null>
  listChunks(filter?: ChunkFilter): Promise<Chunk[]>
  deleteChunk(id: string): Promise<void>
  deleteChunksByDocument(documentId: string): Promise<void>
  deleteChunksBySource(sourceId: string): Promise<void>

  upsertEmbedding(record: EmbeddingRecord): Promise<void>
  getEmbedding(chunkId: string, model?: string, version?: string): Promise<EmbeddingRecord | null>
  listEmbeddings(filter?: EmbeddingFilter): Promise<EmbeddingRecord[]>
  deleteEmbeddingsByChunk(chunkId: string): Promise<void>
  deleteEmbeddingsByDocument(documentId: string): Promise<void>
  deleteEmbeddingsByCollection(collectionId: string): Promise<void>

  appendCitation(citation: Citation): Promise<void>
  getCitation(id: string): Promise<Citation | null>
  listCitations(filter?: CitationFilter): Promise<Citation[]>

  createIndexJob(job: IndexJob): Promise<void>
  updateIndexJob(job: IndexJob): Promise<void>
  getIndexJob(id: string): Promise<IndexJob | null>
  listIndexJobs(filter?: IndexJobFilter): Promise<IndexJob[]>

  upsertCursor(cursor: ConnectorCursor): Promise<void>
  getCursor(sourceId: string): Promise<ConnectorCursor | null>
  listCursors(filter?: CursorFilter): Promise<ConnectorCursor[]>

  createAcl(entry: AclEntry): Promise<void>
  updateAcl(entry: AclEntry): Promise<void>
  getAcl(id: string): Promise<AclEntry | null>
  listAcls(filter?: AclFilter): Promise<AclEntry[]>
  deleteAcl(id: string): Promise<void>

  appendAudit(entry: KnowledgeAuditEntry): Promise<void>
  listAudit(filter?: AuditFilter): Promise<KnowledgeAuditEntry[]>

  appendQuality(measurement: QualityMeasurement): Promise<void>
  listQuality(filter?: QualityFilter): Promise<QualityMeasurement[]>
}

// ---------------------------------------------------------------------------
// Embeddings and vector stores
// ---------------------------------------------------------------------------

export interface EmbeddingProvider {
  readonly name: string
  readonly model: string
  readonly version: string
  readonly dimensions: number
  embed(texts: string[], options?: {tenantId?: string}): Promise<number[][]>
}

export interface VectorRecord {
  id: string
  tenantId?: string
  collectionId: string
  chunkId: string
  documentId: string
  sourceId: string
  vector: number[]
  metadata?: Record<string, unknown>
}

export interface VectorQuery {
  vector: number[]
  tenantId?: string
  collectionId?: string
  chunkIds?: string[]
  limit?: number
  metric?: VectorMetric
  metadata?: Record<string, unknown>
}

export interface VectorMatch {
  chunkId: string
  documentId: string
  sourceId: string
  collectionId: string
  score: number
  metadata?: Record<string, unknown>
}

export interface VectorStore {
  readonly name: string
  readonly metric: VectorMetric
  upsert(records: VectorRecord[]): Promise<void>
  deleteByChunk(chunkIds: string[]): Promise<void>
  deleteByDocument(documentId: string): Promise<void>
  deleteByCollection(collectionId: string): Promise<void>
  query(query: VectorQuery): Promise<VectorMatch[]>
  count(filter?: {tenantId?: string; collectionId?: string}): Promise<number>
  clear?(): void
}

export interface VectorStoreDescriptor {
  provider: VectorStoreProvider
  name: string
  embedded: boolean
  requires: string[]
  note: string
}

// ---------------------------------------------------------------------------
// Module hooks (ecosystem integration)
// ---------------------------------------------------------------------------

export interface IngestionHookInput {
  source: Source
  document: KnowledgeDocument
  tenantId?: string
  actorId?: string
  correlationId?: string
}

export interface EmbeddingHookInput {
  texts: string[]
  model: string
  version: string
  dimensions: number
  tenantId?: string
}

export interface EmbeddingHookResult {
  vectors: number[][]
  model: string
  version: string
  dimensions: number
}

export interface CitationHookInput {
  citation: Citation
  tenantId?: string
  actorId?: string
}

export interface InvalidationHookInput {
  documentId: string
  sourceId: string
  reason: string
  tenantId?: string
  actorId?: string
}

export interface KnowledgeModuleHooks {
  module: string
  ingest?(input: IngestionHookInput): void | Promise<void>
  embed?(input: EmbeddingHookInput): EmbeddingHookResult | Promise<EmbeddingHookResult>
  cite?(input: CitationHookInput): void | Promise<void>
  invalidate?(input: InvalidationHookInput): void | Promise<void>
  quality?(measurement: QualityMeasurement): void | Promise<void>
}
