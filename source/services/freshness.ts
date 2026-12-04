import type {
  DriftFinding,
  DriftReport,
  FreshnessReport,
  FreshnessSourceStatus,
  KnowledgeAdapter,
  KnowledgeActor,
  KnowledgeConfig,
  KnowledgeDocument,
  KnowledgeEventContext,
  Source,
} from "../types.ts"
import {KNOWLEDGE_ERRORS, KnowledgeError} from "../errors.ts"
import {KnowledgeAuditService} from "./audit.ts"
import {EmbeddingService} from "./embeddings.ts"
import {KnowledgeHookRegistry} from "./hooks.ts"
import {ageDays} from "./util.ts"

export interface FreshnessServiceOptions {
  embeddings: EmbeddingService
  audit?: KnowledgeAuditService
  hooks?: KnowledgeHookRegistry
  now?: () => number
  emit?: (name: string, payload: Record<string, unknown>, context?: KnowledgeEventContext) => Promise<void>
}

export class FreshnessService {
  private readonly now: () => number
  private readonly emit: NonNullable<FreshnessServiceOptions["emit"]>

  constructor(
    private readonly adapter: KnowledgeAdapter,
    private readonly config: KnowledgeConfig,
    private readonly options: FreshnessServiceOptions,
  ) {
    this.now = options.now ?? (() => Date.now())
    this.emit = options.emit ?? (async () => {})
  }

  async invalidateDocument(
    documentId: string,
    input: {reason: string; tenantId?: string; actor?: KnowledgeActor} = {reason: "manual"},
  ): Promise<KnowledgeDocument> {
    this.assertCapability("freshness")
    const document = await this.adapter.getDocument(documentId)
    if (!document) throw new KnowledgeError(KNOWLEDGE_ERRORS.DOCUMENT_NOT_FOUND, {documentId})
    this.assertTenant(document.tenantId, input.tenantId ?? input.actor?.tenantId)
    const timestamp = new Date(this.now()).toISOString()
    document.status = "invalidated"
    document.invalidatedAt = timestamp
    document.updatedAt = timestamp
    await this.adapter.updateDocument(document)

    const chunks = await this.adapter.listChunks({documentId: document.id, status: "active"})
    for (const chunk of chunks) {
      chunk.status = "invalidated"
      chunk.updatedAt = timestamp
      await this.adapter.updateChunk(chunk)
    }
    await this.options.embeddings.deleteDocumentEmbeddings(document.id, {
      tenantId: document.tenantId,
      actorId: input.actor?.actorId,
    })

    const context = {tenantId: document.tenantId, actorId: input.actor?.actorId, correlationId: input.actor?.correlationId}
    await this.options.audit?.record({
      action: "document.invalidate",
      outcome: "success",
      resourceType: "document",
      resourceId: document.id,
      actor: context,
      context: {reason: input.reason, chunks: chunks.length},
    })
    await this.emit("KnowledgeDocumentInvalidated", {
      documentId: document.id,
      sourceId: document.sourceId,
      reason: input.reason,
    }, context)
    for (const hook of this.options.hooks?.list() ?? []) {
      await hook.invalidate?.({
        documentId: document.id,
        sourceId: document.sourceId,
        reason: input.reason,
        tenantId: document.tenantId,
        actorId: input.actor?.actorId,
      })
    }
    return document
  }

  async invalidateSource(
    sourceId: string,
    input: {reason: string; tenantId?: string; actor?: KnowledgeActor} = {reason: "source-invalidated"},
  ): Promise<number> {
    const documents = await this.adapter.listDocuments({sourceId, tenantId: input.tenantId})
    let invalidated = 0
    for (const document of documents) {
      if (document.status === "invalidated") continue
      await this.invalidateDocument(document.id, input)
      invalidated += 1
    }
    return invalidated
  }

