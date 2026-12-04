import "reflect-metadata"
import {afterEach, describe, expect, it} from "bun:test"
import fs from "node:fs"
import path from "node:path"
import {CommandBus, QueryBus} from "raiton/core"
import * as knowledge from "../source/index.ts"
import {
  ConnectSourceCommand,
  IngestCommand,
  KnowledgeHealthQuery,
  ListCollectionsQuery,
  SearchQuery,
} from "../source/cqrs/contracts.ts"
import "../source/cqrs/handlers.ts"
import {clean, doc, makeKernel, VACATION} from "./helpers.ts"

afterEach(() => clean())

describe("knowledge public surface", () => {
  it("exports contracts, adapter, services, decorators and persistence", () => {
    expect(knowledge.KnowledgeKernel).toBeDefined()
    expect(knowledge.KnowledgeRuntime).toBeDefined()
    expect(knowledge.MemoryKnowledgeAdapter).toBeDefined()
    expect(knowledge.KnowledgePlugin).toBeDefined()
    expect(knowledge.ConnectorService).toBeDefined()
    expect(knowledge.IngestionService).toBeDefined()
    expect(knowledge.ChunkingService).toBeDefined()
    expect(knowledge.EmbeddingService).toBeDefined()
    expect(knowledge.VectorStoreService).toBeDefined()
    expect(knowledge.RetrievalService).toBeDefined()
    expect(knowledge.CitationService).toBeDefined()
    expect(knowledge.PermissionService).toBeDefined()
    expect(knowledge.FreshnessService).toBeDefined()
    expect(knowledge.QualityService).toBeDefined()
    expect(knowledge.DeterministicEmbeddingProvider).toBeDefined()
    expect(knowledge.MemoryVectorStore).toBeDefined()
    expect(knowledge.SourceBound).toBeDefined()
    expect(knowledge.ClassifiedDocument).toBeDefined()
    expect(knowledge.Freshness).toBeDefined()
    expect(knowledge.RetrievalScoped).toBeDefined()
    expect(knowledge.KNOWLEDGE_ERRORS.RETRIEVAL_EMPTY_QUERY.code).toBe("KNOWLEDGE_RETRIEVAL_EMPTY_QUERY")
    expect(knowledge.CANONICAL_ENTITIES.length).toBe(11)
    expect(Object.values(knowledge.KNOWLEDGE_HTTP_CONTRACTS).every(contract => contract.scopes.length > 0)).toBe(true)
    expect(knowledge.VECTOR_STORE_DESCRIPTORS.map(item => item.provider)).toEqual([
      "memory",
      "pgvector",
      "qdrant",
      "weaviate",
      "pinecone",
    ])
    expect(knowledge.KNOWLEDGE_AGENT_TOOLS.map(tool => tool.name)).toEqual([
      "knowledge.search",
      "knowledge.ingest",
      "knowledge.collections",
      "knowledge.reindex",
    ])
  })

  it("collects decorator metadata without transforming values", () => {
    class Policy {
      @knowledge.SourceBound({kind: "file", collection: "handbook", freshnessDays: 14})
      path!: string

      @knowledge.ClassifiedDocument({level: "confidential", purpose: "support"})
      body!: string

      @knowledge.Freshness({ttlDays: 30, graceHours: 12, invalidateOnEvent: true})
      updatedAt!: string

      @knowledge.RetrievalScoped({collection: "handbook", strategy: "hybrid", topK: 5})
      query!: string

      name!: string
    }
    expect(knowledge.sourceBoundFields(Policy).path.kind).toBe("file")
    expect(knowledge.classifiedDocumentFields(Policy).body.level).toBe("confidential")
    expect(knowledge.freshnessFields(Policy).updatedAt.ttlDays).toBe(30)
    expect(knowledge.retrievalScopedFields(Policy).query.topK).toBe(5)
    expect(knowledge.retrievalScopedFields(Policy).name).toBeUndefined()
  })

  it("runs the same handlers through the Raiton CQRS buses", async () => {
    const {kernel} = makeKernel()
    kernel.connectors.register(new knowledge.MemoryConnector([doc("vacation", VACATION, {title: "Vacation policy"})]))

    const source: any = await CommandBus.current.execute(ConnectSourceCommand, {
      name: "handbook",
      kind: "memory",
    })
    expect(source.id).toBeString()

    const ingestion: any = await CommandBus.current.execute(IngestCommand, {sourceId: source.id})
    expect(ingestion.job.status).toBe("completed")
    expect(ingestion.indexed).toBe(1)

    const search: any = await QueryBus.current.execute(SearchQuery, {query: "paid vacation days", topK: 3})
    expect(search.results.length).toBeGreaterThan(0)
    expect(search.citations.length).toBe(search.results.length)

    const collections: any = await QueryBus.current.execute(ListCollectionsQuery, {})
    expect(collections).toHaveLength(1)
    expect(collections[0].name).toBe("default")

    const health: any = await QueryBus.current.execute(KnowledgeHealthQuery, {})
    expect(health.status).not.toBe("unhealthy")
    expect(health.counts.documents).toBe(1)
  })

  it("matches the versioned contract snapshot", () => {
    const snapshotPath = path.join(import.meta.dir, "__snapshots__", "contracts.snapshot.json")
    const expected = JSON.parse(fs.readFileSync(snapshotPath, "utf-8"))
    const http = Object.fromEntries(
      Object.entries(knowledge.KNOWLEDGE_HTTP_CONTRACTS).map(([key, value]) => [
        key,
        {method: value.method, path: value.path},
      ]),
    )
    const cqrs = Object.values(knowledge)
      .filter((value: any) =>
        value
        && typeof value === "object"
        && typeof value.name === "string"
        && (value.kind === "command" || value.kind === "query"))
      .map((value: any) => ({name: value.name, kind: value.kind, version: value.version}))
      .sort((left: any, right: any) => left.name.localeCompare(right.name))
    const events = Object.values(knowledge.KNOWLEDGE_EVENTS)
      .map((value: any) => ({name: value.name, version: value.version}))
      .sort((left: any, right: any) => left.name.localeCompare(right.name))
    const agents = knowledge.KNOWLEDGE_AGENT_TOOLS.map(tool => ({name: tool.name, scopes: tool.scopes}))
    const studio = knowledge.KNOWLEDGE_STUDIO_RESOURCES.map(resource => resource.name)
    expect({http, cqrs, events, agents, studio}).toEqual(expected)
  })
})
