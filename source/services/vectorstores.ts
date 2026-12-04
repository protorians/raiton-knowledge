import type {
  KnowledgeConfig,
  KnowledgeEventContext,
  VectorMatch,
  VectorMetric,
  VectorQuery,
  VectorRecord,
  VectorStore,
  VectorStoreDescriptor,
  VectorStoreProvider,
} from "../types.ts"
import {KNOWLEDGE_ERRORS, KnowledgeError} from "../errors.ts"
import {vectorScore} from "./util.ts"

export const VECTOR_STORE_DESCRIPTORS: readonly VectorStoreDescriptor[] = [
  {provider: "memory", name: "MemoryVectorStore", embedded: true, requires: [], note: "Store en mémoire pour tests, démonstrations et évaluations d'agents."},
  {provider: "pgvector", name: "PgVectorStore", embedded: false, requires: ["pg", "extension vector"], note: "Adaptateur à brancher : le cœur n'embarque pas de client PostgreSQL."},
  {provider: "qdrant", name: "QdrantVectorStore", embedded: false, requires: ["@qdrant/js-client-rest"], note: "Adaptateur à brancher : le cœur n'embarque pas de client Qdrant."},
  {provider: "weaviate", name: "WeaviateVectorStore", embedded: false, requires: ["weaviate-client"], note: "Adaptateur à brancher : le cœur n'embarque pas de client Weaviate."},
  {provider: "pinecone", name: "PineconeVectorStore", embedded: false, requires: ["@pinecone-database/pinecone"], note: "Adaptateur à brancher : le cœur n'embarque pas de client Pinecone."},
]

export class MemoryVectorStore implements VectorStore {
  readonly name = "memory"
  readonly metric: VectorMetric
  private readonly records = new Map<string, VectorRecord>()

  constructor(options: {metric?: VectorMetric} = {}) {
    this.metric = options.metric ?? "cosine"
  }

  async upsert(records: VectorRecord[]): Promise<void> {
    for (const record of records) {
      this.records.set(`${record.tenantId ?? ""}:${record.chunkId}`, structuredClone(record))
    }
  }

  async deleteByChunk(chunkIds: string[]): Promise<void> {
    const ids = new Set(chunkIds)
    for (const [key, record] of this.records) {
      if (ids.has(record.chunkId)) this.records.delete(key)
    }
  }

  async deleteByDocument(documentId: string): Promise<void> {
    for (const [key, record] of this.records) {
      if (record.documentId === documentId) this.records.delete(key)
    }
  }

  async deleteByCollection(collectionId: string): Promise<void> {
    for (const [key, record] of this.records) {
      if (record.collectionId === collectionId) this.records.delete(key)
    }
  }

  async query(query: VectorQuery): Promise<VectorMatch[]> {
    const limit = query.limit && query.limit > 0 ? query.limit : 10
    const chunkIds = query.chunkIds ? new Set(query.chunkIds) : null
    const matches: VectorMatch[] = []
    for (const record of this.records.values()) {
      if (query.tenantId !== undefined && record.tenantId !== query.tenantId) continue
      if (query.collectionId && record.collectionId !== query.collectionId) continue
      if (chunkIds && !chunkIds.has(record.chunkId)) continue
      if (query.metadata && !matchesMetadata(record.metadata, query.metadata)) continue
      if (record.vector.length !== query.vector.length) continue
      matches.push({
        chunkId: record.chunkId,
        documentId: record.documentId,
        sourceId: record.sourceId,
        collectionId: record.collectionId,
        score: vectorScore(query.vector, record.vector, query.metric ?? this.metric),
        metadata: record.metadata,
      })
    }
    return matches
      .sort((left, right) => right.score - left.score || left.chunkId.localeCompare(right.chunkId))
      .slice(0, limit)
  }

  async count(filter: {tenantId?: string; collectionId?: string} = {}): Promise<number> {
    let count = 0
    for (const record of this.records.values()) {
      if (filter.tenantId !== undefined && record.tenantId !== filter.tenantId) continue
      if (filter.collectionId && record.collectionId !== filter.collectionId) continue
      count += 1
    }
    return count
  }

  clear(): void {
    this.records.clear()
  }
}

function matchesMetadata(metadata: Record<string, unknown> | undefined, filter: Record<string, unknown>): boolean {
  if (!metadata) return false
  for (const [key, value] of Object.entries(filter)) {
    if (metadata[key] !== value) return false
  }
  return true
}

export class UnavailableVectorStore implements VectorStore {
  readonly name: string
  readonly metric: VectorMetric
  readonly reason: string

  constructor(provider: VectorStoreProvider, metric: VectorMetric = "cosine") {
    this.name = provider
    this.metric = metric
    this.reason = `Le store vectoriel "${provider}" nécessite un adaptateur explicite ; aucun client externe n'est embarqué.`
  }

