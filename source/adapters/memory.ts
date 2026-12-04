import type {
  AclEntry,
  AclFilter,
  AuditFilter,
  Chunk,
  ChunkFilter,
  Citation,
  CitationFilter,
  Collection,
  CollectionFilter,
  ConnectorCursor,
  CursorFilter,
  DocumentFilter,
  EmbeddingFilter,
  EmbeddingRecord,
  IndexJob,
  IndexJobFilter,
  KnowledgeAdapter,
  KnowledgeAuditEntry,
  KnowledgeDocument,
  QualityFilter,
  QualityMeasurement,
  Source,
  SourceFilter,
} from "../types.ts"

function clone<T>(value: T): T {
  return structuredClone(value)
}

function exactTenant(recordTenant: string | undefined, filterTenant: string | undefined): boolean {
  if (filterTenant === undefined) return true
  return recordTenant === filterTenant
}

/** In-memory, tenant-aware adapter for tests, demos and agent evaluations. */
export class MemoryKnowledgeAdapter implements KnowledgeAdapter {
  readonly name = "memory"
  readonly capabilities: readonly string[] = [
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
  ]

  private readonly sources = new Map<string, Source>()
  private readonly collections = new Map<string, Collection>()
  private readonly documents = new Map<string, KnowledgeDocument>()
  private readonly chunks = new Map<string, Chunk>()
  private readonly embeddings = new Map<string, EmbeddingRecord>()
  private readonly citations = new Map<string, Citation>()
  private readonly jobs = new Map<string, IndexJob>()
  private readonly cursors = new Map<string, ConnectorCursor>()
  private readonly acls = new Map<string, AclEntry>()
  private readonly audit: KnowledgeAuditEntry[] = []
  private readonly quality: QualityMeasurement[] = []

  // Sources -----------------------------------------------------------------

  async createSource(source: Source): Promise<void> {
    this.sources.set(source.id, clone(source))
  }

  async updateSource(source: Source): Promise<void> {
    this.sources.set(source.id, clone(source))
  }

  async getSource(id: string): Promise<Source | null> {
    const source = this.sources.get(id)
    return source ? clone(source) : null
  }

  async listSources(filter: SourceFilter = {}): Promise<Source[]> {
    return [...this.sources.values()]
      .filter(source => {
        if (!exactTenant(source.tenantId, filter.tenantId)) return false
        if (filter.collectionId && source.collectionId !== filter.collectionId) return false
        if (filter.kind && source.kind !== filter.kind) return false
        if (filter.status && source.status !== filter.status) return false
        if (filter.name && source.name !== filter.name) return false
        return true
      })
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
      .map(clone)
  }

  async deleteSource(id: string): Promise<void> {
    this.sources.delete(id)
  }

  // Collections -------------------------------------------------------------

  async createCollection(collection: Collection): Promise<void> {
    this.collections.set(collection.id, clone(collection))
  }

  async updateCollection(collection: Collection): Promise<void> {
    this.collections.set(collection.id, clone(collection))
  }

  async getCollection(id: string): Promise<Collection | null> {
    const collection = this.collections.get(id)
    return collection ? clone(collection) : null
  }

  async listCollections(filter: CollectionFilter = {}): Promise<Collection[]> {
    return [...this.collections.values()]
      .filter(collection => {
        if (!exactTenant(collection.tenantId, filter.tenantId)) return false
        if (filter.name && collection.name !== filter.name) return false
        if (filter.vectorStore && collection.vectorStore !== filter.vectorStore) return false
        return true
      })
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
      .map(clone)
  }

  async deleteCollection(id: string): Promise<void> {
    this.collections.delete(id)
  }

  // Documents ---------------------------------------------------------------

  async createDocument(document: KnowledgeDocument): Promise<void> {
    this.documents.set(document.id, clone(document))
  }

  async updateDocument(document: KnowledgeDocument): Promise<void> {
    this.documents.set(document.id, clone(document))
  }

  async getDocument(id: string): Promise<KnowledgeDocument | null> {
    const document = this.documents.get(id)
    return document ? clone(document) : null
  }

  async listDocuments(filter: DocumentFilter = {}): Promise<KnowledgeDocument[]> {
    return [...this.documents.values()]
      .filter(document => {
        if (!exactTenant(document.tenantId, filter.tenantId)) return false
        if (filter.sourceId && document.sourceId !== filter.sourceId) return false
        if (filter.collectionId && document.collectionId !== filter.collectionId) return false
        if (filter.status && document.status !== filter.status) return false
        if (filter.externalId && document.externalId !== filter.externalId) return false
        if (filter.contentHash && document.contentHash !== filter.contentHash) return false
        if (filter.language && document.language !== filter.language) return false
        if (filter.classification && document.classification !== filter.classification) return false
        return true
      })
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
      .map(clone)
  }

  async deleteDocument(id: string): Promise<void> {
    this.documents.delete(id)
  }

