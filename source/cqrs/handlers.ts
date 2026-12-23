import {CommandHandler, QueryHandler} from "raiton/cqrs"
import {Hookable} from "raiton/framework"
import {KnowledgeRuntime} from "../kernel.ts"
import type {
  ChunkStrategy,
  KnowledgeActor,
  KnowledgePrincipal,
  RetrievalFallback,
  RetrievalStrategy,
  SourceKind,
} from "../types.ts"
import * as C from "./contracts.ts"

function kernel() {
  return KnowledgeRuntime.require()
}

function actorOf(payload: Record<string, any>): KnowledgeActor {
  return {
    actorId: payload.actorId,
    tenantId: payload.tenantId,
    organizationId: payload.organizationId,
    correlationId: payload.correlationId,
  }
}

function principalOf(payload: Record<string, any>): KnowledgePrincipal {
  if (payload.principal && typeof payload.principal === "object") {
    return {
      ...payload.principal,
      tenantId: payload.principal.tenantId ?? payload.tenantId,
      principalId: payload.principal.principalId ?? payload.actorId,
    }
  }
  return {
    principalId: payload.actorId,
    tenantId: payload.tenantId,
    organizationId: payload.organizationId,
  }
}

// Sources -------------------------------------------------------------------

@Hookable()
@CommandHandler(C.ConnectSourceCommand)
export class ConnectSourceHandler {
  async handle(message: any) {
    return kernel().connectors.connectSource({
      name: message.payload.name,
      kind: message.payload.kind as SourceKind | undefined,
      collectionId: message.payload.collectionId,
      collection: message.payload.collection,
      uri: message.payload.uri,
      config: message.payload.config,
      acl: message.payload.acl,
      freshnessDays: message.payload.freshnessDays,
      metadata: message.payload.metadata,
      tenantId: message.payload.tenantId,
      actor: actorOf(message.payload),
    })
  }
}

@Hookable()
@CommandHandler(C.DeleteSourceCommand)
export class DeleteSourceHandler {
  async handle(message: any) {
    return kernel().connectors.deleteSource(message.payload.sourceId, {
      tenantId: message.payload.tenantId,
      actor: actorOf(message.payload),
    })
  }
}

@Hookable()
@QueryHandler(C.ListSourcesQuery)
export class ListSourcesHandler {
  async handle(message: any) {
    return kernel().connectors.listSources({
      tenantId: message.payload.tenantId,
      collectionId: message.payload.collectionId,
      kind: message.payload.kind as SourceKind | undefined,
      status: message.payload.status,
    })
  }
}

@Hookable()
@CommandHandler(C.ResyncSourceCommand)
export class ResyncSourceHandler {
  async handle(message: any) {
    return kernel().connectors.resync(message.payload.sourceId, {
      tenantId: message.payload.tenantId,
      actor: actorOf(message.payload),
    })
  }
}

// Ingestion -----------------------------------------------------------------

@Hookable()
@CommandHandler(C.IngestCommand)
export class IngestHandler {
  async handle(message: any) {
    return kernel().ingestion.ingest({
      sourceId: message.payload.sourceId,
      tenantId: message.payload.tenantId,
      force: message.payload.force,
      pipelineVersion: message.payload.pipelineVersion,
      strategy: message.payload.strategy as ChunkStrategy | undefined,
      actor: actorOf(message.payload),
    })
  }
}

@Hookable()
@QueryHandler(C.ListJobsQuery)
export class ListJobsHandler {
  async handle(message: any) {
    return kernel().adapter.listIndexJobs({
      tenantId: message.payload.tenantId,
      sourceId: message.payload.sourceId,
      collectionId: message.payload.collectionId,
      status: message.payload.status,
      kind: message.payload.kind,
    })
  }
}

// Retrieval and citations ---------------------------------------------------

