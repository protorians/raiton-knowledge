import fs from "node:fs"
import path from "node:path"
import {pathToFileURL} from "node:url"
import {
  CAPABILITIES,
  CAPABILITY_BY_CODE,
  CAPABILITY_BY_ID,
  CAPABILITY_DEFINITIONS,
  IMPLEMENTED_CAPABILITIES,
  type AclMode,
  type CapabilityId,
  type CapabilityInput,
  type ChunkStrategy,
  type KnowledgeConfig,
  type KnowledgeConfigInput,
  type KnowledgeMode,
  type RetrievalFallback,
  type RetrievalStrategy,
  type SourceKind,
  type VectorMetric,
  type VectorStoreProvider,
} from "./types.ts"
import {KNOWLEDGE_ERRORS, KnowledgeError} from "./errors.ts"

export const CONTRACT_VERSION = "1.0.0"
export const RAITON_SUPPORTED_RANGE = ">=6.23.2-beta.51 <7.0.0"
export const CONFIG_VERSION = 1
export const CONFIG_FILE = "raiton-knowledge.config.json"

export const PRESETS = ["local", "team", "regulated"] as const
export type Preset = (typeof PRESETS)[number]

const MODES: KnowledgeMode[] = ["single", "multi"]
const SOURCE_KINDS: SourceKind[] = ["memory", "file", "url", "storage", "database", "cms", "saas"]
const CHUNK_STRATEGIES: ChunkStrategy[] = ["fixed", "heading", "sentence"]
const RETRIEVAL_STRATEGIES: RetrievalStrategy[] = ["hybrid", "vector", "lexical"]
const FALLBACKS: RetrievalFallback[] = ["none", "lexical"]
const VECTOR_PROVIDERS: VectorStoreProvider[] = ["memory", "pgvector", "qdrant", "weaviate", "pinecone"]
const METRICS: VectorMetric[] = ["cosine", "dot", "euclidean"]
const ACL_MODES: AclMode[] = ["source", "collection", "tenant", "strict"]
const DIALECTS = ["postgres", "mysql", "sqlite"]

export const DEFAULT_KNOWLEDGE_CONFIG: KnowledgeConfig = {
  mode: "single",
  capabilities: [...IMPLEMENTED_CAPABILITIES],
  connectors: {
    defaultKind: "file",
    allowedKinds: [...SOURCE_KINDS],
    maxDocumentBytes: 1_000_000,
    fetchTimeoutMs: 10_000,
  },
  ingestion: {
    pipelineVersion: "1.0.0",
    normalizeWhitespace: true,
    minDocumentLength: 1,
    failurePolicy: "continue",
    batchSize: 32,
  },
  chunking: {
    strategy: "fixed",
    chunkSize: 800,
    overlap: 100,
    maxChunkSize: 8_000,
    preserveHeadings: true,
  },
  embeddings: {
    provider: "deterministic",
    model: "raiton-hash",
    version: "1",
    dimensions: 64,
    batchSize: 32,
  },
  vectorStores: {
    provider: "memory",
    collection: "default",
    metric: "cosine",
  },
  retrieval: {
    topK: 5,
    maxTopK: 50,
    threshold: 0.05,
    strategy: "hybrid",
    rerank: true,
    lexicalWeight: 0.45,
    vectorWeight: 0.55,
    fallback: "none",
  },
  citations: {
    requireAccessibleSource: true,
    minConfidence: 0,
    maxSnippetLength: 280,
  },
  permissions: {
    aclMode: "source",
    enforce: true,
    auditContradictions: true,
    allowClientFilters: true,
  },
  freshness: {
    ttlDays: 30,
    reindexGraceHours: 24,
    driftThresholdDays: 7,
    maxStalenessDays: 90,
  },
  quality: {
    recallThreshold: 0.6,
    precisionThreshold: 0.5,
    citationValidityThreshold: 0.9,
    driftDropThreshold: 0.2,
  },
  persistence: {
    orm: null,
    dialect: "postgres",
    directory: "source/database",
  },
}

