# Error catalogue — @raiton/knowledge

**English** | [Français](./errors.fr.md)

Every public error has a stable `KNOWLEDGE_*` code, an HTTP status, a default
message and a documentation anchor. Codes never reveal whether a record exists in
another tenant. `KnowledgeError#toJSON()` returns `{name, code, status, message,
details, docsUrl}` and is safe to return to an API client after the host applies
its own redaction policy.

## Configuration and capabilities

| Code | HTTP | Message | Remediation |
|---|---|---|---|
| `KNOWLEDGE_CONFIG_INVALID` | 500 | The knowledge configuration is invalid. | Fix the named field; run `raiton knowledge doctor`. |
| `KNOWLEDGE_CONTRACT_INCOMPATIBLE` | 500 | The module contract is incompatible with this runtime version. | Follow `docs/migration.md`. |
| `KNOWLEDGE_CAPABILITY_UNKNOWN` | 500 | The requested capability is unknown. | Use an id, code or alias from `CAPABILITY_DEFINITIONS`. |
| `KNOWLEDGE_CAPABILITY_DEPENDENCY` | 500 | A capability dependency is missing. | Enable the dependency or remove the capability. |
| `KNOWLEDGE_CAPABILITY_NOT_IMPLEMENTED` | 501 | This capability is not implemented yet. | Remove it or upgrade the module. |
| `KNOWLEDGE_CAPABILITY_DISABLED` | 403 | This capability is disabled. | Enable it in `capabilities`. |
| `KNOWLEDGE_SECRET_MISSING` | 500 | A required secret is missing from the environment. | Set the variable referenced by `.env.example`; never commit it. |
| `KNOWLEDGE_ADAPTER_MISSING` | 500 | No persistence adapter is configured. | Pass `MemoryKnowledgeAdapter` or a generated adapter. |
| `KNOWLEDGE_ADAPTER_INCOMPLETE` | 500 | The persistence adapter is incomplete. | Implement every operation named in `details`; run the generator. |
| `KNOWLEDGE_MIGRATION_PENDING` | 409 | Migrations are pending. | Apply the generated plan explicitly; the module never migrates automatically. |

## Tenancy, ACL and permissions

| Code | HTTP | Message | Remediation |
|---|---|---|---|
| `KNOWLEDGE_TENANT_REQUIRED` | 403 | A tenant is required. | Resolve the tenant from the authenticated principal in multi-tenant mode. |
| `KNOWLEDGE_TENANT_FORBIDDEN` | 403 | Access denied. | Never reveal another tenant; use the same refusal. |
| `KNOWLEDGE_PERMISSION_DENIED` | 403 | Permission denied. | Check principal, organization and source ACL. |
| `KNOWLEDGE_ACL_INVALID` | 422 | The ACL rule is invalid. | Set `sourceId` or `collectionId`, and the id matching the scope. |

## Sources, collections and documents

| Code | HTTP | Message | Remediation |
|---|---|---|---|
| `KNOWLEDGE_SOURCE_NOT_FOUND` | 404 | Source not found. | Check the source id; connect the source first. |
| `KNOWLEDGE_SOURCE_INVALID` | 422 | The source is invalid. | Provide a name and an allowed kind. |
| `KNOWLEDGE_COLLECTION_NOT_FOUND` | 404 | Collection not found. | Create or select a collection. |
| `KNOWLEDGE_COLLECTION_INVALID` | 422 | The collection is invalid. | Check embedding model, dimensions, strategy and store. |
| `KNOWLEDGE_DOCUMENT_NOT_FOUND` | 404 | Document not found. | Check the document id and tenant. |
| `KNOWLEDGE_DOCUMENT_INVALID` | 422 | The document is invalid. | Check content length, size and chunking output. |
| `KNOWLEDGE_DOCUMENT_NOT_INDEXED` | 409 | The document is not indexed. | Run ingestion or `raiton knowledge reindex`. |
| `KNOWLEDGE_CHUNK_NOT_FOUND` | 404 | Passage not found. | Reindex the document. |
| `KNOWLEDGE_CHUNK_INVALID` | 422 | Chunking produced an invalid passage. | Reduce `chunking.chunkSize` or raise `maxChunkSize`. |

