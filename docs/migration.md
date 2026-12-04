# Migration — @raiton/knowledge

**English** | [Français](./migration.fr.md)

## Versioning rules

| Change | Severity |
|---|---|
| `KnowledgeAdapter` operation added, renamed or removed | Major |
| Public CQRS name, event name/version or HTTP path changed | Major |
| Configuration key removed, renamed or given a new meaning | Major |
| Embedding model or chunking strategy change requiring recalculation | Major with reindex procedure |
| Additive optional field, adapter operation with a default or new capability | Minor |

A major change ships with this guide, a `CHANGELOG.md` entry and, when possible,
a codemod. The module never migrates a database automatically.

## 0.1.0 — Initial release

No previous version. New installations should start on `beta`, run
`raiton knowledge doctor`, then promote to `main` after validation.

## Changing the embedding model or version

Vectors produced by different model versions are never compared. Retrieval fails
with `KNOWLEDGE_INDEX_UNAVAILABLE` until the collection is recalculated.

1. Update `embeddings.model`, `embeddings.version` and `embeddings.dimensions` in
   `raiton-knowledge.config.json` (or inject the matching `EmbeddingProvider`).
2. Run `raiton knowledge doctor`; the `embedding-versions` check reports vectors
   that still use the old version.
3. Run `raiton knowledge reindex --collection <id>` (or `--source`). The
   collection model is updated and every active chunk is re-embedded.
4. Verify with `raiton knowledge search --query "..." --json`; the response
   `embeddingVersion` must be the new one.
5. Old embedding rows are deleted per collection before recalculation. Keep a
   backup if your retention policy requires it.

Never mix two kernel instances with different embedding versions on the same
collection: the second instance will refuse retrieval until reindex.

## Changing the chunking strategy

Chunk ids are deterministic from document id, index, content hash and strategy.
Changing `chunking.strategy`, `chunkSize` or `overlap` changes chunk boundaries.

1. Update the collection fields or the global `chunking` configuration.
2. Run `raiton knowledge reindex --collection <id>`.
3. Previous active chunks are invalidated, their embeddings and vectors deleted,
   and new chunks created. Citations to old chunks stop being valid, which is the
   intended fail-closed behavior.

## Upgrading the adapter

`KnowledgeAdapter` is versioned by its shape, not by a runtime version string.
A generated adapter must implement every operation. A missing operation fails at
startup with `KNOWLEDGE_ADAPTER_INCOMPLETE` and names the capability.

1. Regenerate the skeleton:
   `raiton knowledge generate --orm <orm> --dialect <dialect> --out source/database`.
2. Port custom code to the new operation names.
3. Apply the generated SQL or your own migration explicitly.
4. Run `bun run typecheck`, `bun test tests`, then `raiton knowledge doctor`.

## Configuration compatibility

`raiton-knowledge.config.json` carries `configVersion: 1`. A different version is
refused with `KNOWLEDGE_CONTRACT_INCOMPATIBLE`. When a key moves, the old key is
rejected rather than silently ignored—fail-closed configuration is intentional.

## Event and route compatibility

Events are schema-first and versioned (`defineEvent({name, version})`). Adding an
optional field is backward compatible; removing a field or changing its type is
major. HTTP contracts are keyed by CQRS name; changing a path or scope is major
and must be reflected in `KNOWLEDGE_HTTP_CONTRACTS` and the contract snapshot.

## Multi-tenant migration

1. Set `mode: "multi"`.
2. Backfill `tenantId` on every source, document, chunk, collection, embedding,
   citation, job and ACL row through your adapter migration.
3. Resolve the tenant from the authenticated principal; never accept a client
   tenant as authoritative.
4. Add source ACLs or switch `permissions.aclMode` to `strict`.
5. Run the tenant isolation tests (`tests/knowledge.test.ts`) against a copy.

## Getting help

Open an issue with the module version, active capabilities, the failing command
and the JSON error code. Never include a secret, a token or a real document.
