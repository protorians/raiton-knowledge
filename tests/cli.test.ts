import "reflect-metadata"
import {afterEach, describe, expect, it} from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {KnowledgeCliService} from "../source/cli/service.ts"
import {CONFIG_FILE} from "../source/config.ts"
import {clean} from "./helpers.ts"

const directories: string[] = []

function workdir(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "raiton-knowledge-cli-"))
  directories.push(directory)
  return directory
}

function corpus(directory: string): string {
  const folder = path.join(directory, "corpus")
  fs.mkdirSync(folder, {recursive: true})
  fs.writeFileSync(
    path.join(folder, "vacation.md"),
    "# Vacation\n\nEmployees receive 25 days of paid vacation each year. Vacation requests are approved by a manager.\n",
    "utf-8",
  )
  fs.writeFileSync(
    path.join(folder, "security.md"),
    "# Security\n\nAll production secrets must be rotated every 90 days. Never log a token.\n",
    "utf-8",
  )
  return folder
}

afterEach(() => {
  clean()
  for (const directory of directories.splice(0)) {
    fs.rmSync(directory, {recursive: true, force: true})
  }
})

describe("knowledge CLI", () => {
  it("initializes a versioned configuration and the persistence plan", async () => {
    const directory = workdir()
    const service = new KnowledgeCliService(directory)

    const dryRun = await service.init({dryRun: true})
    expect(dryRun.code).toBe(0)
    expect(fs.existsSync(path.join(directory, CONFIG_FILE))).toBe(false)

    const result = await service.init({preset: "local", orm: "generic", dialect: "postgres"})
    expect(result.code).toBe(0)
    expect(fs.existsSync(path.join(directory, CONFIG_FILE))).toBe(true)

    const config = JSON.parse(fs.readFileSync(path.join(directory, CONFIG_FILE), "utf-8"))
    expect(config.configVersion).toBe(1)
    expect(config.capabilities).toContain("retrieval")
    expect(config.capabilities).toContain("freshness")
    expect(fs.existsSync(path.join(directory, "source/database/schema.sql"))).toBe(true)
    expect(fs.existsSync(path.join(directory, "source/database/adapter.ts"))).toBe(true)

    const schema = fs.readFileSync(path.join(directory, "source/database/schema.sql"), "utf-8")
    expect(schema).toContain("knowledge_documents")
    expect(schema).toContain("knowledge_chunks")
    expect(schema).toContain("knowledge_embeddings")
    expect(schema).toContain("knowledge_audit")
  })

  it("refuses to overwrite without --force", async () => {
    const directory = workdir()
    const service = new KnowledgeCliService(directory)
    expect((await service.init({})).code).toBe(0)
    const second = await service.init({})
    expect(second.code).toBe(2)
    expect(second.message).toContain("KNOWLEDGE_CONFIG_INVALID")
    expect((await service.init({force: true})).code).toBe(0)
  })

  it("runs doctor, capabilities and generate with stable output", async () => {
    const directory = workdir()
    const service = new KnowledgeCliService(directory)
    await service.init({})

    const doctor = await service.doctor({json: true})
    expect(doctor.code).toBe(0)
    expect((doctor.data as any).status).toBe("healthy")
    expect((doctor.data as any).embeddingModel).toBe("raiton-hash")

    const capabilities = await service.capabilities({json: true})
    expect(capabilities.code).toBe(0)
    expect((capabilities.data as any[]).length).toBe(10)
    expect((capabilities.data as any[]).find(item => item.id === "retrieval").enabled).toBe(true)

    const generated = await service.generate({orm: "prisma", dialect: "sqlite", dryRun: true})
    expect(generated.code).toBe(0)
    expect((generated.data as any).entities).toContain("KnowledgeDocument")
    expect((generated.data as any).entities).toContain("EmbeddingRecord")
  })

  it("ingests a folder, searches with citations and reindexes in JSON mode", async () => {
    const directory = workdir()
    const service = new KnowledgeCliService(directory)
    await service.init({})

    const folder = corpus(directory)
    const ingested = await service.ingest({source: folder, json: true})
    expect(ingested.code).toBe(0)
    expect((ingested.data as any).job.status).toBe("completed")
    expect((ingested.data as any).indexed).toBe(2)
    expect((ingested.data as any).chunks).toBeGreaterThan(0)

    const searched = await service.search({query: "How many paid vacation days?", json: true})
    expect(searched.code).toBe(0)
    const results = (searched.data as any).results
    expect(results.length).toBeGreaterThan(0)
    expect((searched.data as any).citations.length).toBe(results.length)
    expect(results[0].documentTitle).toBe("vacation.md")

    const sourceId = (ingested.data as any).source.id
    const reindexed = await service.reindex({source: sourceId, json: true})
    expect(reindexed.code).toBe(0)
    expect((reindexed.data as any).job.status).toBe("completed")
    expect((reindexed.data as any).reindexed).toBeGreaterThan(0)
  })

  it("fails closed on an empty search query", async () => {
    const directory = workdir()
    const service = new KnowledgeCliService(directory)
    await service.init({})
    const result = await service.search({})
    expect(result.code).toBe(1)
    expect(result.message).toContain("KNOWLEDGE_RETRIEVAL_EMPTY_QUERY")
  })
})