## Connectors and ingestion

| Code | HTTP | Message | Remediation |
|---|---|---|---|
| `KNOWLEDGE_CONNECTOR_NOT_FOUND` | 404 | The requested connector is not available. | Register a connector for the source kind. |
| `KNOWLEDGE_CONNECTOR_FAILED` | 502 | The connector failed. | Check URI, credentials and network; retry per host policy. |
| `KNOWLEDGE_CONNECTOR_CURSOR_INVALID` | 409 | The connector cursor is invalid or stale. | Run a full resync. |
| `KNOWLEDGE_INGESTION_FAILED` | 500 | Ingestion failed. | Inspect `IndexJob.errors`; partial data is never marked indexed. |
| `KNOWLEDGE_INGESTION_PARTIAL` | 409 | Ingestion is partial: some documents were not indexed. | Retry failed documents; inspect `failurePolicy`. |
| `KNOWLEDGE_REINDEX_FAILED` | 409 | Reindexing failed. | Check the job errors and connector availability. |

## Embeddings and vector stores

| Code | HTTP | Message | Remediation |
|---|---|---|---|
| `KNOWLEDGE_EMBEDDING_FAILED` | 502 | Embedding generation failed. | Check the provider; retry the batch. |
| `KNOWLEDGE_EMBEDDING_DIMENSION_MISMATCH` | 422 | The vector dimensions do not match the model. | Align provider dimensions and `embeddings.dimensions`. |
| `KNOWLEDGE_EMBEDDING_MODEL_INVALID` | 422 | The embedding model is invalid. | Use a non-empty, versioned model identifier. |
| `KNOWLEDGE_EMBEDDING_VERSION_MISMATCH` | 409 | Vectors from different versions cannot be compared without recalculation. | Run `raiton knowledge reindex`. |
| `KNOWLEDGE_VECTOR_STORE_UNAVAILABLE` | 503 | The vector store is unavailable. | Inject an adapter or enable `retrieval.fallback = "lexical"`. |
| `KNOWLEDGE_VECTOR_STORE_PROVIDER_UNKNOWN` | 500 | The vector store provider is unknown. | Use `memory`, `pgvector`, `qdrant`, `weaviate` or `pinecone`. |
| `KNOWLEDGE_INDEX_UNAVAILABLE` | 503 | No usable index is available for this query. | Reindex or configure a declared fallback; never invent results. |

## Retrieval, citations, freshness and quality

| Code | HTTP | Message | Remediation |
|---|---|---|---|
| `KNOWLEDGE_RETRIEVAL_INVALID` | 422 | The retrieval request is invalid. | Check `topK`, `threshold` and strategy. |
| `KNOWLEDGE_RETRIEVAL_EMPTY_QUERY` | 422 | The retrieval query is empty. | Provide a non-empty `query`. |
| `KNOWLEDGE_CITATION_INVALID` | 422 | The citation is invalid. | Raise the result score or lower `citations.minConfidence`. |
| `KNOWLEDGE_CITATION_INACCESSIBLE` | 403 | The citation source is not accessible to the principal. | Never cite a denied or invalidated source. |
| `KNOWLEDGE_FRESHNESS_INVALID` | 422 | The freshness policy is invalid. | Check TTL, grace and drift thresholds. |
| `KNOWLEDGE_QUALITY_INVALID` | 422 | The reference question set is invalid. | Provide unique ids and at least one expected document or chunk. |
| `KNOWLEDGE_QUOTA_EXCEEDED` | 429 | The quota or budget is exceeded. | Raise the quota explicitly; do not degrade silently. |

## Exit codes (CLI)

| Code | Meaning |
|---|---|
| `0` | Success. |
| `1` | Client, contract, permission or partial-ingestion failure. |
| `2` | Internal, configuration, schema or provider failure; check the JSON `code`. |
