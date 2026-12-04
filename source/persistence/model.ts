/**
 * Canonical persistence model of @raiton/knowledge.
 *
 * The core never imports an ORM. Generated adapters map these entities to the
 * host project's database through the KnowledgeAdapter contract.
 */

export type ColumnType = "uuid" | "text" | "integer" | "real" | "json" | "timestamp" | "boolean" | "vector"

export interface ColumnDefinition {
  name: string
  type: ColumnType
  nullable?: boolean
  primary?: boolean
  indexed?: boolean
  unique?: boolean
}

export interface EntityDefinition {
  entity: string
  table: string
  description: string
  columns: ColumnDefinition[]
  indexes?: string[][]
}

const base: ColumnDefinition[] = [
  {name: "id", type: "uuid", primary: true},
  {name: "created_at", type: "timestamp"},
  {name: "updated_at", type: "timestamp"},
]

const tenant: ColumnDefinition = {name: "tenant_id", type: "text", nullable: true, indexed: true}

export const CANONICAL_ENTITIES: EntityDefinition[] = [
  {
    entity: "Collection",
    table: "knowledge_collections",
    description: "Collection, modèle d'embedding, stratégie de chunking et store vectoriel.",
    columns: [
      ...base,
      {name: "name", type: "text", indexed: true},
      {name: "description", type: "text", nullable: true},
      {name: "embedding_model", type: "text", indexed: true},
      {name: "embedding_dimensions", type: "integer"},
      {name: "embedding_version", type: "text"},
      {name: "strategy", type: "text"},
      {name: "chunk_size", type: "integer"},
      {name: "chunk_overlap", type: "integer"},
      {name: "vector_store", type: "text"},
      {name: "acl_mode", type: "text"},
      tenant,
      {name: "metadata", type: "json", nullable: true},
    ],
    indexes: [["tenant_id", "name"]],
  },
  {
    entity: "Source",
    table: "knowledge_sources",
    description: "Source connectée, type, URI, ACL, curseur et politique de fraîcheur.",
    columns: [
      ...base,
      {name: "collection_id", type: "uuid", indexed: true},
      {name: "name", type: "text", indexed: true},
      {name: "kind", type: "text", indexed: true},
      {name: "uri", type: "text", nullable: true},
      {name: "connector", type: "text"},
      {name: "status", type: "text", indexed: true},
      {name: "acl", type: "json"},
      {name: "freshness_days", type: "integer"},
      {name: "config", type: "json", nullable: true},
      {name: "metadata", type: "json", nullable: true},
      {name: "document_count", type: "integer"},
      {name: "last_synced_at", type: "timestamp", nullable: true, indexed: true},
      tenant,
    ],
    indexes: [["tenant_id", "collection_id"]],
  },
  {
    entity: "KnowledgeDocument",
    table: "knowledge_documents",
    description: "Document normalisé, provenance, version, hash, classification et statut.",
    columns: [
      ...base,
      {name: "source_id", type: "uuid", indexed: true},
      {name: "collection_id", type: "uuid", indexed: true},
      {name: "external_id", type: "text", indexed: true},
      {name: "title", type: "text"},
      {name: "mime_type", type: "text"},
      {name: "language", type: "text", nullable: true, indexed: true},
      {name: "content", type: "text"},
      {name: "content_hash", type: "text", indexed: true},
      {name: "version", type: "integer"},
      {name: "status", type: "text", indexed: true},
      {name: "pipeline_version", type: "text"},
      {name: "classification", type: "text", indexed: true},
      {name: "acl", type: "json"},
      {name: "provenance", type: "json"},
      {name: "metadata", type: "json", nullable: true},
      {name: "chunk_count", type: "integer"},
      {name: "indexed_at", type: "timestamp", nullable: true, indexed: true},
      {name: "invalidated_at", type: "timestamp", nullable: true},
      tenant,
    ],
    indexes: [["source_id", "external_id"], ["tenant_id", "status"]],
  },
  {
    entity: "Chunk",
    table: "knowledge_chunks",
    description: "Passage indexable, position, métadonnées, embedding et version de modèle.",
    columns: [
      ...base,
      {name: "document_id", type: "uuid", indexed: true},
      {name: "source_id", type: "uuid", indexed: true},
      {name: "collection_id", type: "uuid", indexed: true},
      {name: "chunk_index", type: "integer"},
      {name: "content", type: "text"},
      {name: "content_hash", type: "text", indexed: true},
      {name: "offset", type: "integer"},
      {name: "length", type: "integer"},
      {name: "strategy", type: "text"},
      {name: "heading", type: "text", nullable: true},
      {name: "status", type: "text", indexed: true},
      {name: "embedding_model", type: "text", nullable: true, indexed: true},
      {name: "embedding_version", type: "text", nullable: true, indexed: true},
      {name: "metadata", type: "json", nullable: true},
      tenant,
    ],
    indexes: [["document_id", "chunk_index"], ["tenant_id", "status"]],
  },
  {
    entity: "EmbeddingRecord",
    table: "knowledge_embeddings",
    description: "Vecteur associé à un passage, modèle, version, dimensions et hash.",
    columns: [
      ...base,
      {name: "chunk_id", type: "uuid", indexed: true},
      {name: "document_id", type: "uuid", indexed: true},
      {name: "source_id", type: "uuid", indexed: true},
      {name: "collection_id", type: "uuid", indexed: true},
      {name: "model", type: "text", indexed: true},
      {name: "version", type: "text", indexed: true},
      {name: "dimensions", type: "integer"},
      {name: "vector", type: "vector"},
      {name: "content_hash", type: "text"},
      tenant,
    ],
    indexes: [["chunk_id", "model", "version"]],
  },
  {
    entity: "Citation",
    table: "knowledge_citations",
    description: "Citation vérifiable vers une source, un document, une version et un passage.",
    columns: [
      {name: "id", type: "uuid", primary: true},
      {name: "created_at", type: "timestamp"},
      {name: "chunk_id", type: "uuid", indexed: true},
      {name: "document_id", type: "uuid", indexed: true},
      {name: "source_id", type: "uuid", indexed: true},
      {name: "collection_id", type: "uuid", indexed: true},
      {name: "source_name", type: "text"},
      {name: "document_title", type: "text"},
      {name: "document_version", type: "integer"},
      {name: "chunk_index", type: "integer"},
      {name: "snippet", type: "text"},
      {name: "uri", type: "text", nullable: true},
      {name: "freshness", type: "json"},
      {name: "confidence", type: "real"},
      {name: "embedding_model", type: "text", nullable: true},
      {name: "embedding_version", type: "text", nullable: true},
      tenant,
    ],
  },
  {
    entity: "IndexJob",
    table: "knowledge_index_jobs",
    description: "Job d'ingestion ou de réindexation, étapes, statut, erreurs et idempotence.",
    columns: [
      {name: "id", type: "uuid", primary: true},
      {name: "created_at", type: "timestamp"},
      {name: "updated_at", type: "timestamp"},
      {name: "kind", type: "text", indexed: true},
      {name: "status", type: "text", indexed: true},
      {name: "source_id", type: "uuid", nullable: true, indexed: true},
      {name: "collection_id", type: "uuid", nullable: true, indexed: true},
      {name: "document_id", type: "uuid", nullable: true, indexed: true},
      {name: "pipeline_version", type: "text"},
      {name: "documents", type: "integer"},
      {name: "chunks", type: "integer"},
      {name: "embedded", type: "integer"},
      {name: "indexed", type: "integer"},
      {name: "skipped", type: "integer"},
      {name: "failed", type: "integer"},
      {name: "orphaned", type: "integer"},
      {name: "errors", type: "json"},
      {name: "metadata", type: "json", nullable: true},
      {name: "started_at", type: "timestamp", indexed: true},
      {name: "completed_at", type: "timestamp", nullable: true},
      tenant,
    ],
    indexes: [["source_id", "status"]],
  },
  {
    entity: "ConnectorCursor",
    table: "knowledge_cursors",
    description: "Position de reprise d'un connecteur, version de schéma et date de synchronisation.",
    columns: [
      {name: "id", type: "uuid", primary: true},
      {name: "source_id", type: "uuid", indexed: true},
      {name: "value", type: "text", nullable: true},
      {name: "version", type: "integer"},
      {name: "last_sync_at", type: "timestamp", nullable: true},
      {name: "last_full_sync_at", type: "timestamp", nullable: true},
      {name: "updated_at", type: "timestamp", indexed: true},
      tenant,
    ],
    indexes: [["tenant_id", "source_id"]],
  },
  {
    entity: "AclEntry",
    table: "knowledge_acl",
    description: "ACL de source ou collection par principal, organisation, tenant ou public.",
    columns: [
      ...base,
      {name: "source_id", type: "uuid", nullable: true, indexed: true},
      {name: "collection_id", type: "uuid", nullable: true, indexed: true},
      {name: "scope", type: "text", indexed: true},
      {name: "principal_id", type: "text", nullable: true, indexed: true},
      {name: "organization_id", type: "text", nullable: true, indexed: true},
      {name: "allow", type: "boolean", indexed: true},
      tenant,
    ],
    indexes: [["tenant_id", "source_id"]],
  },
  {
    entity: "KnowledgeAuditEntry",
    table: "knowledge_audit",
    description: "Trace d'action, décision, acteur, tenant et corrélation.",
    columns: [
      {name: "id", type: "uuid", primary: true},
      {name: "occurred_at", type: "timestamp", indexed: true},
      {name: "action", type: "text", indexed: true},
      {name: "outcome", type: "text", indexed: true},
      {name: "resource_type", type: "text"},
      {name: "resource_id", type: "text", indexed: true},
      {name: "actor_id", type: "text", nullable: true, indexed: true},
      {name: "correlation_id", type: "text", nullable: true, indexed: true},
      {name: "context", type: "json", nullable: true},
      tenant,
    ],
    indexes: [["tenant_id", "occurred_at"]],
  },
  {
    entity: "QualityMeasurement",
    table: "knowledge_quality",
    description: "Rappel, précision, validité des citations et dérive par collection et période.",
    columns: [
      {name: "id", type: "uuid", primary: true},
      {name: "measured_at", type: "timestamp", indexed: true},
      {name: "collection_id", type: "uuid", indexed: true},
      {name: "embedding_model", type: "text", indexed: true},
      {name: "embedding_version", type: "text"},
      {name: "period", type: "json"},
      {name: "questions", type: "integer"},
      {name: "recall", type: "real"},
      {name: "precision", type: "real"},
      {name: "citation_validity", type: "real"},
      {name: "drift", type: "boolean", indexed: true},
      {name: "threshold", type: "real"},
      {name: "details", type: "json"},
      tenant,
    ],
  },
]
