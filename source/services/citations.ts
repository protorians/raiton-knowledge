import {randomUUID} from "node:crypto"
import type {
  Citation,
  CitationFilter,
  CitationInput,
  CitationVerification,
  KnowledgeAdapter,
  KnowledgeConfig,
  KnowledgeEventContext,
  KnowledgePrincipal,
} from "../types.ts"
import {KNOWLEDGE_ERRORS, KnowledgeError} from "../errors.ts"
import {KnowledgeAuditService} from "./audit.ts"
import {KnowledgeHookRegistry} from "./hooks.ts"
import {PermissionService} from "./permissions.ts"
import {ageDays, clamp} from "./util.ts"

export interface CitationServiceOptions {
  permissions: PermissionService
  audit?: KnowledgeAuditService
  hooks?: KnowledgeHookRegistry
  now?: () => number
  emit?: (name: string, payload: Record<string, unknown>, context?: KnowledgeEventContext) => Promise<void>
}

export class CitationService {
  private readonly now: () => number
  private readonly emit: NonNullable<CitationServiceOptions["emit"]>

  constructor(
    private readonly adapter: KnowledgeAdapter,
    private readonly config: KnowledgeConfig,
    private readonly options: CitationServiceOptions,
  ) {
    this.now = options.now ?? (() => Date.now())
    this.emit = options.emit ?? (async () => {})
  }

  /**
   * Build a verifiable citation. The source and document are reloaded and the
   * principal ACL is re-evaluated at citation time: an inaccessible or stale
   * source is refused instead of cited.
   */
  async build(input: CitationInput): Promise<Citation> {
    this.assertCapability("citations")
    const chunks = await this.adapter.getChunk(input.chunk.id)
    const document = await this.adapter.getDocument(input.document.id)
    const source = await this.adapter.getSource(input.source.id)
    if (!chunks || !document || !source) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.CITATION_INACCESSIBLE, {reason: "missing-source"})
    }
    if (chunks.status !== "active" || document.status !== "indexed") {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.CITATION_INACCESSIBLE, {
        reason: "not-indexed",
        documentId: document.id,
        status: document.status,
      })
    }
    const tenantId = input.tenantId ?? input.principal?.tenantId ?? document.tenantId
    this.options.permissions.assertTenant(document.tenantId, tenantId)
    const accessible = await this.options.permissions.canAccess(
      {...document, sourceId: source.id, collectionId: document.collectionId},
      input.principal,
      tenantId,
    )
    if (!accessible) {
      await this.options.permissions.auditDenied({
        principal: input.principal,
        tenantId,
        action: "citation.build",
        resourceType: "document",
        resourceId: document.id,
        reason: "citation-inaccessible",
      })
      throw new KnowledgeError(KNOWLEDGE_ERRORS.CITATION_INACCESSIBLE, {documentId: document.id})
    }

    const confidence = clamp(input.score)
    if (confidence < this.config.citations.minConfidence) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.CITATION_INVALID, {
        field: "confidence",
        value: confidence,
        min: this.config.citations.minConfidence,
      })
    }
    const age = ageDays(document.indexedAt ?? document.updatedAt, this.now())
    const stale = age > (source.freshnessDays || this.config.freshness.ttlDays)
    const maxSnippet = this.config.citations.maxSnippetLength
    const snippet = chunks.content.length > maxSnippet
      ? `${chunks.content.slice(0, maxSnippet).trimEnd()}…`
      : chunks.content
    const citation: Citation = {
      id: randomUUID(),
      tenantId: document.tenantId,
      chunkId: chunks.id,
      documentId: document.id,
      sourceId: source.id,
      collectionId: document.collectionId,
      sourceName: source.name,
      documentTitle: document.title,
      documentVersion: document.version,
      chunkIndex: chunks.index,
      snippet,
      uri: source.uri ?? document.provenance.uri,
      freshness: {
        indexedAt: document.indexedAt,
        ageDays: Number.isFinite(age) ? Math.round(age * 100) / 100 : -1,
        stale,
        status: document.status,
      },
      confidence: Math.round(confidence * 10_000) / 10_000,
      embeddingModel: chunks.embeddingModel,
      embeddingVersion: chunks.embeddingVersion,
      createdAt: new Date(this.now()).toISOString(),
    }
    await this.adapter.appendCitation(citation)
    const context = {tenantId: document.tenantId, actorId: input.principal?.principalId}
    await this.options.audit?.record({
      action: "citation.build",
      outcome: "success",
      resourceType: "citation",
      resourceId: citation.id,
      actor: context,
      context: {documentId: document.id, sourceId: source.id, chunkId: chunks.id, confidence: citation.confidence},
    })
    await this.emit("KnowledgeCitationBuilt", {
      citationId: citation.id,
      documentId: document.id,
      sourceId: source.id,
      chunkId: chunks.id,
      confidence: citation.confidence,
    }, context)
    for (const hook of this.options.hooks?.list() ?? []) {
      await hook.cite?.({citation, tenantId: document.tenantId, actorId: input.principal?.principalId})
    }
    return citation
  }

  async get(id: string, tenantId?: string): Promise<Citation> {
    const citation = await this.adapter.getCitation(id)
    if (!citation) throw new KnowledgeError(KNOWLEDGE_ERRORS.CITATION_INVALID, {citationId: id})
    this.options.permissions.assertTenant(citation.tenantId, tenantId)
    return citation
  }

  async list(filter: CitationFilter = {}): Promise<Citation[]> {
    return this.adapter.listCitations(filter)
  }

  async verify(id: string, principal?: KnowledgePrincipal, tenantId?: string): Promise<CitationVerification> {
    const citation = await this.adapter.getCitation(id)
    if (!citation) return {valid: false, reason: "not-found"}
    const document = await this.adapter.getDocument(citation.documentId)
    if (!document) return {valid: false, reason: "document-missing", citation}
    if (document.status !== "indexed") return {valid: false, reason: `document-${document.status}`, citation}
    const effectiveTenant = tenantId ?? principal?.tenantId ?? document.tenantId
    if (!this.options.permissions.tenantAllowed(document.tenantId, effectiveTenant)) {
      return {valid: false, reason: "tenant-forbidden", citation}
    }
    const accessible = await this.options.permissions.canAccess(document, principal, effectiveTenant)
    if (!accessible) return {valid: false, reason: "source-inaccessible", citation}
    return {valid: true, citation}
  }

  private assertCapability(capability: "citations"): void {
    if (!this.config.capabilities.includes(capability)) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.CAPABILITY_DISABLED, {capability})
    }
  }
}
