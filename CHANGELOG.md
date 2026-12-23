# Changelog

All notable changes to `@raiton/knowledge` are documented here. The format follows
Keep a Changelog and the project adheres to Semantic Versioning.

## 0.1.0-beta.3 — 2026-12-23

### Added

- Decorated mountable artifacts (controllers, CQRS handlers, GraphQL resolvers, MCP servers, schedulers and queue processors) with `@Hookable()` so host applications can observe them with `@HookFor` hooks, plus `tests/hookable.test.ts`.

### Changed

- Raised the Raiton target framework range to `6.23.2-beta.51` across the manifest, configuration and documentation.
- Aligned bilingual documentation with English as the default version.

## [0.1.0-beta.2] — 2026-12-21

### Changed

- Raised the Raiton target framework range to `^6.22.0-beta.48` across the manifest, configuration and documentation.

## [0.1.0] — 2026-12-04

### Added

- Capabilities: `foundation`, `connectors`, `ingestion`, `chunking`, `embeddings`,
  `vector-stores`, `retrieval`, `citations`, `permissions`, `freshness`.
- Tenant-aware `KnowledgeAdapter` and `MemoryKnowledgeAdapter`.
- Connector contract with cursor, resume, provenance, dedupe hash and orphan
  detection; memory, filesystem and URL connectors.
- Versioned ingestion pipeline with normalization, validation, deduplication,
  chunking, embedding and indexing; failed batches never appear indexed.
- Fixed, heading and sentence chunking strategies with overlap and metadata.
- `EmbeddingProvider` contract, deterministic provider and controlled
  recalculation on model/version change.
- `VectorStore` contract, memory store and pgvector/Qdrant/Weaviate/Pinecone
  descriptors with explicit unavailable errors.
- Hybrid retrieval with server-authoritative tenant/ACL filters, thresholds,
  deterministic rerank, declared lexical fallback and verifiable citations.
- Permission evaluation for principal, organization, tenant and source ACL;
  client contradiction detection and audit; agent memory reads.
- Freshness TTL, event invalidation, due reindexing, lag diagnostics and drift
  detection; reference-question quality metrics with drift alerts.
- CQRS contracts/handlers, schema-first HTTP contracts, MCP tools
  (`knowledge.search|ingest|collections|reindex`), agent tools, Studio resources
  and GraphQL metadata.
- Job descriptors and `planKnowledgeJobs(config)`.
- Canonical persistence model, SQL for PostgreSQL/MySQL/SQLite and ORM adapter
  skeletons.
- `raiton knowledge init|doctor|capabilities|ingest|search|reindex|generate` CLI
  and standalone `raiton-knowledge` binary.
- Idempotent `KnowledgePlugin`, health report, typed lifecycle events, decorators
  and bilingual documentation with error catalogue, security and migration guides.
