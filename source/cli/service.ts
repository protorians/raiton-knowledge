import fs from "node:fs"
import path from "node:path"
import {MemoryKnowledgeAdapter} from "../adapters/memory.ts"
import {KnowledgeKernel, KnowledgeRuntime, createKnowledgeKernel} from "../kernel.ts"
import {
  CAPABILITY_DEFINITIONS,
  IMPLEMENTED_CAPABILITIES,
  type ChunkStrategy,
  type KnowledgeConfigInput,
  type RetrievalStrategy,
  type SourceKind,
} from "../types.ts"
import {
  CONFIG_FILE,
  PRESETS,
  loadProjectConfig,
  presetConfig,
  resolveKnowledgeConfig,
  writeProjectConfig,
  type Preset,
} from "../config.ts"
import {planPersistence, writePersistence, type Dialect, type Orm} from "../persistence/generator.ts"
import {KNOWLEDGE_ERRORS, KnowledgeError, toKnowledgeError} from "../errors.ts"

export interface CliResult {
  code: number
  message?: string
  data?: unknown
}

function splitList(value: unknown): string[] | undefined {
  if (Array.isArray(value)) return value.map(String)
  if (typeof value !== "string" || !value.trim()) return undefined
  return value.split(",").map(item => item.trim()).filter(Boolean)
}

function failure(error: unknown): CliResult {
  const normalized = toKnowledgeError(error)
  return {
    code: normalized.status >= 500 ? 2 : 1,
    message: `${normalized.code}: ${normalized.message}`,
    data: normalized.toJSON(),
  }
}

function countSources(value: string): {kind: SourceKind; name: string; uri: string} {
  if (/^https?:\/\//i.test(value)) {
    let name = value
    try {
      const url = new URL(value)
      name = decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() ?? url.hostname)
    } catch {
      // keep the raw value
    }
    return {kind: "url", name, uri: value}
  }
  return {kind: "file", name: path.basename(path.resolve(value)), uri: path.resolve(value)}
}

export class KnowledgeCliService {
  private cachedKernel: KnowledgeKernel | null = null

  constructor(private readonly workdir: string = process.cwd()) {}

  private async input(): Promise<KnowledgeConfigInput> {
    return loadProjectConfig(this.workdir)
  }

  reset(): void {
    this.cachedKernel = null
    KnowledgeRuntime.reset()
  }

  async kernel(input?: KnowledgeConfigInput): Promise<KnowledgeKernel> {
    if (!input && this.cachedKernel) {
      KnowledgeRuntime.use(this.cachedKernel)
      return this.cachedKernel
    }
    const config = resolveKnowledgeConfig(input ?? await this.input())
    const kernel = createKnowledgeKernel(config, {adapter: new MemoryKnowledgeAdapter()})
    this.cachedKernel = kernel
    KnowledgeRuntime.use(kernel)
    return kernel
  }

