# @raiton/knowledge — Knowledge & RAG

**English** | [Français](./README.fr.md)

> Connectors, ingestion, chunking, embeddings, vector stores, hybrid retrieval, citations, permissions and freshness.

**Family**: AI & Agents  
**Target framework**: Raiton `6.20.1-beta.42`

## Objective

`@raiton/knowledge` owns the knowledge layer of the Raiton ecosystem. It connects
document sources, runs a versioned ingestion pipeline, chunks and embeds content,
stores vectors through replaceable adapters and answers questions with verifiable
citations. It feeds the RAG of `@raiton/ai`, the memory of `@raiton/agents` and
the product search of `@raiton/search` without embedding an LLM, a vector database
or an ORM in its core.

## Quick start

```bash
bun install
bun run typecheck
bun test tests
bun source/bin/index.ts knowledge init --preset local
bun source/bin/index.ts knowledge doctor --json
```

```ts
import "reflect-metadata"
import {
  KnowledgeKernel,
  KnowledgeRuntime,
  MemoryConnector,
  MemoryKnowledgeAdapter,
  createKnowledgeKernel,
} from "@raiton/knowledge"

const adapter = new MemoryKnowledgeAdapter()
const kernel: KnowledgeKernel = createKnowledgeKernel({}, {adapter})
KnowledgeRuntime.use(kernel)

kernel.connectors.register(new MemoryConnector([
  {
    externalId: "handbook/vacation",
    title: "Vacation policy",
    content: "Employees receive 25 days of paid vacation each year. Requests are approved by a manager.",
    uri: "https://example.com/handbook/vacation",
  },
]))

const source = await kernel.connectors.connectSource({name: "handbook", kind: "memory"})
const ingestion = await kernel.ingest({sourceId: source.id})

const answer = await kernel.search({
  query: "How many paid vacation days do employees receive?",
  principal: {principalId: "alice", tenantId: "acme"},
})

console.log(answer.results[0].content)
console.log(answer.citations[0].sourceName, answer.citations[0].documentVersion)
```

From the CLI, a folder is connected and ingested in one command:

```bash
bun source/bin/index.ts knowledge ingest --source ./docs --json
bun source/bin/index.ts knowledge search --query "vacation policy" --json
```

> The standalone CLI uses the in-memory adapter by default: state does not
> survive a new process. Generate a persistence adapter with
> `knowledge generate` and inject it in the host application for cross-command
> persistence, or use the service API in-process. This keeps demos and tests
> deterministic without pretending to persist data.

## Capabilities

| Capability | What it provides | Depends on | Status |
|---|---|---|---|
| `connectors` | File, URL, memory, storage, database, CMS and SaaS sources with cursor, resume, provenance and orphan detection. | foundation | Implemented |
| `ingestion` | Versioned, observable and idempotent normalization, validation, dedupe, chunking, embedding and indexing pipeline. | connectors | Implemented |
| `chunking` | Fixed, heading/structural and sentence strategies with overlap, max size and metadata preservation. | ingestion | Implemented |
| `embeddings` | Replaceable embedding provider, model versioning, dimension validation and controlled recalculation. | ingestion | Implemented |
| `vector-stores` | Vector store contract, memory store and pgvector, Qdrant, Weaviate and Pinecone descriptors. | embeddings | Implemented |
| `retrieval` | Hybrid text + vector search, server filters, thresholds, deterministic rerank and explicit fallback. | vector-stores | Implemented |
| `citations` | Verifiable citations with source, document, version, passage, freshness and confidence. | retrieval | Implemented |
| `permissions` | Principal, organization, tenant and source ACL filtering before scoring; client contradiction audit. | retrieval | Implemented |
| `freshness` | TTL, event invalidation, due reindexing, lag diagnostics and drift detection. | ingestion | Implemented |
| `foundation` | Config validation, adapter, plugin, health, CQRS, HTTP, MCP, CLI, Studio and persistence kit. | — | Implemented |

A disabled capability mounts no route, table, command, MCP tool or consumer. The
capability graph is resolved automatically: enabling `retrieval` also enables
`vector-stores`, `embeddings`, `ingestion`, `connectors` and `foundation`.

## Artifact Bridge

The Bolt is consumed through the Raiton **Artifact Bridge**, the default integration path. Its `package.json` declares:

```json
"raiton": { "artifacts": "./source/artifacts.ts" }
```

