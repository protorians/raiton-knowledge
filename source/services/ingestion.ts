import {randomUUID} from "node:crypto"
import type {
  ChunkStrategy,
  Collection,
  IndexJob,
  IngestionInput,
  IngestionResult,
  KnowledgeAdapter,
  KnowledgeActor,
  KnowledgeConfig,
  KnowledgeDocument,
  KnowledgeEventContext,
  ReindexInput,
  ReindexResult,
  Source,
} from "../types.ts"
import {KNOWLEDGE_ERRORS, KnowledgeError} from "../errors.ts"
import {KnowledgeAuditService} from "./audit.ts"
import {ChunkingService} from "./chunking.ts"
import {ConnectorService} from "./connectors.ts"
import {EmbeddingService} from "./embeddings.ts"
import {FreshnessService} from "./freshness.ts"
import {KnowledgeHookRegistry} from "./hooks.ts"

export interface IngestionServiceOptions {
  connectors: ConnectorService
  chunking: ChunkingService
  embeddings: EmbeddingService
  freshness: FreshnessService
  audit?: KnowledgeAuditService
  hooks?: KnowledgeHookRegistry
  now?: () => number
  emit?: (name: string, payload: Record<string, unknown>, context?: KnowledgeEventContext) => Promise<void>
}

interface DocumentIndexOutcome {
  chunks: number
  embedded: number
  invalidated: number
  indexed: boolean
  skipped: boolean
}

export class IngestionService {
  private readonly now: () => number
  private readonly emit: NonNullable<IngestionServiceOptions["emit"]>

  constructor(
    private readonly adapter: KnowledgeAdapter,
    private readonly config: KnowledgeConfig,
    private readonly options: IngestionServiceOptions,
  ) {
    this.now = options.now ?? (() => Date.now())
    this.emit = options.emit ?? (async () => {})
  }

  /**
   * Versioned pipeline: resync -> normalize/validate -> dedupe -> chunk ->
   * embed -> index. A document is only marked indexed after its vectors are
   * persisted, so a failed batch is never presented as complete.
   */
  async ingest(input: IngestionInput): Promise<IngestionResult> {
    this.assertCapability("ingestion")
    let source = await this.options.connectors.getSource(input.sourceId, input.tenantId)
    this.assertTenant(source.tenantId, input.tenantId ?? input.actor?.tenantId)
    const tenantId = source.tenantId ?? input.tenantId ?? input.actor?.tenantId
    const pipelineVersion = input.pipelineVersion ?? this.config.ingestion.pipelineVersion
    const timestamp = new Date(this.now()).toISOString()
    const job: IndexJob = {
      id: `job_${randomUUID()}`,
      tenantId,
      kind: "ingestion",
      status: "running",
      sourceId: source.id,
      collectionId: source.collectionId,
      pipelineVersion,
      documents: 0,
      chunks: 0,
      embedded: 0,
      indexed: 0,
      skipped: 0,
      failed: 0,
      orphaned: 0,
      errors: [],
      startedAt: timestamp,
      createdAt: timestamp,
      updatedAt: timestamp,
    }
    await this.adapter.createIndexJob(job)
    const context: KnowledgeEventContext = {
      tenantId,
      actorId: input.actor?.actorId,
      correlationId: input.actor?.correlationId,
    }
    await this.options.audit?.record({
      action: "ingestion.start",
      outcome: "success",
      resourceType: "index-job",
      resourceId: job.id,
      actor: context,
      context: {sourceId: source.id, pipelineVersion},
    })
    await this.emit("KnowledgeIngestionStarted", {
      jobId: job.id,
      sourceId: source.id,
      collectionId: source.collectionId,
      pipelineVersion,
    }, context)

    let resync
    try {
      resync = await this.options.connectors.resync(source.id, {tenantId, actor: input.actor})
    } catch (error) {
      await this.failJob(job, error instanceof Error ? error.message : String(error), context)
      throw error instanceof KnowledgeError
        ? error
        : new KnowledgeError(KNOWLEDGE_ERRORS.CONNECTOR_FAILED, {sourceId: source.id})
    }
    job.orphaned = resync.orphaned.length
    source = (await this.adapter.getSource(source.id)) ?? source

    const collection = await this.adapter.getCollection(source.collectionId)
    if (!collection) {
      const error = new KnowledgeError(KNOWLEDGE_ERRORS.COLLECTION_NOT_FOUND, {collectionId: source.collectionId})
      await this.failJob(job, error.message, context)
      throw error
    }
    await this.syncCollectionModel(collection)

    const documents = (await this.adapter.listDocuments({sourceId: source.id, tenantId}))
      .filter(document => document.status !== "orphaned")
    job.documents = documents.length
    let invalidated = 0
    const errors: string[] = []

    for (const document of documents) {
      if (input.force !== true) {
        const skip = await this.canSkip(document, collection, pipelineVersion)
        if (skip) {
          job.skipped += 1
          continue
        }
      }
      try {
        const outcome = await this.indexDocument(document, collection, pipelineVersion, input.strategy, context)
        invalidated += outcome.invalidated
        job.chunks += outcome.chunks
        job.embedded += outcome.embedded
        if (outcome.skipped) job.skipped += 1
        else if (outcome.indexed) job.indexed += 1
      } catch (error) {
        const message = error instanceof KnowledgeError
          ? `${error.code}: ${error.message}`
          : error instanceof Error ? error.message : String(error)
        errors.push(`${document.externalId}: ${message}`)
        job.failed += 1
        await this.markFailed(document, message, context)
        if (this.config.ingestion.failurePolicy === "abort") break
      }
    }

    source.documentCount = (await this.adapter.listDocuments({sourceId: source.id, tenantId}))
      .filter(document => document.status !== "orphaned").length
    source.updatedAt = new Date(this.now()).toISOString()
    await this.adapter.updateSource(source)

    job.status = job.failed === 0 ? "completed" : (job.indexed > 0 ? "partial" : "failed")
    job.errors = errors
    job.completedAt = new Date(this.now()).toISOString()
    job.updatedAt = job.completedAt
    await this.adapter.updateIndexJob(job)
    await this.options.audit?.record({
      action: job.status === "completed" ? "ingestion.complete" : "ingestion.fail",
      outcome: job.status === "completed" ? "success" : "failure",
      resourceType: "index-job",
      resourceId: job.id,
      actor: context,
      context: {
        sourceId: source.id,
        documents: job.documents,
        chunks: job.chunks,
        embedded: job.embedded,
        indexed: job.indexed,
        skipped: job.skipped,
        failed: job.failed,
        orphaned: job.orphaned,
      },
    })
    if (job.failed > 0) {
      await this.emit("KnowledgeIngestionFailed", {
        jobId: job.id,
        sourceId: source.id,
        failed: job.failed,
        errors,
      }, context)
    }
    await this.emit("KnowledgeIngestionCompleted", {
      jobId: job.id,
      sourceId: source.id,
      documents: job.documents,
      chunks: job.chunks,
      embedded: job.embedded,
      indexed: job.indexed,
      skipped: job.skipped,
    }, context)

    return {
      job,
      source,
      resync,
      documents: job.documents,
      chunks: job.chunks,
      embedded: job.embedded,
      indexed: job.indexed,
      skipped: job.skipped,
      failed: job.failed,
      invalidated,
      errors,
    }
  }

