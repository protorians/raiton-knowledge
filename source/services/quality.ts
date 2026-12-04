import {randomUUID} from "node:crypto"
import type {
  KnowledgeAdapter,
  KnowledgeConfig,
  KnowledgeEventContext,
  KnowledgePrincipal,
  QualityInput,
  QualityMeasurement,
  QualityQuestionResult,
  ReferenceQuestion,
} from "../types.ts"
import {KNOWLEDGE_ERRORS, KnowledgeError} from "../errors.ts"
import {KnowledgeAuditService} from "./audit.ts"
import {CitationService} from "./citations.ts"
import {KnowledgeHookRegistry} from "./hooks.ts"
import {RetrievalService} from "./retrieval.ts"
import {clamp} from "./util.ts"

export interface QualityServiceOptions {
  retrieval: RetrievalService
  citations: CitationService
  audit?: KnowledgeAuditService
  hooks?: KnowledgeHookRegistry
  now?: () => number
  emit?: (name: string, payload: Record<string, unknown>, context?: KnowledgeEventContext) => Promise<void>
}

export class QualityService {
  private readonly now: () => number
  private readonly emit: NonNullable<QualityServiceOptions["emit"]>

  constructor(
    private readonly adapter: KnowledgeAdapter,
    private readonly config: KnowledgeConfig,
    private readonly options: QualityServiceOptions,
  ) {
    this.now = options.now ?? (() => Date.now())
    this.emit = options.emit ?? (async () => {})
  }

