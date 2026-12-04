import "reflect-metadata"
import {afterEach, describe, expect, it} from "bun:test"
import {
  MemoryConnector,
} from "../source/index.ts"
import {KNOWLEDGE_ERRORS, KnowledgeError} from "../source/errors.ts"
import {clean, doc, makeKernel, ONBOARDING, SECURITY, TestClock, VACATION} from "./helpers.ts"

afterEach(() => clean())

describe("knowledge ingestion and chunking", () => {
  it("normalizes, deduplicates, chunks, embeds and indexes documents", async () => {
    const {kernel, adapter} = makeKernel()
    const connector = new MemoryConnector([
      doc("vacation", `  ${VACATION}\n\n\n\nEmployees should read the policy.  `),
      doc("security", SECURITY),
    ])
    kernel.connectors.register(connector)
    const source = await kernel.connectors.connectSource({name: "handbook", kind: "memory"})

    const first = await kernel.ingest({sourceId: source.id})
    expect(first.job.status).toBe("completed")
    expect(first.documents).toBe(2)
    expect(first.indexed).toBe(2)
    expect(first.embedded).toBe(first.chunks)
    expect(first.chunks).toBeGreaterThanOrEqual(2)
    expect(first.errors).toEqual([])

    const documents = await adapter.listDocuments({sourceId: source.id})
    expect(documents.every(document => document.status === "indexed")).toBe(true)
    expect(documents.find(document => document.externalId === "vacation")!.content).not.toContain("\n\n\n")
    expect(documents.find(document => document.externalId === "vacation")!.content.startsWith("Employees")).toBe(true)

    const chunks = await adapter.listChunks({sourceId: source.id, status: "active"})
    expect(chunks.length).toBe(first.chunks)
    expect(chunks.every(chunk => chunk.embeddingModel === "raiton-hash")).toBe(true)
    expect(chunks.every(chunk => chunk.contentHash.length === 64)).toBe(true)
    const embeddings = await adapter.listEmbeddings({sourceId: source.id})
    expect(embeddings.length).toBe(first.embedded)
    expect(embeddings.every(embedding => embedding.vector.length === 64)).toBe(true)

    const second = await kernel.ingest({sourceId: source.id})
    expect(second.skipped).toBe(2)
    expect(second.indexed).toBe(0)
    expect(second.chunks).toBe(0)
  })

  it("increments versions, invalidates orphans and removes obsolete vectors", async () => {
    const {kernel, adapter} = makeKernel()
    const connector = new MemoryConnector([doc("vacation", VACATION), doc("legacy", "Legacy policy text about paper forms.")])
    kernel.connectors.register(connector)
    const source = await kernel.connectors.connectSource({name: "handbook", kind: "memory"})
    await kernel.ingest({sourceId: source.id})
    const before = await adapter.listDocuments({sourceId: source.id})
    expect(before).toHaveLength(2)

    connector.setDocuments([doc("vacation", `${VACATION} Carried-over days expire on 31 March.`)])
    const result = await kernel.ingest({sourceId: source.id})
    expect(result.job.status).toBe("completed")
    expect(result.indexed).toBe(1)
    expect(result.resync.orphaned).toHaveLength(1)

    const documents = await adapter.listDocuments({sourceId: source.id})
    const vacation = documents.find(document => document.externalId === "vacation")!
    const legacy = documents.find(document => document.externalId === "legacy")!
    expect(vacation.version).toBe(2)
    expect(vacation.status).toBe("indexed")
    expect(legacy.status).toBe("orphaned")
    const legacyChunks = await adapter.listChunks({documentId: legacy.id})
    expect(legacyChunks.every(chunk => chunk.status === "invalidated")).toBe(true)
    expect(await adapter.listEmbeddings({documentId: legacy.id})).toHaveLength(0)
    expect((await adapter.getSource(source.id))!.documentCount).toBe(1)

    const search = await kernel.search({query: "paper forms", threshold: 0})
    expect(search.results.some(item => item.documentId === legacy.id)).toBe(false)
  })

  it("supports heading, sentence and fixed chunking with metadata", () => {
    const {kernel, adapter} = makeKernel()
    const headingText = [
      "# Vacation",
      "Employees receive 25 days of paid vacation each year.",
      "## Approval",
      "Vacation requests must be approved by a manager.",
    ].join("\n")
    const drafts = kernel.chunking.split(headingText, {strategy: "heading", chunkSize: 80, overlap: 10})
    expect(drafts.length).toBeGreaterThanOrEqual(2)
    expect(drafts.map(draft => draft.heading)).toContain("Vacation")
    expect(drafts.map(draft => draft.heading)).toContain("Approval")

    const sentenceDrafts = kernel.chunking.split(
      "Alpha beta gamma. Delta epsilon zeta. Eta theta iota. Kappa lambda mu. Nu xi omicron. Pi rho sigma.",
      {strategy: "sentence", chunkSize: 40, overlap: 10},
    )
    expect(sentenceDrafts.length).toBeGreaterThan(1)
    expect(sentenceDrafts.every(draft => draft.content.length <= 60)).toBe(true)

    const fixed = kernel.chunking.split("abcdefghij".repeat(30), {strategy: "fixed", chunkSize: 40, overlap: 8})
    expect(fixed.length).toBeGreaterThan(2)
    expect(fixed.every(draft => draft.content.length <= 40)).toBe(true)
  })

  it("preserves document metadata on chunks", async () => {
    const {kernel, adapter} = makeKernel()
    const connector = new MemoryConnector([doc("onboarding", ONBOARDING, {metadata: {department: "people"}})])
    kernel.connectors.register(connector)
    const source = await kernel.connectors.connectSource({name: "people", kind: "memory"})
    await kernel.ingest({sourceId: source.id})
    const chunks = await adapter.listChunks({sourceId: source.id, status: "active"})
    expect(chunks[0].metadata?.department).toBe("people")
    expect(chunks[0].metadata?.documentTitle).toBe("onboarding")
  })
})

