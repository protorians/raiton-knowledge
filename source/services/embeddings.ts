import {randomUUID} from "node:crypto"
import type {
  Chunk,
  Collection,
  EmbeddingProvider,
  EmbeddingRecord,
  KnowledgeAdapter,
  KnowledgeConfig,
  KnowledgeEventContext,
  VectorRecord,
} from "../types.ts"
import {KNOWLEDGE_ERRORS, KnowledgeError} from "../errors.ts"
import {sha256, tokenize} from "./util.ts"
import {VectorStoreService} from "./vectorstores.ts"

/**
 * Deterministic embedding provider used for tests, local development and agent
 * evaluations. It hashes tokens into a fixed-size vector and normalizes it: the
 * same text always yields the same vector, and lexical neighbours are close.
 * Production applications inject an @raiton/ai backed provider.
 */
export class DeterministicEmbeddingProvider implements EmbeddingProvider {
  readonly name = "deterministic"
  readonly model: string
  readonly version: string
  readonly dimensions: number

  constructor(options: {model?: string; version?: string; dimensions?: number} = {}) {
    this.model = options.model ?? "raiton-hash"
    this.version = options.version ?? "1"
    this.dimensions = options.dimensions ?? 64
    if (!Number.isInteger(this.dimensions) || this.dimensions < 8 || this.dimensions > 4_096) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.EMBEDDING_DIMENSION_MISMATCH, {
        dimensions: this.dimensions,
        min: 8,
        max: 4_096,
      })
    }
  }

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map(text => this.vector(text))
  }

  vector(text: string): number[] {
    const vector = new Array<number>(this.dimensions).fill(0)
    const tokens = tokenize(text)
    if (tokens.length === 0) {
      const digest = sha256(text)
      vector[Number.parseInt(digest.slice(0, 8), 16) % this.dimensions] = 1
      return vector
    }
    const frequencies = new Map<string, number>()
    for (const token of tokens) frequencies.set(token, (frequencies.get(token) ?? 0) + 1)
    for (const [token, frequency] of frequencies) {
      const digest = sha256(token)
      const index = Number.parseInt(digest.slice(0, 8), 16) % this.dimensions
      const secondary = Number.parseInt(digest.slice(8, 16), 16) % this.dimensions
      const sign = Number.parseInt(digest.slice(16, 18), 16) % 2 === 0 ? 1 : -1
      const weight = sign * (1 + Math.log(1 + frequency))
      vector[index] += weight
      // A second, weaker projection reduces collisions without breaking determinism.
      vector[secondary] += weight * 0.35
    }
    let norm = 0
    for (const value of vector) norm += value ** 2
    const magnitude = Math.sqrt(norm)
    return magnitude > 0 ? vector.map(value => value / magnitude) : vector
  }
}

export interface EmbeddingServiceOptions {
  vectorStore: VectorStoreService
  now?: () => number
  emit?: (name: string, payload: Record<string, unknown>, context?: KnowledgeEventContext) => Promise<void>
}

export interface EmbeddingBatchResult {
  records: EmbeddingRecord[]
  vectors: VectorRecord[]
  embedded: number
}

export class EmbeddingService {
  private readonly now: () => number
  private readonly emit: NonNullable<EmbeddingServiceOptions["emit"]>

  constructor(
    private readonly adapter: KnowledgeAdapter,
    private readonly config: KnowledgeConfig,
    readonly provider: EmbeddingProvider,
    private readonly options: EmbeddingServiceOptions,
  ) {
    this.now = options.now ?? (() => Date.now())
    this.emit = options.emit ?? (async () => {})
  }

  get model(): string {
    return this.provider.model
  }

  get version(): string {
    return this.provider.version
  }

  get dimensions(): number {
    return this.provider.dimensions
  }