  // Chunks ------------------------------------------------------------------

  async createChunks(chunks: Chunk[]): Promise<void> {
    for (const chunk of chunks) this.chunks.set(chunk.id, clone(chunk))
  }

  async updateChunk(chunk: Chunk): Promise<void> {
    this.chunks.set(chunk.id, clone(chunk))
  }

  async getChunk(id: string): Promise<Chunk | null> {
    const chunk = this.chunks.get(id)
    return chunk ? clone(chunk) : null
  }

  async listChunks(filter: ChunkFilter = {}): Promise<Chunk[]> {
    return [...this.chunks.values()]
      .filter(chunk => {
        if (!exactTenant(chunk.tenantId, filter.tenantId)) return false
        if (filter.documentId && chunk.documentId !== filter.documentId) return false
        if (filter.sourceId && chunk.sourceId !== filter.sourceId) return false
        if (filter.collectionId && chunk.collectionId !== filter.collectionId) return false
        if (filter.status && chunk.status !== filter.status) return false
        if (filter.strategy && chunk.strategy !== filter.strategy) return false
        return true
      })
      .sort((left, right) => left.documentId.localeCompare(right.documentId) || left.index - right.index || left.id.localeCompare(right.id))
      .map(clone)
  }

  async deleteChunk(id: string): Promise<void> {
    this.chunks.delete(id)
  }

  async deleteChunksByDocument(documentId: string): Promise<void> {
    for (const [id, chunk] of this.chunks) {
      if (chunk.documentId === documentId) this.chunks.delete(id)
    }
  }

  async deleteChunksBySource(sourceId: string): Promise<void> {
    for (const [id, chunk] of this.chunks) {
      if (chunk.sourceId === sourceId) this.chunks.delete(id)
    }
  }

  // Embeddings --------------------------------------------------------------

  async upsertEmbedding(record: EmbeddingRecord): Promise<void> {
    const key = `${record.chunkId}:${record.model}:${record.version}`
    this.embeddings.set(key, clone(record))
  }

  async getEmbedding(chunkId: string, model?: string, version?: string): Promise<EmbeddingRecord | null> {
    const matches = [...this.embeddings.values()].filter(record => {
      if (record.chunkId !== chunkId) return false
      if (model && record.model !== model) return false
      if (version && record.version !== version) return false
      return true
    })
    return matches[0] ? clone(matches[0]) : null
  }

  async listEmbeddings(filter: EmbeddingFilter = {}): Promise<EmbeddingRecord[]> {
    return [...this.embeddings.values()]
      .filter(record => {
        if (!exactTenant(record.tenantId, filter.tenantId)) return false
        if (filter.chunkId && record.chunkId !== filter.chunkId) return false
        if (filter.documentId && record.documentId !== filter.documentId) return false
        if (filter.sourceId && record.sourceId !== filter.sourceId) return false
        if (filter.collectionId && record.collectionId !== filter.collectionId) return false
        if (filter.model && record.model !== filter.model) return false
        if (filter.version && record.version !== filter.version) return false
        return true
      })
      .sort((left, right) => left.chunkId.localeCompare(right.chunkId) || left.model.localeCompare(right.model))
      .map(clone)
  }

  async deleteEmbeddingsByChunk(chunkId: string): Promise<void> {
    for (const [key, record] of this.embeddings) {
      if (record.chunkId === chunkId) this.embeddings.delete(key)
    }
  }

  async deleteEmbeddingsByDocument(documentId: string): Promise<void> {
    for (const [key, record] of this.embeddings) {
      if (record.documentId === documentId) this.embeddings.delete(key)
    }
  }

  async deleteEmbeddingsByCollection(collectionId: string): Promise<void> {
    for (const [key, record] of this.embeddings) {
      if (record.collectionId === collectionId) this.embeddings.delete(key)
    }
  }

  // Citations ---------------------------------------------------------------

  async appendCitation(citation: Citation): Promise<void> {
    this.citations.set(citation.id, clone(citation))
  }

  async getCitation(id: string): Promise<Citation | null> {
    const citation = this.citations.get(id)
    return citation ? clone(citation) : null
  }

  async listCitations(filter: CitationFilter = {}): Promise<Citation[]> {
    return [...this.citations.values()]
      .filter(citation => {
        if (!exactTenant(citation.tenantId, filter.tenantId)) return false
        if (filter.documentId && citation.documentId !== filter.documentId) return false
        if (filter.sourceId && citation.sourceId !== filter.sourceId) return false
        if (filter.collectionId && citation.collectionId !== filter.collectionId) return false
        return true
      })
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
      .map(clone)
  }

  // Jobs --------------------------------------------------------------------

  async createIndexJob(job: IndexJob): Promise<void> {
    this.jobs.set(job.id, clone(job))
  }

  async updateIndexJob(job: IndexJob): Promise<void> {
    this.jobs.set(job.id, clone(job))
  }