  /**
   * Measure recall, precision and citation validity on a reference question
   * set. A drift alert names the collection, embedding model and period.
   */
  async measure(input: QualityInput): Promise<QualityMeasurement> {
    this.assertCapability("freshness")
    if (!Array.isArray(input.questions) || input.questions.length === 0) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.QUALITY_INVALID, {field: "questions"})
    }
    for (const question of input.questions) {
      this.assertQuestion(question)
    }
    const principal: KnowledgePrincipal = input.principal ?? {
      principalId: input.actor?.actorId ?? "quality",
      tenantId: input.tenantId ?? input.actor?.tenantId,
      scopes: ["knowledge:read"],
    }
    const tenantId = input.tenantId ?? principal.tenantId
    const collectionId = input.collectionId ?? await this.defaultCollectionId(tenantId)
    const collection = collectionId ? await this.adapter.getCollection(collectionId) : null
    if (collectionId && !collection) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.COLLECTION_NOT_FOUND, {collectionId})
    }
    const startedAt = new Date(this.now()).toISOString()
    const details: QualityQuestionResult[] = []
    let recallTotal = 0
    let precisionTotal = 0
    let citationTotal = 0

    for (const question of input.questions) {
      const result = await this.options.retrieval.search({
        query: question.question,
        tenantId: question.tenantId ?? tenantId,
        collectionId: question.collectionId ?? collectionId,
        topK: question.topK ?? input.topK ?? this.config.retrieval.topK,
        threshold: input.threshold ?? this.config.retrieval.threshold,
        principal,
        actor: input.actor,
      })
      const expected = new Set<string>([
        ...(question.expectedDocumentIds ?? []).map(id => `doc:${id}`),
        ...(question.expectedChunkIds ?? []).map(id => `chunk:${id}`),
      ])
      let matched = 0
      for (const item of result.results) {
        if (expected.has(`doc:${item.documentId}`)) matched += 1
        if (expected.has(`chunk:${item.chunkId}`)) matched += 1
      }
      // A matched expectation is counted once, not once per returned passage.
      const matchedExpectations = new Set<string>()
      for (const item of result.results) {
        if (expected.has(`doc:${item.documentId}`)) matchedExpectations.add(`doc:${item.documentId}`)
        if (expected.has(`chunk:${item.chunkId}`)) matchedExpectations.add(`chunk:${item.chunkId}`)
      }
      const recall = expected.size > 0 ? clamp(matchedExpectations.size / expected.size) : 0
      const precision = result.results.length > 0 ? clamp(matchedExpectations.size / result.results.length) : 0
      let validCitations = 0
      for (const citation of result.citations) {
        const verification = await this.options.citations.verify(citation.id, principal, tenantId)
        if (verification.valid) validCitations += 1
      }
      const citationValidity = result.results.length > 0 ? clamp(validCitations / result.results.length) : 0
      recallTotal += recall
      precisionTotal += precision
      citationTotal += citationValidity
      details.push({
        questionId: question.id,
        recall: Math.round(recall * 10_000) / 10_000,
        precision: Math.round(precision * 10_000) / 10_000,
        citationValidity: Math.round(citationValidity * 10_000) / 10_000,
        returned: result.results.length,
        matched: matchedExpectations.size,
      })
    }

    const measuredAt = new Date(this.now()).toISOString()
    const recall = recallTotal / details.length
    const precision = precisionTotal / details.length
    const citationValidity = citationTotal / details.length
    const previous = (await this.adapter.listQuality({
      tenantId,
      collectionId,
      limit: 1,
    }))[0]
    const threshold = this.config.quality.recallThreshold
    const drift = recall < threshold
      || precision < this.config.quality.precisionThreshold
      || citationValidity < this.config.quality.citationValidityThreshold
      || Boolean(previous && previous.recall - recall > this.config.quality.driftDropThreshold)

    const measurement: QualityMeasurement = {
      id: randomUUID(),
      tenantId,
      collectionId: collectionId ?? "all",
      embeddingModel: collection?.embeddingModel ?? this.config.embeddings.model,
      embeddingVersion: collection?.embeddingVersion ?? this.config.embeddings.version,
      period: {from: startedAt, to: measuredAt},
      questions: details.length,
      recall: Math.round(recall * 10_000) / 10_000,
      precision: Math.round(precision * 10_000) / 10_000,
      citationValidity: Math.round(citationValidity * 10_000) / 10_000,
      drift,
      threshold,
      details,
      measuredAt,
    }
    await this.adapter.appendQuality(measurement)
    const context = {tenantId, actorId: principal.principalId, correlationId: input.actor?.correlationId}
    await this.options.audit?.record({
      action: "quality.measure",
      outcome: drift ? "failure" : "success",
      resourceType: "quality",
      resourceId: measurement.id,
      actor: context,
      context: {
        collectionId: measurement.collectionId,
        questions: measurement.questions,
        recall: measurement.recall,
        precision: measurement.precision,
        citationValidity: measurement.citationValidity,
        drift,
      },
    })
    await this.emit("KnowledgeQualityMeasured", {
      measurementId: measurement.id,
      collectionId: measurement.collectionId,
      embeddingModel: measurement.embeddingModel,
      recall: measurement.recall,
      precision: measurement.precision,
      citationValidity: measurement.citationValidity,
      drift,
    }, context)
    if (drift) {
      await this.emit("KnowledgeDriftDetected", {
        collectionId: measurement.collectionId,
        embeddingModel: measurement.embeddingModel,
        period: `${measurement.period.from}/${measurement.period.to}`,
        findings: 1,
        severity: "warning",
      }, context)
    }
    for (const hook of this.options.hooks?.list() ?? []) {
      await hook.quality?.(measurement)
    }
    return measurement
  }

  async list(filter: {tenantId?: string; collectionId?: string; since?: string; limit?: number} = {}): Promise<QualityMeasurement[]> {
    return this.adapter.listQuality(filter)
  }

  private async defaultCollectionId(tenantId?: string): Promise<string | undefined> {
    const collections = await this.adapter.listCollections({tenantId})
    return collections[0]?.id
  }

  private assertQuestion(question: ReferenceQuestion): void {
    if (!question?.id?.trim() || !question.question?.trim()) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.QUALITY_INVALID, {field: "question"})
    }
    const expected = (question.expectedDocumentIds?.length ?? 0) + (question.expectedChunkIds?.length ?? 0)
    if (expected === 0) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.QUALITY_INVALID, {
        field: "expectedDocumentIds/expectedChunkIds",
        questionId: question.id,
      })
    }
  }

  private assertCapability(capability: "freshness"): void {
    if (!this.config.capabilities.includes(capability)) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.CAPABILITY_DISABLED, {capability})
    }
  }
}