The bridge discovers and mounts `KnowledgePlugin`, the CQRS handlers, events, HTTP contracts, `KnowledgeMcpServer`, agent tools, Studio resources and job descriptors. Application code does not call `app.register(new KnowledgePlugin())` or wire a surface manually. The programmatic plugin stays available through `@raiton/knowledge/plugin` for integrations outside the bridge.

## Surfaces

- **REST** — schema-first contracts in `KNOWLEDGE_HTTP_CONTRACTS`, with method, path and scopes.
- **GraphQL** — optional metadata in `KNOWLEDGE_GRAPHQL_FIELDS`, delegated to the same handlers.
- **MCP** — `knowledge.search`, `knowledge.ingest`, `knowledge.collections`, `knowledge.reindex`.
- **CLI** — `raiton knowledge init|doctor|capabilities|ingest|search|reindex|generate`.
- **Studio** — `KNOWLEDGE_STUDIO_RESOURCES`, generated from contracts, no parallel admin UI.
- **Agents** — `KNOWLEDGE_AGENT_TOOLS` with scopes, never coupled to a model provider.

Every surface delegates to one CQRS handler and the same guards. REST, GraphQL,
MCP, CLI and Studio never duplicate tenant resolution, ACL, citation or scoring
logic.

## Responsibilities vs Raiton

| Concern | Owner |
|---|---|
| Auth, principals, organizations | `@raiton/auth` |
| Embedding and rerank models | `@raiton/ai` |
| Product search | `@raiton/search` |
| File and object storage | `@raiton/storage` |
| Agent memory and tools | `@raiton/agents` |
| Classification, retention, DSR | `@raiton/compliance` |
| Queue, outbox, cache, scheduler | Raiton runtime |
| Database and migrations | Host project / generated adapter |
| Connectors, ingestion, chunking, vector contracts, retrieval, citations, freshness | `@raiton/knowledge` |

## Configuration

`raiton knowledge init` writes `raiton-knowledge.config.json` (versioned with
`configVersion: 1`) and a persistence plan. `raiton.config.ts` is also read under
the `knowledge` key.

```json
{
  "configVersion": 1,
  "mode": "multi",
  "capabilities": ["connectors", "ingestion", "chunking", "embeddings", "vector-stores", "retrieval", "citations", "permissions", "freshness"],
  "embeddings": {"provider": "deterministic", "model": "raiton-hash", "version": "1", "dimensions": 64, "batchSize": 32},
  "vectorStores": {"provider": "memory", "collection": "default", "metric": "cosine"},
  "retrieval": {"topK": 5, "maxTopK": 50, "threshold": 0.05, "strategy": "hybrid", "rerank": true, "lexicalWeight": 0.45, "vectorWeight": 0.55, "fallback": "none"},
  "permissions": {"aclMode": "source", "enforce": true, "auditContradictions": true, "allowClientFilters": true},
  "freshness": {"ttlDays": 30, "reindexGraceHours": 24, "driftThresholdDays": 7, "maxStalenessDays": 90}
}
```

Presets: `local` (single tenant, memory), `team` (multi tenant, larger topK),
`regulated` (multi tenant, strict ACL, abort on ingestion failure, higher quality
thresholds). Validation is fail-closed: unknown capability, invalid range, bad
embedding dimensions, unsupported provider or incomplete adapter stops startup.

## Implementation delivered

- `source/types.ts` — capability graph, domain model, adapter, embedding and vector contracts.
- `source/config.ts` — defaults, presets, dependency resolution, validation, JSON/TS config loading.
- `source/kernel.ts` — `KnowledgeKernel`, `KnowledgeRuntime`, service wiring, health and events.
- `source/services/` — connectors, ingestion, chunking, embeddings, vector stores, retrieval, citations, permissions, freshness, quality, audit and hooks.
- `source/adapters/memory.ts` — tenant-aware in-memory adapter for every entity.
- `source/cqrs/` — one command/query per action and Raiton handlers.
- `source/http/`, `source/mcp/`, `source/agents/`, `source/studio/`, `source/graphql/` — public surfaces.
- `source/jobs.ts` — ingestion, embedding batches, reindex, freshness sweep and quality job descriptors.
- `source/persistence/` — canonical model, SQL for PostgreSQL/MySQL/SQLite and ORM adapter skeletons.
- `source/cli/` + `source/commands/` + `source/bin/` — `raiton knowledge` and `raiton-knowledge`.
- `source/plugin.ts` — idempotent `@Plugin({name: "raiton-knowledge"})` with adapter, embedding provider and vector store injection.

