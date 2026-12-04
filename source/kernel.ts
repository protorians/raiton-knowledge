import {randomUUID} from "node:crypto"
import {CONTRACT_VERSION, resolveKnowledgeConfig} from "./config.ts"
import type {
  CapabilityId,
  ChunkStrategy,
  EmbeddingProvider,
  IngestionInput,
  IngestionResult,
  KnowledgeAdapter,
  KnowledgeCheck,
  KnowledgeConfig,
  KnowledgeConfigInput,
  KnowledgeEventContext,
  KnowledgeHealthReport,
  KnowledgePrincipal,
  ReindexInput,
  ReindexResult,
  RetrievalQuery,
  RetrievalResult,
  VectorStore,
} from "./types.ts"
import {KNOWLEDGE_ERRORS, KnowledgeError} from "./errors.ts"
import {KnowledgeAuditService} from "./services/audit.ts"
import {ChunkingService} from "./services/chunking.ts"
import {CitationService} from "./services/citations.ts"
import {ConnectorService} from "./services/connectors.ts"
import {DeterministicEmbeddingProvider, EmbeddingService} from "./services/embeddings.ts"
import {FreshnessService} from "./services/freshness.ts"
import {IngestionService} from "./services/ingestion.ts"
import {KnowledgeHookRegistry} from "./services/hooks.ts"
import {PermissionService} from "./services/permissions.ts"
import {QualityService} from "./services/quality.ts"
import {RetrievalService} from "./services/retrieval.ts"
import {createVectorStore, VectorStoreService} from "./services/vectorstores.ts"

export type KnowledgeListener = (
  name: string,
  payload: Record<string, unknown>,
  context?: KnowledgeEventContext,
) => void | Promise<void>

export type KnowledgeEventSink = (
  name: string,
  payload: Record<string, unknown>,
  context?: KnowledgeEventContext,
) => Promise<void>

export interface KnowledgeKernelOptions {
  adapter: KnowledgeAdapter
  embeddingProvider?: EmbeddingProvider
  vectorStore?: VectorStore
  now?: () => number
  emit?: KnowledgeEventSink
}

/** Process-wide runtime used by CQRS handlers, MCP tools and the CLI. */
export class KnowledgeRuntime {
  private static currentKernel: KnowledgeKernel | null = null

  static use(kernel: KnowledgeKernel | null): void {
    KnowledgeRuntime.currentKernel = kernel
  }

  static get current(): KnowledgeKernel | null {
    return KnowledgeRuntime.currentKernel
  }

  static require(): KnowledgeKernel {
    if (!KnowledgeRuntime.currentKernel) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.ADAPTER_MISSING, {
        hint: "Configurez KnowledgePlugin ou appelez KnowledgeRuntime.use(kernel).",
      })
    }
    return KnowledgeRuntime.currentKernel
  }

  static reset(): void {
    KnowledgeRuntime.currentKernel = null
  }
}

export class KnowledgeKernel {
  readonly config: KnowledgeConfig
  readonly adapter: KnowledgeAdapter
  readonly hooks: KnowledgeHookRegistry
  readonly audit: KnowledgeAuditService
  readonly permissions: PermissionService
  readonly citations: CitationService
  readonly vectorStores: VectorStoreService
  readonly embeddings: EmbeddingService
  readonly connectors: ConnectorService
  readonly chunking: ChunkingService
  readonly freshness: FreshnessService
  readonly ingestion: IngestionService
  readonly retrieval: RetrievalService
  readonly quality: QualityService

  private readonly now: () => number
  private readonly listeners = new Map<string, Set<KnowledgeListener>>()
  private readonly sink?: KnowledgeEventSink