describe("knowledge retrieval and citations", () => {
  it("ranks hybrid results deterministically and returns verifiable citations", async () => {
    const {kernel} = makeKernel()
    kernel.connectors.register(new MemoryConnector([
      doc("vacation", VACATION, {title: "Vacation policy", uri: "https://example.com/vacation"}),
      doc("security", SECURITY, {title: "Security policy"}),
      doc("onboarding", ONBOARDING),
    ]))
    const source = await kernel.connectors.connectSource({name: "handbook", kind: "memory"})
    await kernel.ingest({sourceId: source.id})

    const first = await kernel.search({query: "How many paid vacation days do employees receive?"})
    expect(first.results.length).toBeGreaterThan(0)
    expect(first.results[0].documentTitle).toBe("Vacation policy")
    expect(first.citations).toHaveLength(first.results.length)
    const citation = first.citations[0]
    expect(citation.sourceId).toBe(source.id)
    expect(citation.documentId).toBe(first.results[0].documentId)
    expect(citation.documentVersion).toBe(1)
    expect(citation.chunkId).toBe(first.results[0].chunkId)
    expect(citation.snippet.length).toBeGreaterThan(0)
    expect(citation.confidence).toBeGreaterThan(0)
    expect(citation.freshness.status).toBe("indexed")
    expect(citation.freshness.stale).toBe(false)
    expect(citation.uri).toBe("https://example.com/vacation")

    const second = await kernel.search({query: "How many paid vacation days do employees receive?"})
    expect(second.results.map(item => item.chunkId)).toEqual(first.results.map(item => item.chunkId))
    expect(second.results.map(item => item.score)).toEqual(first.results.map(item => item.score))

    const verified = await kernel.citations.verify(citation.id)
    expect(verified.valid).toBe(true)
  })

  it("fails closed on an obsolete embedding model until reindex", async () => {
    const clock = new TestClock()
    const first = makeKernel({}, {clock})
    const connector = new MemoryConnector([doc("vacation", VACATION)])
    first.kernel.connectors.register(connector)
    const source = await first.kernel.connectors.connectSource({name: "handbook", kind: "memory"})
    await first.kernel.ingest({sourceId: source.id})

    const second = makeKernel({embeddings: {version: "2"}}, {adapter: first.adapter, clock})
    second.kernel.connectors.register(connector)
    let failure: KnowledgeError | null = null
    try {
      await second.kernel.search({query: "vacation days"})
    } catch (error) {
      failure = error as KnowledgeError
    }
    expect(failure?.code).toBe(KNOWLEDGE_ERRORS.INDEX_UNAVAILABLE.code)

    const reindex = await second.kernel.reindex({sourceId: source.id, reason: "embedding-version-change"})
    expect(reindex.job.status).toBe("completed")
    expect(reindex.reindexed).toBe(1)
    const chunks = await second.adapter.listChunks({sourceId: source.id, status: "active"})
    expect(chunks.every(chunk => chunk.embeddingVersion === "2")).toBe(true)
    const report = await second.kernel.embeddings.versionReport()
    expect(report).toEqual([{model: "raiton-hash", version: "2", count: chunks.length}])
    const search = await second.kernel.search({query: "vacation days"})
    expect(search.results.length).toBeGreaterThan(0)
    expect(search.embeddingVersion).toBe("2")
  })

  it("refuses citations when the document was invalidated", async () => {
    const {kernel, adapter} = makeKernel()
    kernel.connectors.register(new MemoryConnector([doc("vacation", VACATION)]))
    const source = await kernel.connectors.connectSource({name: "handbook", kind: "memory"})
    await kernel.ingest({sourceId: source.id})
    const document = (await adapter.listDocuments({sourceId: source.id}))[0]
    await kernel.invalidateDocument(document.id, {reason: "source-changed"})
    expect(await kernel.search({query: "vacation days"})).toMatchObject({results: []})
    const citations = await adapter.listCitations()
    expect(citations).toHaveLength(0)
  })
})