  /** Explicit reindex of a document, collection, source or every due source. */
  async reindex(input: ReindexInput): Promise<ReindexResult> {
    this.assertCapability("freshness")
    const targets: string[] = []
    const sourceIds = new Set<string>()
    let invalidated = 0

    if (!input.documentId && !input.collectionId && !input.sourceId) {
      const due = await this.options.freshness.reindexDue(input.tenantId)
      for (const sourceId of due.sourceIds) sourceIds.add(sourceId)
      targets.push(...due.sourceIds)
      for (const documentId of due.documentIds) {
        const document = await this.adapter.getDocument(documentId)
        if (!document) continue
        if (await this.safeInvalidate(document, input, "reindex-due")) invalidated += 1
        sourceIds.add(document.sourceId)
      }
    }
    if (input.documentId) {
      const document = await this.adapter.getDocument(input.documentId)
      if (!document) throw new KnowledgeError(KNOWLEDGE_ERRORS.DOCUMENT_NOT_FOUND, {documentId: input.documentId})
      this.assertTenant(document.tenantId, input.tenantId)
      if (await this.safeInvalidate(document, input, "reindex-document")) invalidated += 1
      sourceIds.add(document.sourceId)
      targets.push(document.id)
    }
    if (input.collectionId) {
      const collection = await this.adapter.getCollection(input.collectionId)
      if (!collection) throw new KnowledgeError(KNOWLEDGE_ERRORS.COLLECTION_NOT_FOUND, {collectionId: input.collectionId})
      this.assertTenant(collection.tenantId, input.tenantId)
      const documents = await this.adapter.listDocuments({collectionId: collection.id, tenantId: collection.tenantId})
      for (const document of documents) {
        if (await this.safeInvalidate(document, input, "reindex-collection")) invalidated += 1
        sourceIds.add(document.sourceId)
      }
      targets.push(collection.id)
    }
    if (input.sourceId) {
      const source = await this.options.connectors.getSource(input.sourceId, input.tenantId)
      invalidated += await this.options.freshness.invalidateSource(source.id, {
        reason: input.reason ?? "reindex-source",
        tenantId: source.tenantId,
        actor: input.actor,
      })
      sourceIds.add(source.id)
      targets.push(source.id)
    }

    const timestamp = new Date(this.now()).toISOString()
    const job: IndexJob = {
      id: `job_${randomUUID()}`,
      tenantId: input.tenantId,
      kind: "reindex",
      status: "running",
      sourceId: input.sourceId,
      collectionId: input.collectionId,
      documentId: input.documentId,
      pipelineVersion: this.config.ingestion.pipelineVersion,
      documents: 0,
      chunks: 0,
      embedded: 0,
      indexed: 0,
      skipped: 0,
      failed: 0,
      orphaned: 0,
      errors: [],
      startedAt: timestamp,
      createdAt: timestamp,
      updatedAt: timestamp,
    }
    await this.adapter.createIndexJob(job)
    const context: KnowledgeEventContext = {
      tenantId: input.tenantId,
      actorId: input.actor?.actorId,
      correlationId: input.actor?.correlationId,
    }
    await this.options.audit?.record({
      action: "reindex.request",
      outcome: "success",
      resourceType: "index-job",
      resourceId: job.id,
      actor: context,
      context: {targets, reason: input.reason ?? "manual"},
    })
    await this.emit("KnowledgeReindexRequested", {
      scope: input.documentId ? "document" : input.collectionId ? "collection" : input.sourceId ? "source" : "due",
      targets,
      reason: input.reason ?? "manual",
    }, context)

    let reindexed = 0
    let embedded = 0
    for (const sourceId of sourceIds) {
      try {
        const result = await this.ingest({
          sourceId,
          tenantId: input.tenantId,
          force: true,
          actor: input.actor,
        })
        job.documents += result.documents
        job.chunks += result.chunks
        job.embedded += result.embedded
        job.indexed += result.indexed
        job.skipped += result.skipped
        job.failed += result.failed
        job.orphaned += result.job.orphaned
        job.errors.push(...result.errors)
        reindexed += result.indexed
        embedded += result.embedded
      } catch (error) {
        const message = error instanceof KnowledgeError ? error.message : error instanceof Error ? error.message : String(error)
        job.errors.push(`${sourceId}: ${message}`)
        job.failed += 1
      }
    }
    job.status = job.failed === 0 ? "completed" : (job.indexed > 0 ? "partial" : "failed")
    job.completedAt = new Date(this.now()).toISOString()
    job.updatedAt = job.completedAt
    await this.adapter.updateIndexJob(job)
    return {job, targets, invalidated, reindexed, embedded, errors: job.errors}
  }