## Persistence and adapters

The core never imports an ORM or a database client. `KnowledgeAdapter` is the
persistence contract; `MemoryKnowledgeAdapter` is provided for tests, demos and
agent evaluations. Generate a schema and an adapter skeleton:

```bash
bun source/bin/index.ts knowledge generate --orm prisma --dialect postgres --out source/database
```

The generated SQL creates `knowledge_collections`, `knowledge_sources`,
`knowledge_documents`, `knowledge_chunks`, `knowledge_embeddings`,
`knowledge_citations`, `knowledge_index_jobs`, `knowledge_cursors`,
`knowledge_acl`, `knowledge_audit` and `knowledge_quality`. The generated adapter
names every missing operation so an incomplete adapter fails before the first
request.

## Embeddings and vector stores

`EmbeddingProvider` is injected. The bundled `DeterministicEmbeddingProvider` is
for tests and local development only; production applications inject an
`@raiton/ai` provider. Model and version are stored on every embedding and chunk.
A version change is never silently compared with older vectors: retrieval fails
closed until `raiton knowledge reindex` recalculates them.

The memory vector store implements cosine, dot and Euclidean scoring with tenant,
collection and chunk filters. pgvector, Qdrant, Weaviate and Pinecone are declared
through `VECTOR_STORE_DESCRIPTORS`; the core ships no external client and raises
`KNOWLEDGE_VECTOR_STORE_UNAVAILABLE` until an adapter is injected. Set
`retrieval.fallback = "lexical"` for a declared lexical fallback.

## Security invariants

- Tenant and ACL filters are applied to sources, documents and chunks before any scoring or rerank.
- A client tenant or filter that contradicts the server scope is ignored and audited; it can never widen access.
- Citations reload the source and document and re-evaluate the principal ACL; an inaccessible or stale source is never cited.
- A failed embedding or vector write invalidates the partial chunks and never marks the document as indexed.
- Secrets, tokens, document content and snippets never appear in audit contexts or lifecycle events.
- MCP and agent tools declare scopes; they do not bypass the HTTP authorization model.

See [docs/security.md](./docs/security.md) for the detailed threat model.

## Documentation

- [Error catalogue](./docs/errors.md) — stable `KNOWLEDGE_*` codes, HTTP status and remediation.
- [Security](./docs/security.md) — tenant isolation, ACL, citations, secrets and providers.
- [Migration](./docs/migration.md) — adapter, config, event and embedding version changes.
- [llms.txt](./llms.txt) — concise agent-oriented reference.
- [AGENTS.md](./AGENTS.md) — module invariants and commands.
- [CHANGELOG.md](./CHANGELOG.md) — version history.

## Tests

```bash
bun install
bun run typecheck
bun test tests
```

Coverage includes defaults and fail-closed configuration, capability resolution,
health and events, ingestion normalization/dedupe/chunk/embed/index, hybrid
retrieval and citations, tenant and ACL isolation with contradiction audit,
freshness sweep/reindex/drift, embedding version changes, quality metrics, CLI
init/doctor/generate/ingest/search and a versioned contract snapshot.

## Deployment modes

| Mode | Adapter | Embeddings | Vector store | Use |
|---|---|---|---|---|
| Local | `MemoryKnowledgeAdapter` | `DeterministicEmbeddingProvider` | `MemoryVectorStore` | Tests, demos, agent evaluation |
| Team | Generated ORM adapter | `@raiton/ai` | pgvector or Qdrant | Shared knowledge base |
| Regulated | Generated ORM adapter | `@raiton/ai` | Managed vector store | Strict ACL, audit and retention |

Jobs are declared, not implemented: the host Raiton queue applies deduplication,
retry, DLQ and outbox semantics. `planKnowledgeJobs(config)` returns only the jobs
enabled by the active capabilities.

## Principles

1. Retrieval is fail-closed: no tenant, no ACL decision, no result.
2. A citation is a proof, not a decoration: it is verified against the live source.
3. Embeddings are versioned; vectors from different versions are never mixed.
4. Partial ingestion is never presented as indexed.
5. Every action has one handler; every surface delegates to it.
6. The core is provider-agnostic: no LLM, no vector database, no ORM.
7. Events and audits are typed, UTC, tenant-attributed and free of secrets.

## License

MIT © ProTorians