describe("knowledge permissions", () => {
  it("isolates tenants and audits a contradicting client tenant", async () => {
    const {kernel, adapter} = makeKernel({mode: "multi"})
    const acme = new MemoryConnector([doc("acme-vacation", `${VACATION} Acme-specific.`, {title: "Acme vacation"})])
    const globex = new MemoryConnector([doc("globex-vacation", `${VACATION} Globex-specific.`, {title: "Globex vacation"})])
    // Route by tenant so both sources are served by the same memory connector kind.
    kernel.connectors.register({
      name: "tenant-router",
      kind: "memory",
      async fetch(input) {
        return input.source.tenantId === "acme" ? acme.fetch(input) : globex.fetch(input)
      },
    })
    const acmeSource = await kernel.connectors.connectSource({
      name: "acme-handbook",
      kind: "memory",
      tenantId: "acme",
      acl: {visibility: "tenant"},
    })
    const globexSource = await kernel.connectors.connectSource({
      name: "globex-handbook",
      kind: "memory",
      tenantId: "globex",
      acl: {visibility: "tenant"},
    })
    await kernel.ingest({sourceId: acmeSource.id, tenantId: "acme"})
    await kernel.ingest({sourceId: globexSource.id, tenantId: "globex"})

    const result = await kernel.search({
      query: "paid vacation days",
      principal: {principalId: "alice", tenantId: "acme"},
      tenantId: "globex",
    })
    expect(result.results.length).toBeGreaterThan(0)
    expect(result.results.every(item => item.sourceId === acmeSource.id)).toBe(true)
    expect(result.permissions.contradictions).toContain("tenantId")

    const audit = await adapter.listAudit({tenantId: "acme", action: "retrieval.contradiction"})
    expect(audit).toHaveLength(1)
    expect(audit[0].outcome).toBe("denied")

    const globexOnly = await kernel.search({
      query: "paid vacation days",
      principal: {principalId: "bob", tenantId: "globex"},
    })
    expect(globexOnly.results.every(item => item.sourceId === globexSource.id)).toBe(true)
    expect(globexOnly.results.some(item => item.sourceId === acmeSource.id)).toBe(false)
  })

  it("applies principal ACL before scoring and never cites a denied source", async () => {
    const {kernel, adapter} = makeKernel({mode: "multi"})
    kernel.connectors.register(new MemoryConnector([doc("secret-vacation", VACATION, {title: "Secret vacation"})]))
    const source = await kernel.connectors.connectSource({
      name: "restricted",
      kind: "memory",
      tenantId: "acme",
      acl: {visibility: "principal", principals: ["alice"]},
    })
    await kernel.ingest({sourceId: source.id, tenantId: "acme"})

    const denied = await kernel.search({
      query: "vacation",
      principal: {principalId: "bob", tenantId: "acme"},
    })
    expect(denied.results).toHaveLength(0)
    expect(denied.citations).toHaveLength(0)
    expect(await adapter.listCitations()).toHaveLength(0)
    const deniedAudit = await adapter.listAudit({tenantId: "acme", action: "retrieval.deny"})
    expect(deniedAudit.length).toBeGreaterThan(0)

    const allowed = await kernel.search({
      query: "vacation",
      principal: {principalId: "alice", tenantId: "acme"},
    })
    expect(allowed.results.length).toBeGreaterThan(0)
    expect(allowed.citations.length).toBeGreaterThan(0)
  })

  it("applies the same rules to agent memory reads", async () => {
    const {kernel} = makeKernel({mode: "multi"})
    const records = [
      {id: "m1", tenantId: "acme", acl: {visibility: "principal" as const, principals: ["alice"]}},
      {id: "m2", tenantId: "globex", acl: {visibility: "tenant" as const}},
      {id: "m3", tenantId: "acme", acl: {visibility: "organization" as const, organizations: ["eng"]}},
    ]
    const allowed = await kernel.permissions.readMemory(
      records,
      {principalId: "alice", tenantId: "acme", organizationId: "eng"},
      "acme",
    )
    expect(allowed.map(record => record.id)).toEqual(["m1", "m3"])
  })
})