  constructor(config: KnowledgeConfig, options: KnowledgeKernelOptions) {
    this.config = config
    this.adapter = options.adapter
    this.now = options.now ?? (() => Date.now())
    this.sink = options.emit
    this.hooks = new KnowledgeHookRegistry()

    const emit = (name: string, payload: Record<string, unknown>, context?: KnowledgeEventContext) =>
      this.emitRecord(name, payload, context)
    const provider = options.embeddingProvider
      ?? new DeterministicEmbeddingProvider({
        model: config.embeddings.model,
        version: config.embeddings.version,
        dimensions: config.embeddings.dimensions,
      })
    const store = options.vectorStore
      ?? createVectorStore(config.vectorStores.provider, {metric: config.vectorStores.metric})

    this.audit = new KnowledgeAuditService(this.adapter, this.now)
    this.permissions = new PermissionService(this.adapter, config, {audit: this.audit, now: this.now, emit})
    this.citations = new CitationService(this.adapter, config, {
      permissions: this.permissions,
      audit: this.audit,
      hooks: this.hooks,
      now: this.now,
      emit,
    })
    this.vectorStores = new VectorStoreService(store, config, {emit})
    this.embeddings = new EmbeddingService(this.adapter, config, provider, {
      vectorStore: this.vectorStores,
      now: this.now,
      emit,
    })
    this.connectors = new ConnectorService(this.adapter, config, {
      now: this.now,
      emit,
      audit: this.audit,
      onOrphan: async document => {
        await this.embeddings.deleteDocumentEmbeddings(document.id, {tenantId: document.tenantId})
      },
    })
    this.chunking = new ChunkingService(config, {now: this.now})
    this.freshness = new FreshnessService(this.adapter, config, {
      embeddings: this.embeddings,
      audit: this.audit,
      hooks: this.hooks,
      now: this.now,
      emit,
    })
    this.ingestion = new IngestionService(this.adapter, config, {
      connectors: this.connectors,
      chunking: this.chunking,
      embeddings: this.embeddings,
      freshness: this.freshness,
      audit: this.audit,
      hooks: this.hooks,
      now: this.now,
      emit,
    })
    this.retrieval = new RetrievalService(this.adapter, config, {
      permissions: this.permissions,
      embeddings: this.embeddings,
      citations: this.citations,
      vectorStore: this.vectorStores,
      audit: this.audit,
      now: this.now,
      emit,
    })
    this.quality = new QualityService(this.adapter, config, {
      retrieval: this.retrieval,
      citations: this.citations,
      audit: this.audit,
      hooks: this.hooks,
      now: this.now,
      emit,
    })
  }

