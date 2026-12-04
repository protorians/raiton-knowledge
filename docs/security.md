# Security — @raiton/knowledge

**English** | [Français](./security.fr.md)

`@raiton/knowledge` is a data-egress surface: a RAG response can leak a document
that the principal was never allowed to read. Security is therefore structural,
not a prompt instruction.

## Tenant isolation

- The effective tenant is resolved server-side from the authenticated principal
  or actor. In `mode: "multi"` a missing tenant fails with
  `KNOWLEDGE_TENANT_REQUIRED`.
- A client-supplied tenant that contradicts the server tenant is ignored. The
  attempt is written to the audit log as `retrieval.contradiction` and emitted as
  `KnowledgeFilterContradiction`. The response is built with the server tenant.
- Filters on sources, collections and metadata may only narrow the server scope.
  `PermissionService.resolveFilters` intersects client source ids with the server
  set and never expands a tenant, collection or ACL.
- Adapter reads are tenant-filtered. `MemoryKnowledgeAdapter` and generated
  adapters must return only exact tenant matches when a tenant is provided.
- A foreign or unknown tenant returns the same `403`/empty shape as an absent
  resource: existence is never revealed.

## ACL evaluation

1. Tenant equality is checked first. A resource with no tenant is denied when a
   tenant is supplied in multi-tenant mode.
2. Stored `AclEntry` rows for the source or collection are evaluated next. An
   explicit deny wins; if entries exist and none match, access is denied.
3. Without stored entries, the source ACL is evaluated by visibility:
   `public`, `tenant`, `organization` or `principal`.
4. With no ACL, `permissions.aclMode` decides: `strict` denies, `tenant` requires
   a tenant, `source`/`collection` stay tenant-internal.
5. Evaluation happens on sources, documents and chunks before vector or lexical
   scoring, and again when a citation is built.

The same evaluator is used for agent memory reads through
`PermissionService.readMemory`.

## Citations

A citation is a proof. Before emitting one, the service reloads the chunk,
document and source from the adapter, requires an `indexed` document with an
`active` chunk, re-evaluates the principal ACL and refuses any inaccessible or
stale source with `KNOWLEDGE_CITATION_INACCESSIBLE`. Retrieval drops the result
rather than returning it without a citation. `citations.requireAccessibleSource`
defaults to `true` and should not be disabled without an explicit risk decision.

## Partial ingestion

A document is marked `indexed` only after its chunks, embeddings and vector
records are persisted. On an embedding or vector failure, the partial chunks are
invalidated, embeddings and vectors are deleted, and the document is marked
`failed`. Retrieval only considers `indexed` documents and `active` chunks, so a
failed batch can never be presented as complete.

## Embedding and provider integrity

- Model, version and dimensions are stored on each embedding and chunk.
- Retrieval only scores chunks whose model and version match the active
  `EmbeddingProvider`; otherwise it fails with `KNOWLEDGE_INDEX_UNAVAILABLE` until
  a reindex.
- External vector stores are explicit adapters. The core ships no client and
  fails closed with `KNOWLEDGE_VECTOR_STORE_UNAVAILABLE`; a lexical fallback must
  be declared in configuration.
- The deterministic provider is for tests and local development. Production must
  inject an `@raiton/ai` provider.

## Secrets and audit

- Audit contexts and lifecycle events are sanitized. Keys matching
  `secret|password|token|authorization|api key|private key|credential` and
  content/snippet fields are redacted or excluded.
- Connector credentials belong in `@raiton/vault` or environment variables
  referenced by `.env.example`; they are never stored in source config or logs.
- Sensitive actions write an audit entry with actor, tenant, resource, decision
  and correlation id: source connect/delete/resync, ingestion, retrieval,
  contradiction, citation, invalidation, reindex, quality and ACL grant.
- `KnowledgeError#toJSON()` contains the code, status, message, details and docs
  URL only. Hosts should still apply their own redaction policy to `details`.

## Surfaces

- REST, GraphQL, MCP, CLI and Studio delegate to the same CQRS handlers and
  guards. There is no second authorization path.
- MCP tools declare `knowledge:read` or `knowledge:write`; destructive tools set
  `destructiveHint`. Rate limiting is owned by the MCP server/host.
- CLI output is JSON-safe and never includes a secret. Destructive operations
  require `--force` or an explicit confirmation by the host command.

## Reporting

Report a vulnerability to the maintainers rather than opening a public issue with
exploit details. Include the module version, the active capabilities, the
configuration shape (without secrets) and a minimal reproduction.