  private async canSkip(document: KnowledgeDocument, collection: Collection, pipelineVersion: string): Promise<boolean> {
    if (document.status !== "indexed") return false
    if (document.pipelineVersion !== pipelineVersion) return false
    if (collection.embeddingModel !== this.config.embeddings.model) return false
    if (collection.embeddingVersion !== this.config.embeddings.version) return false
    if (collection.embeddingDimensions !== this.config.embeddings.dimensions) return false
    const chunks = await this.adapter.listChunks({documentId: document.id, status: "active"})
    if (chunks.length === 0 || chunks.length !== document.chunkCount) return false
    for (const chunk of chunks) {
      if (!this.options.embeddings.isCurrent(chunk)) return false
      const embedding = await this.adapter.getEmbedding(
        chunk.id,
        this.config.embeddings.model,
        this.config.embeddings.version,
      )
      if (!embedding || embedding.contentHash !== chunk.contentHash) return false
    }
    return true
  }

  private async indexDocument(
    document: KnowledgeDocument,
    collection: Collection,
    pipelineVersion: string,
    strategy: ChunkStrategy | undefined,
    context: KnowledgeEventContext,
  ): Promise<DocumentIndexOutcome> {
    const byteLength = Buffer.byteLength(document.content, "utf-8")
    if (document.content.trim().length < this.config.ingestion.minDocumentLength) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.DOCUMENT_INVALID, {
        documentId: document.id,
        field: "content",
        min: this.config.ingestion.minDocumentLength,
      })
    }
    if (byteLength > this.config.connectors.maxDocumentBytes) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.DOCUMENT_INVALID, {
        documentId: document.id,
        field: "content",
        bytes: byteLength,
        max: this.config.connectors.maxDocumentBytes,
      })
    }

    const previous = await this.adapter.listChunks({documentId: document.id, status: "active"})
    const previousIds = previous.map(chunk => chunk.id)
    await this.options.embeddings.deleteChunkEmbeddings(previousIds, context)
    const timestamp = new Date(this.now()).toISOString()
    for (const chunk of previous) {
      chunk.status = "invalidated"
      chunk.updatedAt = timestamp
      await this.adapter.updateChunk(chunk)
    }

    const chunks = this.options.chunking.chunkDocument(document, collection, {strategy})
    if (chunks.length === 0) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.DOCUMENT_INVALID, {documentId: document.id, field: "chunks"})
    }
    await this.adapter.createChunks(chunks)
    let embeddingResult
    try {
      embeddingResult = await this.options.embeddings.embedChunks(chunks, document.tenantId)
      await this.options.embeddings.persist(embeddingResult, context)
    } catch (error) {
      await this.cleanupPartial(document.id)
      throw error
    }

    document.status = "indexed"
    document.pipelineVersion = pipelineVersion
    document.chunkCount = chunks.length
    document.indexedAt = new Date(this.now()).toISOString()
    document.updatedAt = document.indexedAt
    await this.adapter.updateDocument(document)

    await this.emit("KnowledgeChunksIndexed", {
      documentId: document.id,
      sourceId: document.sourceId,
      collectionId: document.collectionId,
      chunks: chunks.length,
      embeddingModel: this.config.embeddings.model,
      embeddingVersion: this.config.embeddings.version,
    }, context)
    for (const hook of this.options.hooks?.list() ?? []) {
      await hook.ingest?.({
        source: await this.adapter.getSource(document.sourceId) as Source,
        document,
        tenantId: document.tenantId,
        actorId: context.actorId,
        correlationId: context.correlationId,
      })
    }
    return {chunks: chunks.length, embedded: embeddingResult.embedded, invalidated: previous.length, indexed: true, skipped: false}
  }

  private async cleanupPartial(documentId: string): Promise<void> {
    const chunks = await this.adapter.listChunks({documentId, status: "active"})
    const timestamp = new Date(this.now()).toISOString()
    for (const chunk of chunks) {
      chunk.status = "invalidated"
      chunk.updatedAt = timestamp
      await this.adapter.updateChunk(chunk)
    }
    await this.options.embeddings.deleteDocumentEmbeddings(documentId)
  }

  private async markFailed(document: KnowledgeDocument, message: string, context: KnowledgeEventContext): Promise<void> {
    document.status = "failed"
    document.updatedAt = new Date(this.now()).toISOString()
    document.metadata = {...(document.metadata ?? {}), lastError: message.slice(0, 500)}
    await this.adapter.updateDocument(document)
    await this.options.audit?.record({
      action: "ingestion.fail",
      outcome: "failure",
      resourceType: "document",
      resourceId: document.id,
      actor: context,
      context: {sourceId: document.sourceId, code: message.split(":")[0]},
    })
  }

  private async syncCollectionModel(collection: Collection): Promise<void> {
    if (
      collection.embeddingModel === this.config.embeddings.model
      && collection.embeddingVersion === this.config.embeddings.version
      && collection.embeddingDimensions === this.config.embeddings.dimensions
    ) return
    collection.embeddingModel = this.config.embeddings.model
    collection.embeddingVersion = this.config.embeddings.version
    collection.embeddingDimensions = this.config.embeddings.dimensions
    collection.updatedAt = new Date(this.now()).toISOString()
    await this.adapter.updateCollection(collection)
  }

  private async safeInvalidate(document: KnowledgeDocument, input: ReindexInput, reason: string): Promise<boolean> {
    if (document.status === "invalidated") return false
    await this.options.freshness.invalidateDocument(document.id, {
      reason: input.reason ?? reason,
      tenantId: input.tenantId,
      actor: input.actor,
    })
    return true
  }

  private async failJob(job: IndexJob, message: string, context: KnowledgeEventContext): Promise<void> {
    job.status = "failed"
    job.errors.push(message)
    job.completedAt = new Date(this.now()).toISOString()
    job.updatedAt = job.completedAt
    await this.adapter.updateIndexJob(job)
    await this.options.audit?.record({
      action: "ingestion.fail",
      outcome: "failure",
      resourceType: "index-job",
      resourceId: job.id,
      actor: context,
      context: {message: message.slice(0, 300)},
    })
    await this.emit("KnowledgeIngestionFailed", {
      jobId: job.id,
      sourceId: job.sourceId ?? "",
      failed: 1,
      errors: [message.slice(0, 300)],
    }, context)
  }

  private assertCapability(capability: "ingestion" | "freshness"): void {
    if (!this.config.capabilities.includes(capability)) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.CAPABILITY_DISABLED, {capability})
    }
  }

  private assertTenant(resourceTenant: string | undefined, requested?: string): void {
    if (resourceTenant !== undefined && requested !== undefined && resourceTenant !== requested) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.TENANT_FORBIDDEN, {resource: "document"})
    }
  }
}
