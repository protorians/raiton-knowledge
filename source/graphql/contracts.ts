/**
 * Optional GraphQL surface metadata.
 *
 * Fields resolve through the same CQRS handlers and guards as REST and MCP; the
 * module never reimplements ACL filtering, tenant resolution or citation
 * verification here.
 */
export interface KnowledgeGraphqlField {
  field: string
  type: string
  contract: string
  args: string[]
  sensitive?: boolean
}

export const KNOWLEDGE_GRAPHQL_FIELDS: readonly KnowledgeGraphqlField[] = [
  {field: "sources", type: "KnowledgeSourcePage", contract: "knowledge.sources", args: ["collectionId", "kind", "status"]},
  {field: "collections", type: "KnowledgeCollectionPage", contract: "knowledge.collections", args: []},
  {field: "documents", type: "KnowledgeDocumentPage", contract: "knowledge.documents", args: ["collectionId", "status"]},
  {field: "document", type: "KnowledgeDocument", contract: "knowledge.document.get", args: ["documentId"], sensitive: true},
  {field: "search", type: "KnowledgeSearchResult", contract: "knowledge.search", args: ["query", "collectionId", "topK", "threshold"]},
  {field: "citations", type: "KnowledgeCitationPage", contract: "knowledge.citations", args: ["documentId", "sourceId"], sensitive: true},
  {field: "jobs", type: "KnowledgeIndexJobPage", contract: "knowledge.jobs", args: ["sourceId", "status"]},
  {field: "freshness", type: "KnowledgeFreshness", contract: "knowledge.freshness", args: []},
  {field: "drift", type: "KnowledgeDrift", contract: "knowledge.drift", args: ["collectionId"]},
  {field: "quality", type: "KnowledgeQualityPage", contract: "knowledge.quality.list", args: ["collectionId"]},
  {field: "health", type: "KnowledgeHealth", contract: "knowledge.health", args: []},
]