  private unavailable(): never {
    throw new KnowledgeError(KNOWLEDGE_ERRORS.VECTOR_STORE_UNAVAILABLE, {
      provider: this.name,
      reason: this.reason,
      hint: "Fournissez un VectorStore via setKnowledgeVectorStore() ou utilisez le provider memory.",
    })
  }

  async upsert(_records: VectorRecord[]): Promise<void> {
    this.unavailable()
  }

  async deleteByChunk(_chunkIds: string[]): Promise<void> {
    this.unavailable()
  }

  async deleteByDocument(_documentId: string): Promise<void> {
    this.unavailable()
  }

  async deleteByCollection(_collectionId: string): Promise<void> {
    this.unavailable()
  }

  async query(_query: VectorQuery): Promise<VectorMatch[]> {
    this.unavailable()
  }

  async count(_filter?: {tenantId?: string; collectionId?: string}): Promise<number> {
    this.unavailable()
  }
}

export function createVectorStore(
  provider: VectorStoreProvider,
  options: {metric?: VectorMetric} = {},
): VectorStore {
  if (provider === "memory") return new MemoryVectorStore({metric: options.metric})
  const descriptor = VECTOR_STORE_DESCRIPTORS.find(item => item.provider === provider)
  if (!descriptor) {
    throw new KnowledgeError(KNOWLEDGE_ERRORS.VECTOR_STORE_PROVIDER_UNKNOWN, {provider})
  }
  return new UnavailableVectorStore(provider, options.metric)
}

export interface VectorStoreServiceOptions {
  emit?: (name: string, payload: Record<string, unknown>, context?: KnowledgeEventContext) => Promise<void>
}

export class VectorStoreService {
  private readonly emit: NonNullable<VectorStoreServiceOptions["emit"]>

  constructor(
    readonly store: VectorStore,
    private readonly config: KnowledgeConfig,
    options: VectorStoreServiceOptions = {},
  ) {
    this.emit = options.emit ?? (async () => {})
  }

  get name(): string {
    return this.store.name
  }

  get metric(): VectorMetric {
    return this.store.metric
  }

  get available(): boolean {
    return !(this.store instanceof UnavailableVectorStore)
  }

  descriptor(): VectorStoreDescriptor | null {
    return VECTOR_STORE_DESCRIPTORS.find(item => item.provider === this.config.vectorStores.provider) ?? null
  }

  async upsert(records: VectorRecord[], context: KnowledgeEventContext = {}): Promise<void> {
    if (!this.available) await this.unavailable(context)
    try {
      await this.store.upsert(records)
    } catch (error) {
      await this.unavailable(context, error)
    }
  }

  async deleteByChunk(chunkIds: string[], context: KnowledgeEventContext = {}): Promise<void> {
    if (chunkIds.length === 0) return
    if (!this.available) await this.unavailable(context)
    try {
      await this.store.deleteByChunk(chunkIds)
    } catch (error) {
      await this.unavailable(context, error)
    }
  }

  async deleteByDocument(documentId: string, context: KnowledgeEventContext = {}): Promise<void> {
    if (!this.available) await this.unavailable(context)
    try {
      await this.store.deleteByDocument(documentId)
    } catch (error) {
      await this.unavailable(context, error)
    }
  }

  async deleteByCollection(collectionId: string, context: KnowledgeEventContext = {}): Promise<void> {
    if (!this.available) await this.unavailable(context)
    try {
      await this.store.deleteByCollection(collectionId)
    } catch (error) {
      await this.unavailable(context, error)
    }
  }

  async query(
    input: VectorQuery,
    context: KnowledgeEventContext = {},
  ): Promise<VectorMatch[]> {
    if (!this.available) await this.unavailable(context)
    try {
      return await this.store.query(input)
    } catch (error) {
      await this.unavailable(context, error)
      return []
    }
  }

  async count(filter?: {tenantId?: string; collectionId?: string}): Promise<number> {
    if (!this.available) return 0
    return this.store.count(filter)
  }

  private async unavailable(context: KnowledgeEventContext, error?: unknown): Promise<never> {
    const reason = error instanceof Error ? error.message : (this.store as UnavailableVectorStore).reason ?? "indisponible"
    await this.emit("KnowledgeVectorStoreUnavailable", {provider: this.name, reason}, context)
    if (error instanceof KnowledgeError) throw error
    throw new KnowledgeError(KNOWLEDGE_ERRORS.VECTOR_STORE_UNAVAILABLE, {
      provider: this.name,
      reason,
      hint: "Fournissez un VectorStore ou activez retrieval.fallback = lexical.",
    })
  }
}
