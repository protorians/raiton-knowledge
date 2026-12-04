import type {KnowledgeConfig} from "./types.ts"

export interface KnowledgeJobDefinition {
  name: string
  queue: string
  description: string
  deduplicationKey: string
  retry: {attempts: number; backoffMs: number}
  dlq: boolean
  timeoutMs: number
  schedule: string | null
}

/**
 * Job descriptors consumed by the host Raiton queue. The module never
 * implements a queue: it declares names, deduplication keys, retries and DLQ
 * semantics, and the host applies its own outbox and retry policy.
 */
export const KNOWLEDGE_JOBS: readonly KnowledgeJobDefinition[] = [
  {
    name: "knowledge.source.resync",
    queue: "knowledge",
    description: "Synchronise une source et marque les documents orphelins.",
    deduplicationKey: "knowledge:resync:{sourceId}:{cursor}",
    retry: {attempts: 5, backoffMs: 30_000},
    dlq: true,
    timeoutMs: 600_000,
    schedule: null,
  },
  {
    name: "knowledge.ingestion.run",
    queue: "knowledge",
    description: "Exécute le pipeline d'ingestion versionné d'une source.",
    deduplicationKey: "knowledge:ingest:{sourceId}:{pipelineVersion}:{contentHash}",
    retry: {attempts: 5, backoffMs: 30_000},
    dlq: true,
    timeoutMs: 1_800_000,
    schedule: null,
  },
  {
    name: "knowledge.embeddings.batch",
    queue: "knowledge",
    description: "Génère les embeddings d'un lot de passages.",
    deduplicationKey: "knowledge:embed:{collectionId}:{model}:{version}:{batch}",
    retry: {attempts: 5, backoffMs: 60_000},
    dlq: true,
    timeoutMs: 600_000,
    schedule: null,
  },
  {
    name: "knowledge.reindex.run",
    queue: "knowledge",
    description: "Réindexe une collection, un document ou une source.",
    deduplicationKey: "knowledge:reindex:{scope}:{target}:{model}:{version}",
    retry: {attempts: 3, backoffMs: 60_000},
    dlq: true,
    timeoutMs: 3_600_000,
    schedule: null,
  },
  {
    name: "knowledge.freshness.sweep",
    queue: "knowledge",
    description: "Détecte les documents périmés, les sources en retard et les dérives.",
    deduplicationKey: "knowledge:freshness:{tenantId}:{date}",
    retry: {attempts: 3, backoffMs: 30_000},
    dlq: true,
    timeoutMs: 600_000,
    schedule: "0 * * * *",
  },
  {
    name: "knowledge.quality.measure",
    queue: "knowledge",
    description: "Mesure le rappel, la précision et la validité des citations.",
    deduplicationKey: "knowledge:quality:{collectionId}:{tenantId}:{period}",
    retry: {attempts: 3, backoffMs: 60_000},
    dlq: true,
    timeoutMs: 900_000,
    schedule: "0 4 * * *",
  },
]

export interface KnowledgeJobPlan {
  jobs: KnowledgeJobDefinition[]
  queues: string[]
  outbox: boolean
}

export function planKnowledgeJobs(config: KnowledgeConfig): KnowledgeJobPlan {
  const enabled = new Set(config.capabilities)
  const jobs = KNOWLEDGE_JOBS.filter(job => {
    if (job.name === "knowledge.source.resync") return enabled.has("connectors")
    if (job.name === "knowledge.ingestion.run") return enabled.has("ingestion")
    if (job.name === "knowledge.embeddings.batch") return enabled.has("embeddings")
    if (job.name === "knowledge.reindex.run") return enabled.has("freshness") || enabled.has("embeddings")
    if (job.name === "knowledge.freshness.sweep") return enabled.has("freshness")
    if (job.name === "knowledge.quality.measure") return enabled.has("freshness") && enabled.has("retrieval")
    return false
  })
  return {
    jobs: jobs.map(job => ({...job, retry: {...job.retry}})),
    queues: [...new Set(jobs.map(job => job.queue))],
    outbox: enabled.has("ingestion") || enabled.has("freshness"),
  }
}