const PRESET_VALUES: Record<Preset, KnowledgeConfigInput> = {
  local: {},
  team: {
    mode: "multi",
    retrieval: {topK: 8, threshold: 0.08, rerank: true},
    freshness: {ttlDays: 14, reindexGraceHours: 12},
    quality: {recallThreshold: 0.65, precisionThreshold: 0.55},
  },
  regulated: {
    mode: "multi",
    ingestion: {failurePolicy: "abort"},
    retrieval: {topK: 10, threshold: 0.12},
    citations: {minConfidence: 0.5, requireAccessibleSource: true},
    permissions: {aclMode: "strict", enforce: true, auditContradictions: true},
    freshness: {ttlDays: 7, reindexGraceHours: 6, maxStalenessDays: 30},
    quality: {recallThreshold: 0.8, precisionThreshold: 0.7, citationValidityThreshold: 1},
  },
}

export function presetConfig(preset: Preset): KnowledgeConfigInput {
  const value = PRESET_VALUES[preset]
  return JSON.parse(JSON.stringify(value)) as KnowledgeConfigInput
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function mergeDefined<T extends Record<string, any>>(base: T, patch?: Record<string, any>): T {
  const result: Record<string, any> = {...base}
  if (!patch) return result as T
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    if (isPlainObject(value) && isPlainObject(base[key])) {
      result[key] = mergeDefined(base[key], value)
    } else {
      result[key] = value
    }
  }
  return result as T
}

export function normalizeCapability(input: CapabilityInput): CapabilityId {
  const raw = String(input ?? "").trim().toLowerCase()
  if (!raw) throw new KnowledgeError(KNOWLEDGE_ERRORS.CAPABILITY_UNKNOWN, {capability: input})
  if ((CAPABILITIES as readonly string[]).includes(raw)) return raw as CapabilityId
  const byCode = CAPABILITY_BY_CODE[raw]
  if (byCode) return byCode.id
  const byAlias = CAPABILITY_DEFINITIONS.find(definition =>
    definition.aliases.some(alias => alias.toLowerCase() === raw),
  )
  if (byAlias) return byAlias.id
  throw new KnowledgeError(KNOWLEDGE_ERRORS.CAPABILITY_UNKNOWN, {
    capability: input,
    available: CAPABILITIES,
  })
}

export function resolveCapabilities(input: CapabilityInput[] = [...IMPLEMENTED_CAPABILITIES]): CapabilityId[] {
  const selected = new Set<CapabilityId>()
  const visit = (capability: CapabilityId): void => {
    if (selected.has(capability)) return
    selected.add(capability)
    for (const dependency of CAPABILITY_BY_ID[capability].requires) visit(dependency)
  }
  for (const value of input) visit(normalizeCapability(value))
  return CAPABILITIES.filter(capability => selected.has(capability))
}

export interface CapabilityValidationOptions {
  /** Allow declaring capabilities that are not implemented yet (planning mode). */
  allowUnimplemented?: boolean
}

export function validateCapabilityComposition(
  config: KnowledgeConfig,
  options: CapabilityValidationOptions = {},
): void {
  for (const capability of config.capabilities) {
    const definition = CAPABILITY_BY_ID[capability]
    if (!definition) throw new KnowledgeError(KNOWLEDGE_ERRORS.CAPABILITY_UNKNOWN, {capability})
    for (const dependency of definition.requires) {
      if (!config.capabilities.includes(dependency)) {
        throw new KnowledgeError(KNOWLEDGE_ERRORS.CAPABILITY_DEPENDENCY, {
          capability,
          missing: dependency,
        })
      }
    }
    if (!options.allowUnimplemented && !IMPLEMENTED_CAPABILITIES.includes(capability)) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.CAPABILITY_NOT_IMPLEMENTED, {
        capability,
        implemented: IMPLEMENTED_CAPABILITIES,
        hint: "Activez uniquement les capacités implémentées ou attendez la spec correspondante.",
      })
    }
  }
}

