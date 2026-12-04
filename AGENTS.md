# AGENTS.md — @raiton/knowledge

## Mission

Maintain the knowledge and RAG layer of the Raiton framework: connectors,
versioned ingestion, chunking, embeddings, vector stores, hybrid retrieval,
verifiable citations, permissions and freshness. The module orchestrates the host
runtime, `@raiton/ai`, `@raiton/auth` and the other Raiton modules; it never
reimplements an LLM, a vector database, auth, queues or an ORM.

## Invariants

1. **Fail closed.** Missing tenant, unknown capability, invalid configuration,
   incomplete adapter, unavailable vector store, stale embedding version or
   inaccessible citation source must raise a stable `KnowledgeError`. No result
   is invented when the index is unavailable.
2. **Tenant and ACL before scoring.** Sources, documents and chunks are filtered
   before lexical/vector scoring and once more when a citation is built. A client
   tenant or filter can only narrow the server scope.
3. **Citations are proofs.** Reload the source, document and chunk; require an
   `indexed` document and an `active` chunk; re-evaluate the principal ACL.
   Never cite an inaccessible or invalidated source.
4. **No partial index.** A document is marked `indexed` only after its chunks,
   embeddings and vectors are persisted. A failure invalidates the partial chunks.
5. **No secret, content or snippet in audit/events.** Sanitize contexts and keep
   lifecycle envelopes metadata-only.
6. **One handler per action.** REST, GraphQL, MCP, CLI and Studio delegate to the
   same CQRS handler and guards.
7. **Capabilities are explicit.** A disabled capability mounts no route, table,
   command, MCP tool, Studio resource or consumer.
8. **Providers are injected.** The deterministic embedder and memory vector store
   are for tests. Production injects `@raiton/ai` embeddings and a real vector
   store adapter; the core ships no external client.
9. **Embeddings are versioned.** Vectors from different model versions are never
   compared. Reindex is explicit and observable.
10. **No silent migration.** The module generates plans; the host applies them.

## Layout

| Path | Purpose |
|---|---|
| `source/types.ts` | Capabilities, domain model, adapter/embedding/vector contracts and config types. |
| `source/config.ts` | Defaults, presets, dependency resolution, validation, JSON/TS config loading. |
| `source/kernel.ts` | `KnowledgeKernel`, `KnowledgeRuntime`, service wiring, health and events. |
| `source/services/` | Connectors, ingestion, chunking, embeddings, vector stores, retrieval, citations, permissions, freshness, quality, audit, hooks. |
| `source/adapters/memory.ts` | Deterministic tenant-aware in-memory adapter. |
| `source/cqrs/` | Schema-first commands/queries and Raiton handlers. |
| `source/http/` | REST/OpenAPI schema-first contracts. |
| `source/mcp/` | MCP server and tools with scopes and annotations. |
| `source/agents/` | Agent tools with scopes and structured schemas. |
| `source/studio/` | Studio resource metadata. |
| `source/graphql/` | Optional GraphQL field metadata. |
| `source/persistence/` | Canonical model, SQL and ORM adapter generator. |
| `source/plugin.ts` | Raiton plugin, adapter/provider injection and health export. |
| `source/commands/` + `source/bin/` | `raiton knowledge ...` CLI and `raiton-knowledge`. |
| `tests/` | Foundation, knowledge pipeline, CLI, exports and contract snapshot. |
| `specs/` | SpecKit programme (local only, never versioned). |

## Commands

```bash
bun install
bun run typecheck
bun test tests
bun source/bin/index.ts knowledge doctor --json
bun source/bin/index.ts knowledge ingest --source ./docs --json
bun source/bin/index.ts knowledge search --query "..." --json
bun source/bin/index.ts knowledge generate --orm prisma --dialect postgres --dry-run
```

## Adding a capability

1. Read `specs/001-knowledge-foundation/spec.md` and add the capability in
   `source/types.ts` (`CAPABILITIES`, `CAPABILITY_CODES`, `CAPABILITY_DEFINITIONS`).
2. Add the minimum contract to `KnowledgeAdapter`; keep the core ORM-agnostic and
   tenant-aware.
3. Implement the service, wire it in `KnowledgeKernel`, add CQRS, HTTP, MCP,
   agents, Studio, GraphQL and jobs where relevant.
4. Add the capability to `IMPLEMENTED_CAPABILITIES` only after tests cover the
   happy path and every failure mode.
5. Emit a typed event, write an audit entry and add a health check.
6. Update `tests/__snapshots__/contracts.snapshot.json`, docs FR/EN,
   `llms.txt` and `CHANGELOG.md`.

## Testing

- Use `MemoryKnowledgeAdapter`, `MemoryConnector`, `TestClock` and
  `DeterministicEmbeddingProvider`.
- Cover normalization, dedupe, orphan invalidation, embedding version changes,
  hybrid determinism, citation verification, tenant isolation, ACL denial,
  client contradiction audit, freshness sweep/drift and quality metrics.
- Never assert on a real LLM, a real vector database, a real secret or a real
  document; fixtures are synthetic.
- Run `bun run typecheck` and `bun test tests` before declaring a change complete.

## Documentation languages

`README.md` and `docs/*.md` are English (default); `README.fr.md` and
`docs/*.fr.md` are the faithful French translations. Never add `README.en.md`.
Keep both versions aligned in the same change.
