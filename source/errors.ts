/**
 * Stable public error catalogue.
 *
 * Codes never vary with the existence of a record or a tenant, and are safe to
 * expose to an API client. The HTTP status is aligned with the Raiton error
 * catalogue and the message is French by default.
 */
export interface KnowledgeErrorDefinition {
  code: string
  status: number
  message: string
  docsUrl?: string
}

const DOCS = "https://github.com/protorians/raiton-knowledge/blob/main/docs/errors.md"

function define(code: string, status: number, message: string): KnowledgeErrorDefinition {
  return {code, status, message, docsUrl: `${DOCS}#${code.toLowerCase()}`}
}

export const KNOWLEDGE_ERRORS = {
  CONFIG_INVALID: define("KNOWLEDGE_CONFIG_INVALID", 500, "La configuration de connaissance est invalide."),
  CONTRACT_INCOMPATIBLE: define("KNOWLEDGE_CONTRACT_INCOMPATIBLE", 500, "Le contrat du module est incompatible avec cette version du runtime."),
  CAPABILITY_UNKNOWN: define("KNOWLEDGE_CAPABILITY_UNKNOWN", 500, "La capacité demandée est inconnue."),
  CAPABILITY_DEPENDENCY: define("KNOWLEDGE_CAPABILITY_DEPENDENCY", 500, "Une dépendance de capacité est manquante."),
  CAPABILITY_NOT_IMPLEMENTED: define("KNOWLEDGE_CAPABILITY_NOT_IMPLEMENTED", 501, "Cette capacité n'est pas encore implémentée."),
  CAPABILITY_DISABLED: define("KNOWLEDGE_CAPABILITY_DISABLED", 403, "Cette capacité est désactivée."),
  SECRET_MISSING: define("KNOWLEDGE_SECRET_MISSING", 500, "Un secret requis est absent de l'environnement."),
  ADAPTER_MISSING: define("KNOWLEDGE_ADAPTER_MISSING", 500, "Aucun adaptateur de persistance n'est configuré."),
  ADAPTER_INCOMPLETE: define("KNOWLEDGE_ADAPTER_INCOMPLETE", 500, "L'adaptateur de persistance est incomplet."),
  TENANT_REQUIRED: define("KNOWLEDGE_TENANT_REQUIRED", 403, "Un tenant est requis."),
  TENANT_FORBIDDEN: define("KNOWLEDGE_TENANT_FORBIDDEN", 403, "Accès refusé."),
  PERMISSION_DENIED: define("KNOWLEDGE_PERMISSION_DENIED", 403, "Permission refusée."),
  ACL_INVALID: define("KNOWLEDGE_ACL_INVALID", 422, "La règle ACL est invalide."),
  SOURCE_NOT_FOUND: define("KNOWLEDGE_SOURCE_NOT_FOUND", 404, "Source introuvable."),
  SOURCE_INVALID: define("KNOWLEDGE_SOURCE_INVALID", 422, "La source est invalide."),
  COLLECTION_NOT_FOUND: define("KNOWLEDGE_COLLECTION_NOT_FOUND", 404, "Collection introuvable."),
  COLLECTION_INVALID: define("KNOWLEDGE_COLLECTION_INVALID", 422, "La collection est invalide."),
  DOCUMENT_NOT_FOUND: define("KNOWLEDGE_DOCUMENT_NOT_FOUND", 404, "Document introuvable."),
  DOCUMENT_INVALID: define("KNOWLEDGE_DOCUMENT_INVALID", 422, "Le document est invalide."),
  DOCUMENT_NOT_INDEXED: define("KNOWLEDGE_DOCUMENT_NOT_INDEXED", 409, "Le document n'est pas indexé."),
  CHUNK_NOT_FOUND: define("KNOWLEDGE_CHUNK_NOT_FOUND", 404, "Passage introuvable."),
  CHUNK_INVALID: define("KNOWLEDGE_CHUNK_INVALID", 422, "Le découpage produit un passage invalide."),
  CONNECTOR_NOT_FOUND: define("KNOWLEDGE_CONNECTOR_NOT_FOUND", 404, "Le connecteur demandé n'est pas disponible."),
  CONNECTOR_FAILED: define("KNOWLEDGE_CONNECTOR_FAILED", 502, "Le connecteur a échoué."),
  CONNECTOR_CURSOR_INVALID: define("KNOWLEDGE_CONNECTOR_CURSOR_INVALID", 409, "Le curseur du connecteur est invalide ou obsolète."),
  INGESTION_FAILED: define("KNOWLEDGE_INGESTION_FAILED", 500, "L'ingestion a échoué."),
  INGESTION_PARTIAL: define("KNOWLEDGE_INGESTION_PARTIAL", 409, "L'ingestion est partielle : certains documents n'ont pas été indexés."),
  EMBEDDING_FAILED: define("KNOWLEDGE_EMBEDDING_FAILED", 502, "La génération d'embeddings a échoué."),
  EMBEDDING_DIMENSION_MISMATCH: define("KNOWLEDGE_EMBEDDING_DIMENSION_MISMATCH", 422, "Les dimensions du vecteur ne correspondent pas au modèle."),
  EMBEDDING_MODEL_INVALID: define("KNOWLEDGE_EMBEDDING_MODEL_INVALID", 422, "Le modèle d'embedding est invalide."),
  EMBEDDING_VERSION_MISMATCH: define("KNOWLEDGE_EMBEDDING_VERSION_MISMATCH", 409, "Les vecteurs de versions différentes ne peuvent pas être comparés sans recalcul."),
  VECTOR_STORE_UNAVAILABLE: define("KNOWLEDGE_VECTOR_STORE_UNAVAILABLE", 503, "Le store vectoriel est indisponible."),
  VECTOR_STORE_PROVIDER_UNKNOWN: define("KNOWLEDGE_VECTOR_STORE_PROVIDER_UNKNOWN", 500, "Le fournisseur de store vectoriel est inconnu."),
  INDEX_UNAVAILABLE: define("KNOWLEDGE_INDEX_UNAVAILABLE", 503, "Aucun index exploitable n'est disponible pour cette requête."),
  RETRIEVAL_INVALID: define("KNOWLEDGE_RETRIEVAL_INVALID", 422, "La requête de retrieval est invalide."),
  RETRIEVAL_EMPTY_QUERY: define("KNOWLEDGE_RETRIEVAL_EMPTY_QUERY", 422, "La requête de retrieval est vide."),
  CITATION_INVALID: define("KNOWLEDGE_CITATION_INVALID", 422, "La citation est invalide."),
  CITATION_INACCESSIBLE: define("KNOWLEDGE_CITATION_INACCESSIBLE", 403, "La source de cette citation n'est pas accessible au principal."),
  FRESHNESS_INVALID: define("KNOWLEDGE_FRESHNESS_INVALID", 422, "La politique de fraîcheur est invalide."),
  REINDEX_FAILED: define("KNOWLEDGE_REINDEX_FAILED", 409, "La réindexation a échoué."),
  QUALITY_INVALID: define("KNOWLEDGE_QUALITY_INVALID", 422, "Le jeu de questions de référence est invalide."),
  MIGRATION_PENDING: define("KNOWLEDGE_MIGRATION_PENDING", 409, "Des migrations sont en attente."),
  QUOTA_EXCEEDED: define("KNOWLEDGE_QUOTA_EXCEEDED", 429, "Le quota ou le budget est dépassé."),
} as const

