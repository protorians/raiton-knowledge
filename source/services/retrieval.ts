import type {
  Chunk,
  Collection,
  KnowledgeAdapter,
  KnowledgeConfig,
  KnowledgeDocument,
  KnowledgeEventContext,
  KnowledgePrincipal,
  RetrievalFilters,
  RetrievalQuery,
  RetrievalResult,
  RetrievalResultItem,
  RetrievalStrategy,
  Source,
} from "../types.ts"
import {KNOWLEDGE_ERRORS, KnowledgeError} from "../errors.ts"
import {KnowledgeAuditService} from "./audit.ts"
import {CitationService} from "./citations.ts"
import {EmbeddingService} from "./embeddings.ts"
import {PermissionService} from "./permissions.ts"
import {VectorStoreService} from "./vectorstores.ts"
import {ageDays, clamp, lexicalScore, sha256, tokenize} from "./util.ts"

export interface RetrievalServiceOptions {
  permissions: PermissionService
  embeddings: EmbeddingService
  citations: CitationService
  vectorStore: VectorStoreService
  audit?: KnowledgeAuditService
  now?: () => number
  emit?: (name: string, payload: Record<string, unknown>, context?: KnowledgeEventContext) => Promise<void>
}

interface Candidate {
  chunk: Chunk
  document: KnowledgeDocument
  source: Source
  lexical: number
  vector: number
  score: number
  rerankScore: number
}

export class RetrievalService {
  private readonly now: () => number
  private readonly emit: NonNullable<RetrievalServiceOptions["emit"]>

  constructor(
    private readonly adapter: KnowledgeAdapter,
    private readonly config: KnowledgeConfig,
    private readonly options: RetrievalServiceOptions,
  ) {
    this.now = options.now ?? (() => Date.now())
    this.emit = options.emit ?? (async () => {})
  }