  assertCompatible(): void {
    if (this.provider.dimensions !== this.config.embeddings.dimensions) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.EMBEDDING_DIMENSION_MISMATCH, {
        provider: this.provider.name,
        expected: this.config.embeddings.dimensions,
        actual: this.provider.dimensions,
      })
    }
    if (!this.provider.model?.trim() || !this.provider.version?.trim()) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.EMBEDDING_MODEL_INVALID, {
        model: this.provider.model,
        version: this.provider.version,
      })
    }
  }

  async embed(texts: string[], tenantId?: string): Promise<number[][]> {
    if (texts.length === 0) return []
    this.assertCompatible()
    const vectors: number[][] = []
    const batchSize = this.config.embeddings.batchSize
    for (let offset = 0; offset < texts.length; offset += batchSize) {
      const batch = texts.slice(offset, offset + batchSize)
      let embedded: number[][]
      try {
        embedded = await this.provider.embed(batch, {tenantId})
      } catch (error) {
        throw new KnowledgeError(KNOWLEDGE_ERRORS.EMBEDDING_FAILED, {
          provider: this.provider.name,
          message: error instanceof Error ? error.message : String(error),
        })
      }
      if (embedded.length !== batch.length) {
        throw new KnowledgeError(KNOWLEDGE_ERRORS.EMBEDDING_FAILED, {
          provider: this.provider.name,
          expected: batch.length,
          received: embedded.length,
        })
      }
      for (const vector of embedded) {
        this.assertVector(vector)
        vectors.push(vector)
      }
    }
    return vectors
  }

  /** Embed chunks and return persistence-ready records; nothing is written yet. */
  async embedChunks(chunks: Chunk[], tenantId?: string): Promise<EmbeddingBatchResult> {
    if (chunks.length === 0) return {records: [], vectors: [], embedded: 0}
    const vectors = await this.embed(chunks.map(chunk => chunk.content), tenantId)
    const timestamp = new Date(this.now()).toISOString()
    const records: EmbeddingRecord[] = []
    const vectorRecords: VectorRecord[] = []
    for (const [index, chunk] of chunks.entries()) {
      const vector = vectors[index]
      const record: EmbeddingRecord = {
        id: randomUUID(),
        tenantId: chunk.tenantId,
        chunkId: chunk.id,
        documentId: chunk.documentId,
        sourceId: chunk.sourceId,
        collectionId: chunk.collectionId,
        model: this.provider.model,
        version: this.provider.version,
        dimensions: this.provider.dimensions,
        vector,
        contentHash: chunk.contentHash,
        createdAt: timestamp,
        updatedAt: timestamp,
      }
      records.push(record)
      vectorRecords.push({
        id: record.id,
        tenantId: chunk.tenantId,
        collectionId: chunk.collectionId,
        chunkId: chunk.id,
        documentId: chunk.documentId,
        sourceId: chunk.sourceId,
        vector,
        metadata: {chunkIndex: chunk.index, strategy: chunk.strategy, sourceId: chunk.sourceId},
      })
    }
    return {records, vectors: vectorRecords, embedded: records.length}
  }

  /** Persist embeddings in the adapter and the vector store. */
  async persist(result: EmbeddingBatchResult, context: KnowledgeEventContext = {}): Promise<void> {
    for (const record of result.records) await this.adapter.upsertEmbedding(record)
    await this.options.vectorStore.upsert(result.vectors, context)
    for (const record of result.records) {
      const chunk = await this.adapter.getChunk(record.chunkId)
      if (!chunk) continue
      chunk.embeddingModel = record.model
      chunk.embeddingVersion = record.version
      chunk.updatedAt = new Date(this.now()).toISOString()
      await this.adapter.updateChunk(chunk)
    }
  }

  async deleteChunkEmbeddings(chunkIds: string[], context: KnowledgeEventContext = {}): Promise<void> {
    for (const chunkId of chunkIds) await this.adapter.deleteEmbeddingsByChunk(chunkId)
    await this.options.vectorStore.deleteByChunk(chunkIds, context)
  }

  async deleteDocumentEmbeddings(documentId: string, context: KnowledgeEventContext = {}): Promise<void> {
    await this.adapter.deleteEmbeddingsByDocument(documentId)
    await this.options.vectorStore.deleteByDocument(documentId, context)
  }

  async deleteCollectionEmbeddings(collectionId: string, context: KnowledgeEventContext = {}): Promise<void> {
    await this.adapter.deleteEmbeddingsByCollection(collectionId)
    await this.options.vectorStore.deleteByCollection(collectionId, context)
  }

  /** Whether a chunk vector was produced by the current model version. */
  isCurrent(chunk: Chunk): boolean {
    return chunk.embeddingModel === this.provider.model && chunk.embeddingVersion === this.provider.version
  }

  async versionReport(tenantId?: string, collectionId?: string): Promise<Array<{model: string; version: string; count: number}>> {
    const records = await this.adapter.listEmbeddings({
      tenantId,
      collectionId,
    })
    const counts = new Map<string, {model: string; version: string; count: number}>()
    for (const record of records) {
      const key = `${record.model}@${record.version}`
      const entry = counts.get(key) ?? {model: record.model, version: record.version, count: 0}
      entry.count += 1
      counts.set(key, entry)
    }
    return [...counts.values()].sort((left, right) => left.model.localeCompare(right.model) || left.version.localeCompare(right.version))
  }

  /**
   * Recalculate every active chunk of a collection with the current model.
   * Old vectors are deleted first so a version is never mixed with another.
   */
  async recalculate(input: {
    collectionId: string
    tenantId?: string
    collection?: Collection
  }): Promise<{chunks: number; embedded: number; model: string; version: string; dimensions: number}> {
    this.assertCompatible()
    const chunks = await this.adapter.listChunks({
      tenantId: input.tenantId,
      collectionId: input.collectionId,
      status: "active",
    })
    await this.deleteCollectionEmbeddings(input.collectionId)
    if (chunks.length === 0) {
      return {chunks: 0, embedded: 0, model: this.provider.model, version: this.provider.version, dimensions: this.provider.dimensions}
    }
    const result = await this.embedChunks(chunks, input.tenantId)
    await this.persist(result, {tenantId: input.tenantId})
    await this.emit("KnowledgeEmbeddingsRecalculated", {
      collectionId: input.collectionId,
      chunks: chunks.length,
      model: this.provider.model,
      version: this.provider.version,
      dimensions: this.provider.dimensions,
    }, {tenantId: input.tenantId})
    return {
      chunks: chunks.length,
      embedded: result.embedded,
      model: this.provider.model,
      version: this.provider.version,
      dimensions: this.provider.dimensions,
    }
  }

  /** Deterministic content hash reused by ingestion for idempotence. */
  contentHash(content: string): string {
    return sha256(content)
  }

  private assertVector(vector: number[]): void {
    if (!Array.isArray(vector) || vector.length !== this.provider.dimensions) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.EMBEDDING_DIMENSION_MISMATCH, {
        expected: this.provider.dimensions,
        actual: Array.isArray(vector) ? vector.length : null,
        provider: this.provider.name,
      })
    }
    if (vector.some(value => typeof value !== "number" || !Number.isFinite(value))) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.EMBEDDING_FAILED, {
        provider: this.provider.name,
        hint: "Le vecteur contient une valeur non finie.",
      })
    }
  }
}