function assertRange(value: number, field: string, min: number, max: number): void {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {field, value, min, max})
  }
}

function assertUnit(value: number, field: string): void {
  assertRange(value, field, 0, 1)
}

function assertString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {field, value})
  }
  return value.trim()
}

function assertStringList(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.some(item => typeof item !== "string" || !item.trim())) {
    throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {field, value})
  }
  return value.map(item => String(item).trim())
}

export function resolveKnowledgeConfig(
  input: KnowledgeConfigInput = {},
  options: CapabilityValidationOptions = {},
): KnowledgeConfig {
  const mode = input.mode ?? DEFAULT_KNOWLEDGE_CONFIG.mode
  if (!MODES.includes(mode)) {
    throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {field: "mode", value: mode})
  }

  const config = mergeDefined(DEFAULT_KNOWLEDGE_CONFIG as any, input as any) as KnowledgeConfig
  config.mode = mode
  config.capabilities = resolveCapabilities(input.capabilities ?? DEFAULT_KNOWLEDGE_CONFIG.capabilities)

  // Connectors -------------------------------------------------------------
  if (!SOURCE_KINDS.includes(config.connectors.defaultKind)) {
    throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {
      field: "connectors.defaultKind",
      value: config.connectors.defaultKind,
      allowed: SOURCE_KINDS,
    })
  }
  config.connectors.allowedKinds = assertStringList(
    config.connectors.allowedKinds,
    "connectors.allowedKinds",
  ) as SourceKind[]
  for (const kind of config.connectors.allowedKinds) {
    if (!SOURCE_KINDS.includes(kind)) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {
        field: "connectors.allowedKinds",
        value: kind,
        allowed: SOURCE_KINDS,
      })
    }
  }
  if (!config.connectors.allowedKinds.includes(config.connectors.defaultKind)) {
    throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {
      field: "connectors.defaultKind",
      value: config.connectors.defaultKind,
      hint: "Le type par défaut doit figurer dans connectors.allowedKinds.",
    })
  }
  assertRange(config.connectors.maxDocumentBytes, "connectors.maxDocumentBytes", 1, 50_000_000)
  assertRange(config.connectors.fetchTimeoutMs, "connectors.fetchTimeoutMs", 500, 120_000)

  // Ingestion --------------------------------------------------------------
  config.ingestion.pipelineVersion = assertString(
    config.ingestion.pipelineVersion,
    "ingestion.pipelineVersion",
  )
  if (!/^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$/.test(config.ingestion.pipelineVersion)) {
    throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {
      field: "ingestion.pipelineVersion",
      value: config.ingestion.pipelineVersion,
    })
  }
  if (typeof config.ingestion.normalizeWhitespace !== "boolean") {
    throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {
      field: "ingestion.normalizeWhitespace",
      value: config.ingestion.normalizeWhitespace,
    })
  }
  assertRange(config.ingestion.minDocumentLength, "ingestion.minDocumentLength", 0, 1_000_000)
  if (!["abort", "continue"].includes(config.ingestion.failurePolicy)) {
    throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {
      field: "ingestion.failurePolicy",
      value: config.ingestion.failurePolicy,
    })
  }
  assertRange(config.ingestion.batchSize, "ingestion.batchSize", 1, 512)

  // Chunking ---------------------------------------------------------------
  if (!CHUNK_STRATEGIES.includes(config.chunking.strategy)) {
    throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {
      field: "chunking.strategy",
      value: config.chunking.strategy,
      allowed: CHUNK_STRATEGIES,
    })
  }
  assertRange(config.chunking.chunkSize, "chunking.chunkSize", 32, 8_192)
  assertRange(config.chunking.overlap, "chunking.overlap", 0, config.chunking.chunkSize - 1)
  assertRange(config.chunking.maxChunkSize, "chunking.maxChunkSize", 32, 32_000)
  if (config.chunking.maxChunkSize < config.chunking.chunkSize) {
    throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {
      field: "chunking.maxChunkSize",
      value: config.chunking.maxChunkSize,
      min: config.chunking.chunkSize,
    })
  }

  // Embeddings -------------------------------------------------------------
  if (!["deterministic", "custom"].includes(config.embeddings.provider)) {
    throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {
      field: "embeddings.provider",
      value: config.embeddings.provider,
    })
  }
  config.embeddings.model = assertString(config.embeddings.model, "embeddings.model")
  if (!/^[0-9A-Za-z][0-9A-Za-z._:-]{0,127}$/.test(config.embeddings.model)) {
    throw new KnowledgeError(KNOWLEDGE_ERRORS.EMBEDDING_MODEL_INVALID, {
      field: "embeddings.model",
      value: config.embeddings.model,
    })
  }
  config.embeddings.version = assertString(config.embeddings.version, "embeddings.version")
  assertRange(config.embeddings.dimensions, "embeddings.dimensions", 8, 4_096)
  assertRange(config.embeddings.batchSize, "embeddings.batchSize", 1, 512)

  // Vector stores ----------------------------------------------------------
  if (!VECTOR_PROVIDERS.includes(config.vectorStores.provider)) {
    throw new KnowledgeError(KNOWLEDGE_ERRORS.VECTOR_STORE_PROVIDER_UNKNOWN, {
      field: "vectorStores.provider",
      value: config.vectorStores.provider,
      allowed: VECTOR_PROVIDERS,
    })
  }
  config.vectorStores.collection = assertString(
    config.vectorStores.collection,
    "vectorStores.collection",
  )
  if (!METRICS.includes(config.vectorStores.metric)) {
    throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {
      field: "vectorStores.metric",
      value: config.vectorStores.metric,
      allowed: METRICS,
    })
  }

  // Retrieval --------------------------------------------------------------
  assertRange(config.retrieval.maxTopK, "retrieval.maxTopK", 1, 200)
  assertRange(config.retrieval.topK, "retrieval.topK", 1, config.retrieval.maxTopK)
  assertUnit(config.retrieval.threshold, "retrieval.threshold")
  if (!RETRIEVAL_STRATEGIES.includes(config.retrieval.strategy)) {
    throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {
      field: "retrieval.strategy",
      value: config.retrieval.strategy,
      allowed: RETRIEVAL_STRATEGIES,
    })
  }
  if (typeof config.retrieval.rerank !== "boolean") {
    throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {
      field: "retrieval.rerank",
      value: config.retrieval.rerank,
    })
  }
  assertRange(config.retrieval.lexicalWeight, "retrieval.lexicalWeight", 0, 10)
  assertRange(config.retrieval.vectorWeight, "retrieval.vectorWeight", 0, 10)
  if (config.retrieval.lexicalWeight === 0 && config.retrieval.vectorWeight === 0) {
    throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {
      field: "retrieval.lexicalWeight",
      hint: "Au moins un poids de scoring doit être supérieur à zéro.",
    })
  }
  if (!FALLBACKS.includes(config.retrieval.fallback)) {
    throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {
      field: "retrieval.fallback",
      value: config.retrieval.fallback,
      allowed: FALLBACKS,
    })
  }

  // Citations --------------------------------------------------------------
  if (typeof config.citations.requireAccessibleSource !== "boolean") {
    throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {
      field: "citations.requireAccessibleSource",
      value: config.citations.requireAccessibleSource,
    })
  }
  assertUnit(config.citations.minConfidence, "citations.minConfidence")
  assertRange(config.citations.maxSnippetLength, "citations.maxSnippetLength", 32, 4_000)

  // Permissions ------------------------------------------------------------
  if (!ACL_MODES.includes(config.permissions.aclMode)) {
    throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {
      field: "permissions.aclMode",
      value: config.permissions.aclMode,
      allowed: ACL_MODES,
    })
  }
  for (const key of ["enforce", "auditContradictions", "allowClientFilters"] as const) {
    if (typeof config.permissions[key] !== "boolean") {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {
        field: `permissions.${key}`,
        value: config.permissions[key],
      })
    }
  }

  // Freshness --------------------------------------------------------------
  assertRange(config.freshness.ttlDays, "freshness.ttlDays", 1, 3_650)
  assertRange(config.freshness.reindexGraceHours, "freshness.reindexGraceHours", 0, 720)
  assertRange(config.freshness.driftThresholdDays, "freshness.driftThresholdDays", 0, 365)
  assertRange(config.freshness.maxStalenessDays, "freshness.maxStalenessDays", 1, 3_650)
  if (config.freshness.maxStalenessDays < config.freshness.ttlDays) {
    throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {
      field: "freshness.maxStalenessDays",
      value: config.freshness.maxStalenessDays,
      min: config.freshness.ttlDays,
    })
  }

  // Quality ----------------------------------------------------------------
  assertUnit(config.quality.recallThreshold, "quality.recallThreshold")
  assertUnit(config.quality.precisionThreshold, "quality.precisionThreshold")
  assertUnit(config.quality.citationValidityThreshold, "quality.citationValidityThreshold")
  assertUnit(config.quality.driftDropThreshold, "quality.driftDropThreshold")

  // Persistence ------------------------------------------------------------
  if (!DIALECTS.includes(config.persistence.dialect)) {
    throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {
      field: "persistence.dialect",
      value: config.persistence.dialect,
    })
  }

  validateCapabilityComposition(config, options)
  return config
}