  /**
   * Hybrid retrieval. Tenant and ACL filters are applied to sources, documents
   * and chunks before any scoring or rerank; a client filter can never widen
   * the server scope. Citations are verified at build time.
   */
  async search(query: RetrievalQuery): Promise<RetrievalResult> {
    this.assertCapability("retrieval")
    const startedAt = this.now()
    if (!query.query?.trim()) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.RETRIEVAL_EMPTY_QUERY)
    }
    const principal = this.options.permissions.resolvePrincipal(query.principal, query.actor)
    const permissionContext = this.options.permissions.effectiveTenant({
      tenantId: query.tenantId,
      principal,
      actor: query.actor,
    })
    if (permissionContext.contradictions.length > 0) {
      await this.options.permissions.recordContradiction(
        permissionContext,
        principal,
        [],
        query.actor,
      )
    }
    const tenantId = permissionContext.tenantId
    const filters = this.options.permissions.resolveFilters(query.filters, query.clientFilters)
    const topK = Math.min(query.topK ?? this.config.retrieval.topK, this.config.retrieval.maxTopK)
    if (!Number.isInteger(topK) || topK < 1) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.RETRIEVAL_INVALID, {field: "topK", value: query.topK})
    }
    const threshold = query.threshold ?? this.config.retrieval.threshold
    if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.RETRIEVAL_INVALID, {field: "threshold", value: threshold})
    }
    const strategy: RetrievalStrategy = query.strategy ?? this.config.retrieval.strategy
    const rerank = query.rerank ?? this.config.retrieval.rerank

    const collections = await this.resolveCollections(query.collectionId ?? filters.collectionId, tenantId)
    if (collections.length === 0) {
      return this.emptyResult(query, tenantId, strategy, topK, threshold, rerank, permissionContext.contradictions, startedAt)
    }
    const collectionIds = new Set(collections.map(collection => collection.id))

    const sources = await this.adapter.listSources({
      tenantId,
      collectionId: collections.length === 1 ? collections[0].id : undefined,
    })
    const scopedSources = sources.filter(source => {
      if (!collectionIds.has(source.collectionId)) return false
      if (filters.sourceId && source.id !== filters.sourceId) return false
      if (filters.sourceIds?.length && !filters.sourceIds.includes(source.id)) return false
      return true
    })
    const allowedSources = await this.options.permissions.filterSources(scopedSources, principal, tenantId)
    const deniedSources = scopedSources.length - allowedSources.length
    const sourceById = new Map(allowedSources.map(source => [source.id, source]))
    if (allowedSources.length === 0) {
      await this.options.permissions.auditDenied({principal, tenantId, resourceType: "retrieval", reason: "no-accessible-source"})
      return this.emptyResult(query, tenantId, strategy, topK, threshold, rerank, permissionContext.contradictions, startedAt, deniedSources)
    }

    const documents: KnowledgeDocument[] = []
    for (const source of allowedSources) {
      const items = await this.adapter.listDocuments({
        tenantId,
        sourceId: source.id,
        collectionId: source.collectionId,
        status: "indexed",
      })
      for (const document of items) {
        if (filters.language && document.language !== filters.language) continue
        if (filters.classification && document.classification !== filters.classification) continue
        if (filters.metadata && !matchesMetadata(document.metadata, filters.metadata)) continue
        documents.push(document)
      }
    }
    const allowedDocuments = await this.options.permissions.filterDocuments(documents, principal, tenantId)
    const documentById = new Map(allowedDocuments.map(document => [document.id, document]))
    if (allowedDocuments.length === 0) {
      await this.options.permissions.auditDenied({principal, tenantId, resourceType: "retrieval", reason: "no-accessible-document"})
      return this.emptyResult(query, tenantId, strategy, topK, threshold, rerank, permissionContext.contradictions, startedAt, deniedSources)
    }

    const allChunks = await this.adapter.listChunks({
      tenantId,
      collectionId: undefined,
      status: "active",
    })
    const chunks = allChunks.filter(chunk => {
      if (!documentById.has(chunk.documentId)) return false
      if (!collectionIds.has(chunk.collectionId)) return false
      if (filters.metadata && !matchesMetadata(chunk.metadata, filters.metadata)) return false
      return true
    })
    if (chunks.length === 0) {
      return this.emptyResult(query, tenantId, strategy, topK, threshold, rerank, permissionContext.contradictions, startedAt, deniedSources)
    }

    const queryTokens = tokenize(query.query)
    const lexical = new Map(chunks.map(chunk => [chunk.id, lexicalScore(queryTokens, chunk.content)]))
    const currentChunks = chunks.filter(chunk =>
      chunk.embeddingModel === this.options.embeddings.model
      && chunk.embeddingVersion === this.options.embeddings.version,
    )

    let fallback: "none" | "lexical" = "none"
    let vectorScores = new Map<string, number>()
    let queryVector: number[] | null = null
    if (strategy !== "lexical") {
      if (!this.options.vectorStore.available) {
        if (this.config.retrieval.fallback === "lexical") {
          fallback = "lexical"
        } else {
          throw new KnowledgeError(KNOWLEDGE_ERRORS.INDEX_UNAVAILABLE, {
            provider: this.options.vectorStore.name,
            hint: "Activez retrieval.fallback = lexical ou fournissez un VectorStore.",
          })
        }
      } else if (currentChunks.length === 0) {
        if (strategy === "vector" || this.config.retrieval.fallback !== "lexical") {
          throw new KnowledgeError(KNOWLEDGE_ERRORS.INDEX_UNAVAILABLE, {
            reason: "no-current-embedding",
            model: this.options.embeddings.model,
            version: this.options.embeddings.version,
            hint: `Exécutez raiton knowledge reindex pour recalculer les embeddings.`,
          })
        }
        fallback = "lexical"
      } else {
        queryVector = (await this.options.embeddings.embed([query.query], tenantId))[0]
        try {
          const matches = await this.options.vectorStore.query({
            vector: queryVector,
            tenantId,
            collectionId: collections.length === 1 ? collections[0].id : undefined,
            chunkIds: currentChunks.map(chunk => chunk.id),
            limit: Math.max(topK * 5, 50),
            metric: this.config.vectorStores.metric,
          }, {tenantId, actorId: principal.principalId})
          vectorScores = new Map(matches.map(match => [match.chunkId, match.score]))
          if (strategy === "vector" && matches.length === 0) {
            throw new KnowledgeError(KNOWLEDGE_ERRORS.INDEX_UNAVAILABLE, {
              reason: "empty-vector-index",
              collectionId: query.collectionId,
            })
          }
        } catch (error) {
          if (this.config.retrieval.fallback === "lexical") {
            fallback = "lexical"
            vectorScores = new Map()
          } else if (error instanceof KnowledgeError) {
            throw error
          } else {
            throw new KnowledgeError(KNOWLEDGE_ERRORS.INDEX_UNAVAILABLE, {
              reason: error instanceof Error ? error.message : String(error),
              hint: "Activez retrieval.fallback = lexical pour un index de secours déclaré.",
            })
          }
        }
      }
    }

    const vectorWeight = this.config.retrieval.vectorWeight
    const lexicalWeight = this.config.retrieval.lexicalWeight
    const totalWeight = vectorWeight + lexicalWeight || 1
    const candidates: Candidate[] = []
    for (const chunk of chunks) {
      const document = documentById.get(chunk.documentId)
      const source = sourceById.get(chunk.sourceId)
      if (!document || !source) continue
      const lexicalValue = lexical.get(chunk.id) ?? 0
      const vectorValue = vectorScores.get(chunk.id) ?? 0
      let score: number
      if (fallback === "lexical" || strategy === "lexical") score = lexicalValue
      else if (strategy === "vector") score = vectorValue
      else score = (vectorValue * vectorWeight + lexicalValue * lexicalWeight) / totalWeight
      score = clamp(score)
      if (score < threshold) continue
      const rerankScore = rerank ? this.rerankScore(score, chunk, query.query, document) : score
      candidates.push({chunk, document, source, lexical: lexicalValue, vector: vectorValue, score, rerankScore})
    }
    if (strategy === "vector" && candidates.length === 0 && vectorScores.size === 0) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.INDEX_UNAVAILABLE, {reason: "empty-vector-index"})
    }

    candidates.sort((left, right) => right.rerankScore - left.rerankScore || left.chunk.id.localeCompare(right.chunk.id))
    const results: RetrievalResultItem[] = []
    let denied = deniedSources
    for (const candidate of candidates) {
      if (results.length >= topK) break
      if (candidate.score < this.config.citations.minConfidence) continue
      if (this.config.citations.requireAccessibleSource) {
        const accessible = await this.options.permissions.canAccess(
          {...candidate.document, sourceId: candidate.source.id, collectionId: candidate.document.collectionId},
          principal,
          tenantId,
        )
        if (!accessible) {
          denied += 1
          await this.options.permissions.auditDenied({
            principal,
            tenantId,
            resourceType: "document",
            resourceId: candidate.document.id,
            reason: "retrieval-acl",
          })
          continue
        }
      }
      let citation
      try {
        citation = await this.options.citations.build({
          chunk: candidate.chunk,
          document: candidate.document,
          source: candidate.source,
          score: candidate.score,
          principal,
          tenantId,
        })
      } catch (error) {
        if (error instanceof KnowledgeError && error.code === KNOWLEDGE_ERRORS.CITATION_INACCESSIBLE.code) {
          denied += 1
          continue
        }
        throw error
      }
      results.push({
        chunkId: candidate.chunk.id,
        documentId: candidate.document.id,
        sourceId: candidate.source.id,
        collectionId: candidate.document.collectionId,
        content: candidate.chunk.content,
        score: Math.round(candidate.score * 10_000) / 10_000,
        vectorScore: Math.round(candidate.vector * 10_000) / 10_000,
        lexicalScore: Math.round(candidate.lexical * 10_000) / 10_000,
        rerankScore: Math.round(candidate.rerankScore * 10_000) / 10_000,
        chunkIndex: candidate.chunk.index,
        documentTitle: candidate.document.title,
        documentVersion: candidate.document.version,
        sourceName: candidate.source.name,
        embeddingModel: candidate.chunk.embeddingModel,
        embeddingVersion: candidate.chunk.embeddingVersion,
        metadata: candidate.chunk.metadata,
        citation,
      })
    }

    const searchedAt = new Date(this.now()).toISOString()
    const context = {tenantId, actorId: principal.principalId, correlationId: query.actor?.correlationId}
    await this.options.audit?.record({
      action: "retrieval.execute",
      outcome: "success",
      resourceType: "retrieval",
      resourceId: sha256(query.query).slice(0, 24),
      actor: context,
      context: {
        strategy,
        fallback,
        results: results.length,
        citations: results.length,
        collections: collections.map(collection => collection.id),
        denied,
        contradictions: permissionContext.contradictions,
      },
    })
    await this.emit("KnowledgeRetrievalExecuted", {
      queryHash: sha256(query.query),
      collectionId: query.collectionId ?? filters.collectionId,
      strategy,
      results: results.length,
      citations: results.length,
      denied,
      fallback: fallback === "lexical" ? "lexical" : undefined,
    }, context)

    return {
      query: query.query,
      tenantId,
      collectionId: query.collectionId ?? filters.collectionId,
      strategy,
      fallback: fallback === "lexical" ? "lexical" : undefined,
      topK,
      threshold,
      rerank,
      embeddingModel: this.options.embeddings.model,
      embeddingVersion: this.options.embeddings.version,
      results,
      citations: results.map(result => result.citation!).filter(Boolean),
      permissions: {
        principalId: principal.principalId,
        tenantId,
        filtered: deniedSources,
        contradictions: permissionContext.contradictions,
        denied,
      },
      tookMs: Math.max(0, this.now() - startedAt),
      searchedAt,
    }
  }

  async getDocument(id: string, input: {tenantId?: string; principal?: KnowledgePrincipal} = {}): Promise<KnowledgeDocument> {
    const document = await this.adapter.getDocument(id)
    if (!document) throw new KnowledgeError(KNOWLEDGE_ERRORS.DOCUMENT_NOT_FOUND, {documentId: id})
    const principal = input.principal
    const tenantId = input.tenantId ?? principal?.tenantId ?? document.tenantId
    this.options.permissions.assertTenant(document.tenantId, tenantId)
    const accessible = await this.options.permissions.canAccess(document, principal, tenantId)
    if (!accessible) {
      await this.options.permissions.auditDenied({principal, tenantId, resourceType: "document", resourceId: id})
      throw new KnowledgeError(KNOWLEDGE_ERRORS.PERMISSION_DENIED, {resource: "document"})
    }
    return document
  }

  async listCollections(input: {tenantId?: string; principal?: KnowledgePrincipal} = {}): Promise<Collection[]> {
    const collections = await this.adapter.listCollections({tenantId: input.tenantId})
    const allowed: Collection[] = []
    for (const collection of collections) {
      if (await this.options.permissions.canAccess(collection, input.principal, input.tenantId ?? collection.tenantId)) {
        allowed.push(collection)
      }
    }
    return allowed
  }

  async listDocuments(input: {tenantId?: string; collectionId?: string; principal?: KnowledgePrincipal} = {}): Promise<KnowledgeDocument[]> {
    const documents = await this.adapter.listDocuments({
      tenantId: input.tenantId,
      collectionId: input.collectionId,
    })
    return this.options.permissions.filterDocuments(documents, input.principal, input.tenantId)
  }

  private async resolveCollections(collectionId: string | undefined, tenantId: string | undefined): Promise<Collection[]> {
    if (collectionId) {
      const collection = await this.adapter.getCollection(collectionId)
      if (!collection) {
        throw new KnowledgeError(KNOWLEDGE_ERRORS.COLLECTION_NOT_FOUND, {collectionId})
      }
      this.options.permissions.assertTenant(collection.tenantId, tenantId)
      return [collection]
    }
    return this.adapter.listCollections({tenantId})
  }

  private rerankScore(score: number, chunk: Chunk, query: string, document: KnowledgeDocument): number {
    const age = ageDays(document.indexedAt ?? document.updatedAt, this.now())
    const freshness = Number.isFinite(age) ? 1 / (1 + age / 365) : 0
    const phrase = chunk.content.toLowerCase().includes(query.toLowerCase()) ? 1 : 0
    return clamp(score * 0.9 + freshness * 0.05 + phrase * 0.05)
  }

  private async emptyResult(
    query: RetrievalQuery,
    tenantId: string | undefined,
    strategy: RetrievalStrategy,
    topK: number,
    threshold: number,
    rerank: boolean,
    contradictions: string[],
    startedAt: number,
    denied = 0,
  ): Promise<RetrievalResult> {
    const principal = this.options.permissions.resolvePrincipal(query.principal, query.actor)
    const searchedAt = new Date(this.now()).toISOString()
    await this.options.audit?.record({
      action: "retrieval.execute",
      outcome: "success",
      resourceType: "retrieval",
      resourceId: sha256(query.query).slice(0, 24),
      actor: {tenantId, actorId: principal.principalId},
      context: {strategy, results: 0, citations: 0, denied, contradictions},
    })
    return {
      query: query.query,
      tenantId,
      collectionId: query.collectionId,
      strategy,
      topK,
      threshold,
      rerank,
      embeddingModel: this.options.embeddings.model,
      embeddingVersion: this.options.embeddings.version,
      results: [],
      citations: [],
      permissions: {
        principalId: principal.principalId,
        tenantId,
        filtered: denied,
        contradictions,
        denied,
      },
      tookMs: Math.max(0, this.now() - startedAt),
      searchedAt,
    }
  }

  private assertCapability(capability: "retrieval"): void {
    if (!this.config.capabilities.includes(capability)) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.CAPABILITY_DISABLED, {capability})
    }
  }
}

function matchesMetadata(metadata: Record<string, unknown> | undefined, filter: Record<string, unknown>): boolean {
  if (!metadata) return false
  for (const [key, value] of Object.entries(filter)) {
    if (metadata[key] !== value) return false
  }
  return true
}