export type KnowledgeErrorCode = (typeof KNOWLEDGE_ERRORS)[keyof typeof KNOWLEDGE_ERRORS]["code"]

export interface KnowledgeErrorDetails {
  [key: string]: unknown
}

export class KnowledgeError extends Error {
  readonly code: string
  readonly status: number
  readonly details: KnowledgeErrorDetails
  readonly docsUrl?: string

  constructor(definition: KnowledgeErrorDefinition, details: KnowledgeErrorDetails = {}) {
    const hint = details.hint ? ` ${String(details.hint)}` : ""
    super(`${definition.message}${hint}`)
    this.name = "KnowledgeError"
    this.code = definition.code
    this.status = definition.status
    this.details = details
    this.docsUrl = definition.docsUrl
  }

  toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      code: this.code,
      status: this.status,
      message: this.message,
      details: this.details,
      docsUrl: this.docsUrl,
    }
  }
}

export function isKnowledgeError(error: unknown): error is KnowledgeError {
  return error instanceof KnowledgeError
}

export function toKnowledgeError(error: unknown): KnowledgeError {
  if (isKnowledgeError(error)) return error
  const message = error instanceof Error ? error.message : String(error)
  return new KnowledgeError(KNOWLEDGE_ERRORS.INGESTION_FAILED, {message})
}