@Hookable()
@QueryHandler(C.SearchQuery)
export class SearchHandler {
  async handle(message: any) {
    return kernel().retrieval.search({
      query: message.payload.query,
      tenantId: message.payload.tenantId,
      collectionId: message.payload.collectionId,
      topK: message.payload.topK,
      threshold: message.payload.threshold,
      strategy: message.payload.strategy as RetrievalStrategy | undefined,
      rerank: message.payload.rerank,
      filters: message.payload.filters,
      clientFilters: message.payload.clientFilters,
      principal: principalOf(message.payload),
      actor: actorOf(message.payload),
    })
  }
}

@Hookable()
@QueryHandler(C.GetDocumentQuery)
export class GetDocumentHandler {
  async handle(message: any) {
    return kernel().retrieval.getDocument(message.payload.documentId, {
      tenantId: message.payload.tenantId,
      principal: principalOf(message.payload),
    })
  }
}

@Hookable()
@QueryHandler(C.ListDocumentsQuery)
export class ListDocumentsHandler {
  async handle(message: any) {
    return kernel().retrieval.listDocuments({
      tenantId: message.payload.tenantId,
      collectionId: message.payload.collectionId,
      principal: principalOf(message.payload),
    })
  }
}

@Hookable()
@QueryHandler(C.ListCollectionsQuery)
export class ListCollectionsHandler {
  async handle(message: any) {
    return kernel().retrieval.listCollections({
      tenantId: message.payload.tenantId,
      principal: principalOf(message.payload),
    })
  }
}

@Hookable()
@QueryHandler(C.ListCitationsQuery)
export class ListCitationsHandler {
  async handle(message: any) {
    return kernel().citations.list({
      tenantId: message.payload.tenantId,
      documentId: message.payload.documentId,
      sourceId: message.payload.sourceId,
      collectionId: message.payload.collectionId,
    })
  }
}

@Hookable()
@QueryHandler(C.VerifyCitationQuery)
export class VerifyCitationHandler {
  async handle(message: any) {
    return kernel().citations.verify(
      message.payload.citationId,
      principalOf(message.payload),
      message.payload.tenantId,
    )
  }
}

// Freshness and reindex -----------------------------------------------------

@Hookable()
@CommandHandler(C.InvalidateDocumentCommand)
export class InvalidateDocumentHandler {
  async handle(message: any) {
    return kernel().freshness.invalidateDocument(message.payload.documentId, {
      reason: message.payload.reason ?? "event",
      tenantId: message.payload.tenantId,
      actor: actorOf(message.payload),
    })
  }
}

@Hookable()
@CommandHandler(C.ReindexCommand)
export class ReindexHandler {
  async handle(message: any) {
    return kernel().ingestion.reindex({
      sourceId: message.payload.sourceId,
      documentId: message.payload.documentId,
      collectionId: message.payload.collectionId,
      tenantId: message.payload.tenantId,
      reason: message.payload.reason,
      actor: actorOf(message.payload),
    })
  }
}

@Hookable()
@QueryHandler(C.FreshnessQuery)
export class FreshnessHandler {
  async handle(message: any) {
    return kernel().freshness.due(message.payload.tenantId)
  }
}

@Hookable()
@QueryHandler(C.DriftQuery)
export class DriftHandler {
  async handle(message: any) {
    return kernel().freshness.detectDrift(message.payload.collectionId, message.payload.tenantId)
  }
}

// Quality and health --------------------------------------------------------

@Hookable()
@CommandHandler(C.MeasureQualityCommand)
export class MeasureQualityHandler {
  async handle(message: any) {
    return kernel().quality.measure({
      questions: message.payload.questions,
      collectionId: message.payload.collectionId,
      tenantId: message.payload.tenantId,
      topK: message.payload.topK,
      threshold: message.payload.threshold,
      principal: principalOf(message.payload),
      actor: actorOf(message.payload),
    })
  }
}

@Hookable()
@QueryHandler(C.ListQualityQuery)
export class ListQualityHandler {
  async handle(message: any) {
    return kernel().quality.list({
      tenantId: message.payload.tenantId,
      collectionId: message.payload.collectionId,
      limit: message.payload.limit,
    })
  }
}

@Hookable()
@QueryHandler(C.KnowledgeHealthQuery)
export class KnowledgeHealthHandler {
  async handle() {
    return kernel().health()
  }
}