export function configPath(workdir: string): string | null {
  const candidates = [CONFIG_FILE, "raiton.knowledge.json"]
  for (const candidate of candidates) {
    const target = path.join(workdir, candidate)
    if (fs.existsSync(target)) return target
  }
  return null
}

export async function loadProjectConfig(workdir: string): Promise<KnowledgeConfigInput> {
  const file = configPath(workdir)
  if (file) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf-8"))
      if (!isPlainObject(parsed)) {
        throw new Error("La configuration doit être un objet JSON.")
      }
      const version = parsed.configVersion
      if (version !== undefined && version !== CONFIG_VERSION) {
        throw new KnowledgeError(KNOWLEDGE_ERRORS.CONTRACT_INCOMPATIBLE, {
          file: path.relative(workdir, file),
          configVersion: version,
          supported: CONFIG_VERSION,
        })
      }
      return parsed as KnowledgeConfigInput
    } catch (error: any) {
      if (error instanceof KnowledgeError) throw error
      throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {
        file: path.relative(workdir, file),
        message: error?.message ?? String(error),
      })
    }
  }
  for (const candidate of ["raiton.config.ts", "raiton.config.js", "raiton.config.mjs"]) {
    const target = path.join(workdir, candidate)
    if (!fs.existsSync(target)) continue
    try {
      const module = await import(pathToFileURL(target).href)
      const value = module.default ?? module.config ?? {}
      const knowledge = value.knowledge ?? value.module ?? {}
      return isPlainObject(knowledge) ? knowledge : {}
    } catch (error: any) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {
        file: candidate,
        message: error?.message ?? String(error),
      })
    }
  }
  return {}
}

export async function loadResolvedConfig(workdir: string): Promise<KnowledgeConfig> {
  return resolveKnowledgeConfig(await loadProjectConfig(workdir))
}

export function writeProjectConfig(workdir: string, config: KnowledgeConfigInput): string {
  const target = path.join(workdir, CONFIG_FILE)
  const payload = {configVersion: CONFIG_VERSION, ...config}
  fs.writeFileSync(target, `${JSON.stringify(payload, null, 2)}\n`, "utf-8")
  return target
}

export function capabilitySummary(
  config: KnowledgeConfig,
): Array<{id: CapabilityId; enabled: boolean; implemented: boolean}> {
  return CAPABILITIES.map(id => ({
    id,
    enabled: config.capabilities.includes(id),
    implemented: IMPLEMENTED_CAPABILITIES.includes(id),
  }))
}
