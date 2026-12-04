/**
 * Studio resources generated from the public knowledge contracts.
 *
 * Studio consumes this metadata instead of owning a second admin UI or a second
 * source of truth. Every action delegates to the same CQRS handler as REST, MCP
 * and the CLI.
 */
export interface KnowledgeStudioResource {
  name: string
  label: string
  contract: string
  list?: string
  detail?: string
  actions: string[]
  sensitive?: boolean
}

export const KNOWLEDGE_STUDIO_RESOURCES: readonly KnowledgeStudioResource[] = [
  {
    name: "sources",
    label: "Sources",
    contract: "knowledge.sources",
    detail: "knowledge.document.get",
    actions: ["knowledge.source.connect", "knowledge.source.resync", "knowledge.source.delete"],
  },
  {
    name: "collections",
    label: "Collections",
    contract: "knowledge.collections",
    actions: ["knowledge.reindex"],
  },
  {
    name: "documents",
    label: "Documents",
    contract: "knowledge.documents",
    detail: "knowledge.document.get",
    actions: ["knowledge.ingest", "knowledge.document.invalidate", "knowledge.reindex"],
  },
  {
    name: "search",
    label: "Recherche",
    contract: "knowledge.search",
    actions: ["knowledge.search"],
  },
  {
    name: "citations",
    label: "Citations",
    contract: "knowledge.citations",
    actions: ["knowledge.citation.verify"],
    sensitive: true,
  },
  {
    name: "jobs",
    label: "Jobs d'indexation",
    contract: "knowledge.jobs",
    actions: ["knowledge.ingest", "knowledge.reindex"],
  },
  {
    name: "freshness",
    label: "Fraîcheur",
    contract: "knowledge.freshness",
    actions: ["knowledge.reindex"],
  },
  {
    name: "quality",
    label: "Qualité",
    contract: "knowledge.quality.list",
    actions: ["knowledge.quality.measure"],
  },
  {
    name: "health",
    label: "Diagnostic",
    contract: "knowledge.health",
    actions: [],
  },
]