  async getIndexJob(id: string): Promise<IndexJob | null> {
    const job = this.jobs.get(id)
    return job ? clone(job) : null
  }

  async listIndexJobs(filter: IndexJobFilter = {}): Promise<IndexJob[]> {
    return [...this.jobs.values()]
      .filter(job => {
        if (!exactTenant(job.tenantId, filter.tenantId)) return false
        if (filter.sourceId && job.sourceId !== filter.sourceId) return false
        if (filter.collectionId && job.collectionId !== filter.collectionId) return false
        if (filter.status && job.status !== filter.status) return false
        if (filter.kind && job.kind !== filter.kind) return false
        return true
      })
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
      .map(clone)
  }

  // Cursors -----------------------------------------------------------------

  async upsertCursor(cursor: ConnectorCursor): Promise<void> {
    const key = `${cursor.tenantId ?? ""}:${cursor.sourceId}`
    this.cursors.set(key, clone(cursor))
  }

  async getCursor(sourceId: string): Promise<ConnectorCursor | null> {
    const matches = [...this.cursors.values()]
      .filter(cursor => cursor.sourceId === sourceId)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    return matches[0] ? clone(matches[0]) : null
  }

  async listCursors(filter: CursorFilter = {}): Promise<ConnectorCursor[]> {
    return [...this.cursors.values()]
      .filter(cursor => {
        if (!exactTenant(cursor.tenantId, filter.tenantId)) return false
        if (filter.sourceId && cursor.sourceId !== filter.sourceId) return false
        return true
      })
      .sort((left, right) => left.updatedAt.localeCompare(right.updatedAt) || left.sourceId.localeCompare(right.sourceId))
      .map(clone)
  }

  // ACL ---------------------------------------------------------------------

  async createAcl(entry: AclEntry): Promise<void> {
    this.acls.set(entry.id, clone(entry))
  }

  async updateAcl(entry: AclEntry): Promise<void> {
    this.acls.set(entry.id, clone(entry))
  }

  async getAcl(id: string): Promise<AclEntry | null> {
    const entry = this.acls.get(id)
    return entry ? clone(entry) : null
  }

  async listAcls(filter: AclFilter = {}): Promise<AclEntry[]> {
    return [...this.acls.values()]
      .filter(entry => {
        if (!exactTenant(entry.tenantId, filter.tenantId)) return false
        if (filter.sourceId && entry.sourceId !== filter.sourceId) return false
        if (filter.collectionId && entry.collectionId !== filter.collectionId) return false
        if (filter.principalId && entry.principalId !== filter.principalId) return false
        if (filter.organizationId && entry.organizationId !== filter.organizationId) return false
        return true
      })
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
      .map(clone)
  }

  async deleteAcl(id: string): Promise<void> {
    this.acls.delete(id)
  }

  // Audit and quality -------------------------------------------------------

  async appendAudit(entry: KnowledgeAuditEntry): Promise<void> {
    this.audit.push(clone(entry))
  }

  async listAudit(filter: AuditFilter = {}): Promise<KnowledgeAuditEntry[]> {
    const entries = this.audit
      .filter(entry => {
        if (!exactTenant(entry.tenantId, filter.tenantId)) return false
        if (filter.action && entry.action !== filter.action) return false
        if (filter.actorId && entry.actorId !== filter.actorId) return false
        if (filter.resourceId && entry.resourceId !== filter.resourceId) return false
        if (filter.since && entry.occurredAt < filter.since) return false
        return true
      })
      .sort((left, right) => left.occurredAt.localeCompare(right.occurredAt) || left.id.localeCompare(right.id))
      .map(clone)
    return filter.limit && filter.limit > 0 ? entries.slice(-filter.limit) : entries
  }

  async appendQuality(measurement: QualityMeasurement): Promise<void> {
    this.quality.push(clone(measurement))
  }

  async listQuality(filter: QualityFilter = {}): Promise<QualityMeasurement[]> {
    const items = this.quality
      .filter(measurement => {
        if (!exactTenant(measurement.tenantId, filter.tenantId)) return false
        if (filter.collectionId && measurement.collectionId !== filter.collectionId) return false
        if (filter.since && measurement.measuredAt < filter.since) return false
        return true
      })
      .sort((left, right) => left.measuredAt.localeCompare(right.measuredAt) || left.id.localeCompare(right.id))
      .map(clone)
    return filter.limit && filter.limit > 0 ? items.slice(-filter.limit) : items
  }

  /** Remove every record. Intended for test isolation. */
  clear(): void {
    this.sources.clear()
    this.collections.clear()
    this.documents.clear()
    this.chunks.clear()
    this.embeddings.clear()
    this.citations.clear()
    this.jobs.clear()
    this.cursors.clear()
    this.acls.clear()
    this.audit.length = 0
    this.quality.length = 0
  }
}