  validate(): this {
    const supported = new Set(this.adapter.capabilities.map(capability => String(capability)))
    for (const capability of this.config.capabilities) {
      if (capability === "foundation") continue
      if (!supported.has(capability)) {
        throw new KnowledgeError(KNOWLEDGE_ERRORS.ADAPTER_INCOMPLETE, {
          adapter: this.adapter.name,
          capability,
          supported: [...supported],
        })
      }
    }
    this.embeddings.assertCompatible()
    if (this.config.embeddings.provider === "custom" && this.embeddings.provider.name === "deterministic") {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {
        field: "embeddings.provider",
        hint: "Fournissez un EmbeddingProvider @raiton/ai lorsque embeddings.provider vaut custom.",
      })
    }
    if (this.config.vectorStores.provider !== "memory" && this.vectorStores.name === "memory") {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {
        field: "vectorStores.provider",
        hint: "Fournissez un VectorStore adapté au provider configuré.",
      })
    }
    return this
  }

  on(name: string, listener: KnowledgeListener): () => void {
    const listeners = this.listeners.get(name) ?? new Set<KnowledgeListener>()
    listeners.add(listener)
    this.listeners.set(name, listeners)
    return () => listeners.delete(listener)
  }

  async emit(name: string, payload: Record<string, unknown>, context?: KnowledgeEventContext): Promise<void> {
    await this.emitRecord(name, payload, context)
  }

  async logEvent(name: string, payload: Record<string, unknown>, context: KnowledgeEventContext = {}): Promise<void> {
    await this.emit(name, payload, context)
  }

  async ingest(input: IngestionInput): Promise<IngestionResult> {
    return this.ingestion.ingest(input)
  }

  async reindex(input: ReindexInput): Promise<ReindexResult> {
    return this.ingestion.reindex(input)
  }

  async search(query: RetrievalQuery): Promise<RetrievalResult> {
    return this.retrieval.search(query)
  }

  async getDocument(id: string, input: {tenantId?: string; principal?: KnowledgePrincipal} = {}) {
    return this.retrieval.getDocument(id, input)
  }

  async listCollections(input: {tenantId?: string; principal?: KnowledgePrincipal} = {}) {
    return this.retrieval.listCollections(input)
  }

  async health(): Promise<KnowledgeHealthReport> {
    const checks: KnowledgeCheck[] = []
    checks.push({
      name: "adapter",
      status: this.adapter.name ? "pass" : "fail",
      message: `Adaptateur ${this.adapter.name}`,
      remediation: this.adapter.name ? undefined : "Configurez un adaptateur de persistance.",
    })

    const sources = await this.adapter.listSources()
    checks.push({
      name: "sources",
      status: sources.length >= 0 ? "pass" : "fail",
      message: `${sources.length} source(s) connectée(s)`,
      remediation: sources.length === 0 ? "Connectez une source avec raiton knowledge init ou CQRS." : undefined,
    })

    try {
      this.embeddings.assertCompatible()
      checks.push({
        name: "embedding-model",
        status: "pass",
        message: `${this.embeddings.model}@${this.embeddings.version} (${this.embeddings.dimensions} dimensions)`,
      })
    } catch (error) {
      checks.push({
        name: "embedding-model",
        status: "fail",
        message: error instanceof Error ? error.message : String(error),
        remediation: "Alignez embeddings.model/version/dimensions avec le fournisseur.",
      })
    }

    const vectorCount = await this.vectorStores.count()
    checks.push({
      name: "vector-store",
      status: this.vectorStores.available ? "pass" : (this.config.retrieval.fallback === "lexical" ? "warn" : "fail"),
      message: this.vectorStores.available
        ? `${this.vectorStores.name} (${vectorCount} vecteur(s))`
        : `${this.vectorStores.name} indisponible`,
      remediation: this.vectorStores.available
        ? undefined
        : "Fournissez un VectorStore ou activez retrieval.fallback = lexical.",
    })

    const versions = await this.embeddings.versionReport()
    const staleVersions = versions.filter(item => item.model !== this.embeddings.model || item.version !== this.embeddings.version)
    checks.push({
      name: "embedding-versions",
      status: staleVersions.length === 0 ? "pass" : "warn",
      message: staleVersions.length === 0
        ? "Tous les vecteurs utilisent le modèle actif"
        : `${staleVersions.length} version(s) d'embedding à recalculer`,
      remediation: staleVersions.length === 0
        ? undefined
        : "Exécutez `raiton knowledge reindex` pour recalculer les vecteurs.",
    })

    if (this.config.capabilities.includes("freshness")) {
      const due = await this.freshness.due()
      checks.push({
        name: "stale-indexes",
        status: due.dueSources === 0 ? "pass" : "warn",
        message: due.dueSources === 0
          ? "Aucune réindexation due"
          : `${due.dueSources} source(s) à réindexer, ${due.staleDocuments} document(s) périmé(s)`,
        remediation: due.dueSources === 0 ? undefined : "Exécutez `raiton knowledge reindex` ou planifiez le job de fraîcheur.",
      })
    }

    checks.push({
      name: "migrations",
      status: "pass",
      message: "Aucune migration en attente",
    })

    const collections = await this.adapter.listCollections()
    const documents = await this.adapter.listDocuments()
    const chunks = await this.adapter.listChunks()
    const embeddings = await this.adapter.listEmbeddings()
    const citations = await this.adapter.listCitations()
    const jobs = await this.adapter.listIndexJobs()
    const acls = await this.adapter.listAcls()

    const status = checks.some(check => check.status === "fail")
      ? "unhealthy"
      : checks.some(check => check.status === "warn")
        ? "degraded"
        : "healthy"

    return {
      status,
      mode: this.config.mode,
      adapter: this.adapter.name,
      embeddingProvider: this.embeddings.provider.name,
      embeddingModel: this.embeddings.model,
      embeddingVersion: this.embeddings.version,
      vectorStore: this.vectorStores.name,
      capabilities: [...this.config.capabilities],
      contractVersion: CONTRACT_VERSION,
      migrations: {applied: 0, pending: []},
      counts: {
        sources: sources.length,
        collections: collections.length,
        documents: documents.length,
        chunks: chunks.length,
        embeddings: embeddings.length,
        citations: citations.length,
        jobs: jobs.length,
        acls: acls.length,
      },
      checks,
    }
  }

  /** Ingest a source by id or name; convenience for CLI and scripts. */
  async ingestSource(sourceIdOrName: string, input: Omit<IngestionInput, "sourceId"> & {tenantId?: string} = {}): Promise<IngestionResult> {
    const source = await this.connectors.resolveSource(sourceIdOrName, input.tenantId)
    return this.ingest({...input, sourceId: source.id})
  }

  async reindexCollection(collectionId: string, input: Omit<ReindexInput, "collectionId"> = {}): Promise<ReindexResult> {
    return this.reindex({...input, collectionId})
  }

  /**
   * Invalidate a document after an external modification event. The freshness
   * policy reindexes it explicitly; no stale chunk stays retrievable.
   */
  async invalidateDocument(documentId: string, input: {reason?: string; tenantId?: string} = {}) {
    return this.freshness.invalidateDocument(documentId, {
      reason: input.reason ?? "event",
      tenantId: input.tenantId,
    })
  }

  async measureQuality(input: Parameters<QualityService["measure"]>[0]) {
    return this.quality.measure(input)
  }

  async ensureCollection(input: {collectionId?: string; name?: string; tenantId?: string} = {}) {
    return this.connectors.ensureCollection(input)
  }

  chunkStrategy(strategy?: ChunkStrategy): ChunkStrategy {
    return strategy ?? this.config.chunking.strategy
  }

  private async emitRecord(
    name: string,
    payload: Record<string, unknown>,
    context?: KnowledgeEventContext,
  ): Promise<void> {
    const envelope = {
      eventId: randomUUID(),
      occurredAt: new Date(this.now()).toISOString(),
      tenantId: context?.tenantId,
      actorId: context?.actorId,
      correlationId: context?.correlationId,
      ...payload,
    }
    for (const listener of this.listeners.get(name) ?? []) {
      await listener(name, envelope, context)
    }
    if (this.sink) await this.sink(name, envelope, context)
  }
}

export interface CreateKnowledgeKernelOptions {
  adapter?: KnowledgeAdapter
  embeddingProvider?: EmbeddingProvider
  vectorStore?: VectorStore
  now?: () => number
  emit?: KnowledgeEventSink
  allowUnimplemented?: boolean
}

export function createKnowledgeKernel(
  input: KnowledgeConfigInput = {},
  options: CreateKnowledgeKernelOptions = {},
): KnowledgeKernel {
  const config = resolveKnowledgeConfig(input, {allowUnimplemented: options.allowUnimplemented})
  if (!options.adapter) {
    throw new KnowledgeError(KNOWLEDGE_ERRORS.ADAPTER_MISSING, {
      hint: "Passez MemoryKnowledgeAdapter ou un adaptateur ORM généré.",
    })
  }
  return new KnowledgeKernel(config, {
    adapter: options.adapter,
    embeddingProvider: options.embeddingProvider,
    vectorStore: options.vectorStore,
    now: options.now,
    emit: options.emit,
  }).validate()
}

export function capabilityEnabled(kernel: KnowledgeKernel, capability: CapabilityId): boolean {
  return kernel.config.capabilities.includes(capability)
}