  /** Sources and documents whose TTL or sync lag make a reindex due. */
  async due(tenantId?: string): Promise<FreshnessReport> {
    this.assertCapability("freshness")
    const sources = await this.adapter.listSources(tenantId ? {tenantId} : {})
    const statuses: FreshnessSourceStatus[] = []
    let staleDocuments = 0
    let dueSources = 0
    for (const source of sources) {
      const thresholdDays = source.freshnessDays || this.config.freshness.ttlDays
      const lagHours = Number.isFinite(ageDays(source.lastSyncedAt, this.now()))
        ? Math.round(ageDays(source.lastSyncedAt, this.now()) * 24 * 100) / 100
        : -1
      const documents = await this.adapter.listDocuments({sourceId: source.id, tenantId: source.tenantId})
      const stale = documents.filter(document =>
        document.status === "indexed"
        && ageDays(document.indexedAt ?? document.updatedAt, this.now()) > thresholdDays,
      ).length
      staleDocuments += stale
      const due = lagHours < 0 || lagHours > thresholdDays * 24 || stale > 0 || source.status === "degraded"
      if (due) dueSources += 1
      statuses.push({
        sourceId: source.id,
        collectionId: source.collectionId,
        name: source.name,
        lastSyncedAt: source.lastSyncedAt,
        lagHours,
        due,
        staleDocuments: stale,
        command: `raiton knowledge reindex --source ${source.id}`,
      })
    }
    return {
      checkedAt: new Date(this.now()).toISOString(),
      ttlDays: this.config.freshness.ttlDays,
      sources: statuses,
      staleDocuments,
      dueSources,
      command: "raiton knowledge reindex",
    }
  }

  /**
   * Mark documents older than their TTL as stale. No data is deleted and no
   * reindex runs implicitly: the scheduler enqueues the explicit reindex job.
   */
  async sweep(tenantId?: string): Promise<{report: FreshnessReport; stale: KnowledgeDocument[]}> {
    this.assertCapability("freshness")
    const sources = await this.adapter.listSources(tenantId ? {tenantId} : {})
    const timestamp = new Date(this.now()).toISOString()
    const stale: KnowledgeDocument[] = []
    for (const source of sources) {
      const threshold = source.freshnessDays || this.config.freshness.ttlDays
      const documents = await this.adapter.listDocuments({
        sourceId: source.id,
        tenantId: source.tenantId,
        status: "indexed",
      })
      for (const document of documents) {
        if (ageDays(document.indexedAt ?? document.updatedAt, this.now()) <= threshold) continue
        document.status = "stale"
        document.updatedAt = timestamp
        await this.adapter.updateDocument(document)
        stale.push(document)
      }
    }
    const report = await this.due(tenantId)
    await this.options.audit?.record({
      action: "freshness.sweep",
      outcome: "success",
      resourceType: "freshness",
      resourceId: "sweep",
      actor: {tenantId},
      context: {stale: stale.length, dueSources: report.dueSources},
    })
    return {report, stale}
  }

  async reindexDue(tenantId?: string): Promise<{sourceIds: string[]; documentIds: string[]}> {
    const report = await this.due(tenantId)
    const sourceIds = report.sources.filter(source => source.due).map(source => source.sourceId)
    const stale = await this.adapter.listDocuments({tenantId, status: "stale"})
    const orphaned = await this.adapter.listDocuments({tenantId, status: "orphaned"})
    return {
      sourceIds,
      documentIds: [...new Set([...stale, ...orphaned].map(document => document.id))],
    }
  }