describe("knowledge freshness and quality", () => {
  it("marks stale documents, reports lag and reindexes explicitly", async () => {
    const {kernel, adapter, clock} = makeKernel()
    kernel.connectors.register(new MemoryConnector([doc("vacation", VACATION)]))
    const source = await kernel.connectors.connectSource({name: "handbook", kind: "memory"})
    await kernel.ingest({sourceId: source.id})

    clock.advance(40 * 86_400_000)
    const swept = await kernel.freshness.sweep()
    expect(swept.stale).toHaveLength(1)
    const staleDocument = (await adapter.listDocuments({sourceId: source.id}))[0]
    expect(staleDocument.status).toBe("stale")
    const due = await kernel.freshness.due()
    expect(due.dueSources).toBe(1)
    expect(due.sources[0].command).toContain("reindex")

    const drift = await kernel.freshness.detectDrift()
    expect(drift.drifted).toBe(true)
    expect(drift.findings.some(finding => finding.kind === "stale-source")).toBe(true)

    const reindexed = await kernel.reindex({sourceId: source.id, reason: "freshness-ttl"})
    expect(reindexed.job.status).toBe("completed")
    const fresh = (await adapter.listDocuments({sourceId: source.id}))[0]
    expect(fresh.status).toBe("indexed")
    expect((await kernel.search({query: "vacation"})).results.length).toBeGreaterThan(0)
  })

  it("measures recall, precision and citation validity and alerts on drift", async () => {
    const {kernel, adapter} = makeKernel()
    kernel.connectors.register(new MemoryConnector([doc("vacation", VACATION, {title: "Vacation policy"})]))
    const source = await kernel.connectors.connectSource({name: "handbook", kind: "memory"})
    await kernel.ingest({sourceId: source.id})
    const document = (await adapter.listDocuments({sourceId: source.id}))[0]

    const alerts: any[] = []
    kernel.on("KnowledgeDriftDetected", (_name, payload) => {
      alerts.push(payload)
    })

    const good = await kernel.measureQuality({
      questions: [{
        id: "q1",
        question: "How many paid vacation days?",
        expectedDocumentIds: [document.id],
      }],
    })
    expect(good.recall).toBe(1)
    expect(good.precision).toBeGreaterThan(0)
    expect(good.citationValidity).toBe(1)
    expect(good.drift).toBe(false)
    expect(good.embeddingModel).toBe("raiton-hash")

    const bad = await kernel.measureQuality({
      questions: [{
        id: "q2",
        question: "What is the intergalactic travel allowance?",
        expectedDocumentIds: ["missing-document"],
      }],
    })
    expect(bad.drift).toBe(true)
    expect(alerts.length).toBe(1)
    expect(alerts[0].collectionId).toBe(good.collectionId)
    expect(alerts[0].embeddingModel).toBe("raiton-hash")
    expect(alerts[0].period).toContain("/")

    const stored = await kernel.quality.list({collectionId: good.collectionId})
    expect(stored).toHaveLength(2)
  })
})