  async init(options: Record<string, any> = {}): Promise<CliResult> {
    try {
      const preset = (options.preset ?? "local") as Preset
      if (!PRESETS.includes(preset)) {
        throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {field: "preset", value: preset, allowed: PRESETS})
      }
      const input: KnowledgeConfigInput = {
        ...presetConfig(preset),
        ...(options.capabilities ? {capabilities: splitList(options.capabilities)} : {}),
        ...(options.mode ? {mode: options.mode as KnowledgeConfigInput["mode"]} : {}),
        ...(options.orm || options.dialect || options.directory
          ? {
              persistence: {
                ...(options.orm ? {orm: String(options.orm)} : {}),
                ...(options.dialect ? {dialect: options.dialect} : {}),
                ...(options.directory ? {directory: String(options.directory)} : {}),
              },
            }
          : {}),
      }
      const config = resolveKnowledgeConfig(input)
      const target = path.resolve(this.workdir, CONFIG_FILE)
      if (fs.existsSync(target) && !options.force) {
        throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {
          file: CONFIG_FILE,
          hint: "Utilisez --force pour remplacer la configuration existante.",
        })
      }
      const files: string[] = []
      if (!options.dryRun) {
        files.push(writeProjectConfig(this.workdir, config))
        const plan = planPersistence({
          orm: options.orm as Orm | undefined,
          dialect: options.dialect as Dialect | undefined,
          directory: config.persistence.directory,
        })
        files.push(...writePersistence(plan, this.workdir))
      }
      this.reset()
      return {
        code: 0,
        message: options.dryRun
          ? `Configuration prête (${config.capabilities.join(", ")}), aucune écriture.`
          : `@raiton/knowledge initialisé : ${config.capabilities.join(", ")}.`,
        data: {
          config: CONFIG_FILE,
          capabilities: config.capabilities,
          adapter: options.adapter ?? "memory",
          embeddingModel: config.embeddings.model,
          vectorStore: config.vectorStores.provider,
          files: options.dryRun ? [] : files,
          dryRun: Boolean(options.dryRun),
        },
      }
    } catch (error) {
      return failure(error)
    }
  }

  async doctor(options: Record<string, any> = {}): Promise<CliResult> {
    try {
      const kernel = await this.kernel()
      const health = await kernel.health()
      const failed = health.checks.filter(check => check.status === "fail")
      return {
        code: failed.length === 0 ? 0 : 2,
        message: failed.length === 0
          ? `Connaissance saine (${health.adapter}, ${health.embeddingModel}, ${health.vectorStore}, ${health.counts.documents} document(s)).`
          : `Diagnostic en échec : ${failed.map(check => check.name).join(", ")}.`,
        data: health,
      }
    } catch (error) {
      return failure(error)
    }
  }

  async capabilities(options: Record<string, any> = {}): Promise<CliResult> {
    try {
      const config = resolveKnowledgeConfig(await this.input(), {allowUnimplemented: true})
      const enabled = new Set(config.capabilities)
      const data = CAPABILITY_DEFINITIONS.map(definition => ({
        id: definition.id,
        code: definition.code,
        label: definition.label,
        requires: definition.requires,
        implemented: IMPLEMENTED_CAPABILITIES.includes(definition.id),
        enabled: enabled.has(definition.id),
      }))
      return {code: 0, data}
    } catch (error) {
      return failure(error)
    }
  }

  async ingest(options: Record<string, any> = {}): Promise<CliResult> {
    try {
      const kernel = await this.kernel()
      const reference = options.sourceId ?? options.source
      if (!reference) {
        throw new KnowledgeError(KNOWLEDGE_ERRORS.CONFIG_INVALID, {
          field: "source",
          hint: "Indiquez un identifiant de source ou un dossier/une URL à connecter.",
        })
      }
      let source
      try {
        source = await kernel.connectors.resolveSource(String(reference), options.tenant)
      } catch (error) {
        if (!(error instanceof KnowledgeError) || error.code !== KNOWLEDGE_ERRORS.SOURCE_NOT_FOUND.code) throw error
        const candidate = countSources(String(reference))
        if (candidate.kind === "file" && !fs.existsSync(candidate.uri)) {
          throw new KnowledgeError(KNOWLEDGE_ERRORS.SOURCE_NOT_FOUND, {
            sourceId: reference,
            hint: "Le dossier ou fichier n'existe pas et aucune source ne porte ce nom.",
          })
        }
        source = await kernel.connectors.connectSource({
          name: options.name ?? candidate.name,
          kind: candidate.kind,
          uri: candidate.uri,
          collection: options.collection,
          tenantId: options.tenant,
          actor: {actorId: "cli", tenantId: options.tenant},
        })
      }
      const result = await kernel.ingestSource(source.id, {
        tenantId: options.tenant,
        force: Boolean(options.force),
        pipelineVersion: options.pipelineVersion,
        strategy: options.strategy as ChunkStrategy | undefined,
        actor: {actorId: "cli", tenantId: options.tenant},
      })
      return {
        code: result.job.status === "completed" ? 0 : (result.job.status === "partial" ? 1 : 2),
        message: result.job.status === "completed"
          ? `Ingestion terminée : ${result.indexed} document(s), ${result.chunks} passage(s), ${result.skipped} ignoré(s).`
          : `Ingestion ${result.job.status} : ${result.failed} échec(s), ${result.errors.length} erreur(s).`,
        data: result,
      }
    } catch (error) {
      return failure(error)
    }
  }

  async search(options: Record<string, any> = {}): Promise<CliResult> {
    try {
      if (!options.query) {
        throw new KnowledgeError(KNOWLEDGE_ERRORS.RETRIEVAL_EMPTY_QUERY, {field: "query"})
      }
      const kernel = await this.kernel()
      const result = await kernel.search({
        query: String(options.query),
        collectionId: options.collection ?? options.collectionId,
        tenantId: options.tenant,
        topK: options.topK ? Number(options.topK) : undefined,
        threshold: options.threshold !== undefined ? Number(options.threshold) : undefined,
        strategy: options.strategy as RetrievalStrategy | undefined,
        actor: {actorId: "cli", tenantId: options.tenant},
      })
      return {
        code: 0,
        message: `${result.results.length} passage(s), ${result.citations.length} citation(s).`,
        data: result,
      }
    } catch (error) {
      return failure(error)
    }
  }

  async reindex(options: Record<string, any> = {}): Promise<CliResult> {
    try {
      const kernel = await this.kernel()
      const result = await kernel.reindex({
        sourceId: options.sourceId ?? options.source,
        documentId: options.document,
        collectionId: options.collection ?? options.collectionId,
        tenantId: options.tenant,
        reason: options.reason,
        actor: {actorId: "cli", tenantId: options.tenant},
      })
      return {
        code: result.job.status === "completed" ? 0 : (result.job.status === "partial" ? 1 : 2),
        message: result.job.status === "completed"
          ? `Réindexation terminée : ${result.reindexed} document(s), ${result.embedded} embedding(s).`
          : `Réindexation ${result.job.status} : ${result.errors.length} erreur(s).`,
        data: result,
      }
    } catch (error) {
      return failure(error)
    }
  }

  async generate(options: Record<string, any> = {}): Promise<CliResult> {
    try {
      const plan = planPersistence({
        orm: (options.orm ?? "generic") as Orm,
        dialect: (options.dialect ?? "postgres") as Dialect,
        directory: options.out,
        tablePrefix: options.prefix ?? "",
      })
      if (!options.dryRun) writePersistence(plan, this.workdir)
      return {
        code: 0,
        message: options.dryRun
          ? `Plan ${plan.orm}/${plan.dialect} prêt pour ${plan.directory}.`
          : `Plan ${plan.orm}/${plan.dialect} écrit dans ${plan.directory}.`,
        data: {
          orm: plan.orm,
          dialect: plan.dialect,
          directory: plan.directory,
          entities: plan.entities.map(entity => entity.entity),
          files: options.dryRun ? [] : Object.keys(plan.files),
        },
      }
    } catch (error) {
      return failure(error)
    }
  }
}