  /** Detect stale sources, embedding version drift, missing vectors and orphans. */
  async detectDrift(collectionId?: string, tenantId?: string): Promise<DriftReport> {
    this.assertCapability("freshness")
    const collections = await this.adapter.listCollections({tenantId, name: undefined})
    const targets = collectionId ? collections.filter(collection => collection.id === collectionId) : collections
    const findings: DriftFinding[] = []
    const timestamp = new Date(this.now()).toISOString()
    const period = timestamp.slice(0, 10)

    for (const collection of targets) {
      const documents = await this.adapter.listDocuments({tenantId: collection.tenantId, collectionId: collection.id})
      const sources = await this.adapter.listSources({tenantId: collection.tenantId, collectionId: collection.id})
      const embeddings = await this.adapter.listEmbeddings({tenantId: collection.tenantId, collectionId: collection.id})
      const collectionsByModel = new Map<string, number>()
      for (const embedding of embeddings) {
        if (embedding.model === this.config.embeddings.model && embedding.version === this.config.embeddings.version) continue
        collectionsByModel.set(`${embedding.model}@${embedding.version}`, (collectionsByModel.get(`${embedding.model}@${embedding.version}`) ?? 0) + 1)
      }
      for (const [version, count] of collectionsByModel) {
        findings.push(this.finding({
          collectionId: collection.id,
          tenantId: collection.tenantId,
          kind: "model-version",
          message: `${count} vecteur(s) utilisent ${version} alors que le modèle actif est ${this.config.embeddings.model}@${this.config.embeddings.version}.`,
          remediation: `raiton knowledge reindex --collection ${collection.id}`,
          timestamp,
        }))
      }

      let missing = 0
      for (const document of documents) {
        if (document.status === "orphaned") {
          findings.push(this.finding({
            collectionId: collection.id,
            tenantId: collection.tenantId,
            sourceId: document.sourceId,
            kind: "orphaned-document",
            message: `Le document ${document.externalId} est orphelin.`,
            remediation: "Appliquez la politique de rétention puis supprimez ou reconnectez la source.",
            timestamp,
          }))
          continue
        }
        if (document.status !== "indexed") continue
        const chunks = await this.adapter.listChunks({documentId: document.id, status: "active"})
        for (const chunk of chunks) {
          const embedding = await this.adapter.getEmbedding(chunk.id, this.config.embeddings.model, this.config.embeddings.version)
          if (!embedding) missing += 1
        }
      }
      if (missing > 0) {
        findings.push(this.finding({
          collectionId: collection.id,
          tenantId: collection.tenantId,
          kind: "missing-embedding",
          message: `${missing} passage(s) indexés n'ont pas d'embedding pour ${this.config.embeddings.model}@${this.config.embeddings.version}.`,
          remediation: `raiton knowledge reindex --collection ${collection.id}`,
          timestamp,
        }))
      }

      for (const source of sources) {
        const lag = ageDays(source.lastSyncedAt, this.now())
        if (!Number.isFinite(lag) || lag <= this.config.freshness.driftThresholdDays) continue
        findings.push(this.finding({
          collectionId: collection.id,
          tenantId: collection.tenantId,
          sourceId: source.id,
          kind: "stale-source",
          message: `La source ${source.name} n'a pas été synchronisée depuis ${Math.round(lag * 24)} h.`,
          remediation: `raiton knowledge ingest --source ${source.id}`,
          timestamp,
        }))
      }
    }

    if (findings.length > 0) {
      const severity = findings.some(finding => finding.severity === "critical") ? "critical" : "warning"
      await this.emit("KnowledgeDriftDetected", {
        collectionId: collectionId ?? (targets.map(collection => collection.id).join(",") || "all"),
        embeddingModel: this.config.embeddings.model,
        period,
        findings: findings.length,
        severity,
      }, {tenantId})
    }
    return {
      checkedAt: timestamp,
      collectionId,
      embeddingModel: this.config.embeddings.model,
      findings,
      drifted: findings.length > 0,
    }
  }

  private finding(input: {
    collectionId: string
    tenantId?: string
    sourceId?: string
    kind: DriftFinding["kind"]
    message: string
    remediation: string
    timestamp: string
  }): DriftFinding {
    return {
      id: `${input.kind}:${input.collectionId}:${input.sourceId ?? "collection"}`,
      tenantId: input.tenantId,
      collectionId: input.collectionId,
      sourceId: input.sourceId,
      embeddingModel: this.config.embeddings.model,
      kind: input.kind,
      severity: input.kind === "model-version" || input.kind === "missing-embedding" ? "critical" : "warning",
      message: input.message,
      remediation: input.remediation,
      detectedAt: input.timestamp,
    }
  }

  private assertCapability(capability: "freshness"): void {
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
