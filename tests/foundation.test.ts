import "reflect-metadata"
import {afterEach, describe, expect, it} from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  CAPABILITIES,
  CAPABILITY_DEFINITIONS,
  DEFAULT_KNOWLEDGE_CONFIG,
  IMPLEMENTED_CAPABILITIES,
  MemoryKnowledgeAdapter,
  loadProjectConfig,
  resolveKnowledgeConfig,
  writeProjectConfig,
} from "../source/index.ts"
import {KNOWLEDGE_ERRORS, KnowledgeError} from "../source/errors.ts"
import {clean, config, makeKernel} from "./helpers.ts"

const directories: string[] = []

function workdir(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "raiton-knowledge-foundation-"))
  directories.push(directory)
  return directory
}

afterEach(() => {
  clean()
  for (const directory of directories.splice(0)) {
    fs.rmSync(directory, {recursive: true, force: true})
  }
})

describe("knowledge foundation", () => {
  it("resolves safe defaults and all implemented capabilities", () => {
    const resolved = resolveKnowledgeConfig({})
    expect(resolved.mode).toBe("single")
    expect(resolved.capabilities).toEqual([...IMPLEMENTED_CAPABILITIES])
    expect(resolved.connectors.defaultKind).toBe("file")
    expect(resolved.ingestion.pipelineVersion).toBe("1.0.0")
    expect(resolved.chunking.strategy).toBe("fixed")
    expect(resolved.chunking.chunkSize).toBe(800)
    expect(resolved.chunking.overlap).toBe(100)
    expect(resolved.embeddings.model).toBe("raiton-hash")
    expect(resolved.embeddings.dimensions).toBe(64)
    expect(resolved.vectorStores.provider).toBe("memory")
    expect(resolved.retrieval.topK).toBe(5)
    expect(resolved.retrieval.strategy).toBe("hybrid")
    expect(resolved.permissions.aclMode).toBe("source")
    expect(resolved.freshness.ttlDays).toBe(30)
    expect(DEFAULT_KNOWLEDGE_CONFIG.persistence.dialect).toBe("postgres")
    expect(CAPABILITIES.length).toBe(10)
  })

  it("normalizes codes and aliases and pulls dependencies in", () => {
    const resolved = resolveKnowledgeConfig({capabilities: ["002", "search"]})
    expect(resolved.capabilities).toEqual([
      "foundation",
      "connectors",
      "ingestion",
      "embeddings",
      "vector-stores",
      "retrieval",
    ])
    const chunky = resolveKnowledgeConfig({capabilities: ["chunking"]})
    expect(chunky.capabilities).toEqual(["foundation", "connectors", "ingestion", "chunking"])
  })

  it("rejects unknown capabilities and failed range validation", () => {
    expect(() => resolveKnowledgeConfig({capabilities: ["nope"]})).toThrow(KnowledgeError)
    try {
      resolveKnowledgeConfig({capabilities: ["nope"]})
    } catch (error) {
      expect((error as KnowledgeError).code).toBe(KNOWLEDGE_ERRORS.CAPABILITY_UNKNOWN.code)
    }
    expect(() => resolveKnowledgeConfig({embeddings: {dimensions: 4}})).toThrow(KnowledgeError)
    expect(() => resolveKnowledgeConfig({embeddings: {model: ""}})).toThrow(KnowledgeError)
    expect(() => resolveKnowledgeConfig({chunking: {chunkSize: 16}})).toThrow(KnowledgeError)
    expect(() => resolveKnowledgeConfig({chunking: {chunkSize: 100, overlap: 100}})).toThrow(KnowledgeError)
    expect(() => resolveKnowledgeConfig({retrieval: {topK: 0}})).toThrow(KnowledgeError)
    expect(() => resolveKnowledgeConfig({retrieval: {topK: 100, maxTopK: 10}})).toThrow(KnowledgeError)
    expect(() => resolveKnowledgeConfig({retrieval: {threshold: 2}})).toThrow(KnowledgeError)
    expect(() => resolveKnowledgeConfig({retrieval: {lexicalWeight: 0, vectorWeight: 0}})).toThrow(KnowledgeError)
    expect(() => resolveKnowledgeConfig({vectorStores: {provider: "faiss" as any}})).toThrow(KnowledgeError)
    expect(() => resolveKnowledgeConfig({permissions: {aclMode: "open" as any}})).toThrow(KnowledgeError)
    expect(() => resolveKnowledgeConfig({freshness: {ttlDays: 30, maxStalenessDays: 10}})).toThrow(KnowledgeError)
  })

  it("refuses an incomplete adapter before the first request", () => {
    const adapter = new MemoryKnowledgeAdapter()
    ;(adapter as any).capabilities = ["foundation", "connectors"]
    expect(() => makeKernel({capabilities: [...IMPLEMENTED_CAPABILITIES]}, {adapter})).toThrow(KnowledgeError)
  })

  it("refuses custom embeddings without a custom provider", () => {
    expect(() => makeKernel({embeddings: {provider: "custom"}})).toThrow(KnowledgeError)
  })

  it("reports a healthy diagnostic with the expected checks", async () => {
    const {kernel} = makeKernel()
    const health = await kernel.health()
    expect(health.status).toBe("healthy")
    expect(health.adapter).toBe("memory")
    expect(health.embeddingProvider).toBe("deterministic")
    expect(health.embeddingModel).toBe("raiton-hash")
    expect(health.vectorStore).toBe("memory")
    expect(health.capabilities).toEqual([...IMPLEMENTED_CAPABILITIES])
    expect(health.counts.documents).toBe(0)
    expect(health.checks.map(check => check.name)).toContain("adapter")
    expect(health.checks.map(check => check.name)).toContain("embedding-model")
    expect(health.checks.map(check => check.name)).toContain("vector-store")
    expect(health.checks.map(check => check.name)).toContain("stale-indexes")
    expect(health.checks.every(check => check.status !== "fail")).toBe(true)
  })

  it("emits UTC lifecycle envelopes without content", async () => {
    const {kernel} = makeKernel()
    const events: any[] = []
    kernel.on("KnowledgeStarted", (_name, payload) => {
      events.push(payload)
    })
    await kernel.logEvent("KnowledgeStarted", {capabilities: config().capabilities})
    expect(events).toHaveLength(1)
    expect(events[0].eventId).toBeString()
    expect(events[0].occurredAt.endsWith("Z")).toBe(true)
    expect(events[0].content).toBeUndefined()
  })

  it("declares routes, commands, MCP tools and events per capability", () => {
    for (const definition of CAPABILITY_DEFINITIONS) {
      expect(definition.routes.length).toBeGreaterThan(0)
      expect(definition.commands.length).toBeGreaterThan(0)
      expect(Array.isArray(definition.mcpTools)).toBe(true)
      expect(definition.events.length).toBeGreaterThan(0)
    }
    expect(CAPABILITY_DEFINITIONS.find(item => item.id === "retrieval")?.mcpTools).toEqual(["knowledge.search"])
  })

  it("writes and loads a versioned project configuration", async () => {
    const directory = workdir()
    const target = writeProjectConfig(directory, {mode: "multi", capabilities: ["retrieval"]})
    expect(target.endsWith("raiton-knowledge.config.json")).toBe(true)
    const parsed = JSON.parse(fs.readFileSync(target, "utf-8"))
    expect(parsed.configVersion).toBe(1)
    const loaded = await loadProjectConfig(directory)
    const resolved = resolveKnowledgeConfig(loaded)
    expect(resolved.mode).toBe("multi")
    expect(resolved.capabilities).toContain("retrieval")
    expect(resolved.capabilities).toContain("foundation")
  })

  it("supports multi-tenant configuration", () => {
    const resolved = resolveKnowledgeConfig({mode: "multi"})
    expect(resolved.mode).toBe("multi")
    expect(resolved.quality.citationValidityThreshold).toBeGreaterThan(0)
  })
})
