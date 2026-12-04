import "reflect-metadata"
import fs from "node:fs"
import path from "node:path"
import {pathToFileURL} from "node:url"
import {Plugin} from "raiton/framework"
import {Application, RaitonConfig} from "raiton/core"
import type {PluginScope} from "raiton/core"
import type {
  EmbeddingProvider,
  KnowledgeAdapter,
  KnowledgeConfigInput,
  KnowledgeHealthReport,
  VectorStore,
} from "./types.ts"
import {MemoryKnowledgeAdapter} from "./adapters/memory.ts"
import {KnowledgeKernel, KnowledgeRuntime} from "./kernel.ts"
import {CONTRACT_VERSION, loadProjectConfig, resolveKnowledgeConfig} from "./config.ts"
import {KNOWLEDGE_EVENTS} from "./events.ts"
import {KNOWLEDGE_ERRORS, KnowledgeError} from "./errors.ts"

let providedAdapter: KnowledgeAdapter | (() => KnowledgeAdapter) | null = null
let providedEmbedding: EmbeddingProvider | (() => EmbeddingProvider) | null = null
let providedVectorStore: VectorStore | (() => VectorStore) | null = null
let lastKernel: KnowledgeKernel | null = null

export function setKnowledgeAdapter(adapter: KnowledgeAdapter | (() => KnowledgeAdapter) | null): void {
  providedAdapter = adapter
}

export function getKnowledgeAdapter(): KnowledgeAdapter {
  if (!providedAdapter) return new MemoryKnowledgeAdapter()
  return typeof providedAdapter === "function" ? providedAdapter() : providedAdapter
}

export function setKnowledgeEmbeddingProvider(provider: EmbeddingProvider | (() => EmbeddingProvider) | null): void {
  providedEmbedding = provider
}

export function getKnowledgeEmbeddingProvider(): EmbeddingProvider | undefined {
  if (!providedEmbedding) return undefined
  return typeof providedEmbedding === "function" ? providedEmbedding() : providedEmbedding
}

export function setKnowledgeVectorStore(store: VectorStore | (() => VectorStore) | null): void {
  providedVectorStore = store
}

export function getKnowledgeVectorStore(): VectorStore | undefined {
  if (!providedVectorStore) return undefined
  return typeof providedVectorStore === "function" ? providedVectorStore() : providedVectorStore
}

export function getKnowledgeKernel(): KnowledgeKernel | null {
  return lastKernel
}

async function moduleConfig(project: Record<string, any>): Promise<KnowledgeConfigInput> {
  const knowledge = project.knowledge ?? {}
  const nested = knowledge.module ?? project.knowledgeModule ?? {}
  const adapter = knowledge.adapter
  if (adapter && typeof adapter === "object" && Array.isArray(adapter.capabilities)) {
    providedAdapter = adapter as KnowledgeAdapter
  }
  const embedding = knowledge.embeddingProvider ?? knowledge.embeddingsProvider
  if (embedding && typeof embedding === "object" && typeof embedding.embed === "function") {
    providedEmbedding = embedding as EmbeddingProvider
  }
  const vectorStore = knowledge.vectorStore
  if (vectorStore && typeof vectorStore === "object" && typeof vectorStore.query === "function") {
    providedVectorStore = vectorStore as VectorStore
  }
  const fileConfig = await loadProjectConfig(process.cwd())
  return {...fileConfig, ...nested} as KnowledgeConfigInput
}

async function generatedAdapter(
  config: ReturnType<typeof resolveKnowledgeConfig>,
  project: Record<string, any>,
): Promise<KnowledgeAdapter | undefined> {
  if (providedAdapter) return undefined
  const orm = config.persistence.orm
  if (!orm) return undefined
  const candidates = [
    path.join("source", "knowledge", "persistence", String(orm), "adapter.ts"),
    path.join(config.persistence.directory, "knowledge", "persistence", String(orm), "adapter.ts"),
    path.join(config.persistence.directory, "adapter.ts"),
  ]
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue
    try {
      const module = await import(pathToFileURL(path.resolve(candidate)).href)
      const factoryName = Object.keys(module).find(key => /^create.*KnowledgeAdapter$/.test(key))
      const token = (typeof project.orm === "string" ? project.orm : project.orm?.token) ?? orm
      const provider = Application.container.get(token) as any
      const db = provider?.db ?? provider?.client ?? provider?.connection ?? provider
      if (module.default && Array.isArray(module.default.capabilities)) return module.default as KnowledgeAdapter
      if (factoryName && typeof module[factoryName] === "function") {
        if (!db) throw new Error(`Le provider ORM "${token}" est introuvable dans le conteneur.`)
        const adapter = module[factoryName](db)
        if (adapter && Array.isArray(adapter.capabilities)) return adapter as KnowledgeAdapter
      }
      throw new Error(`Le fichier ${candidate} n'expose pas de fabrique d'adaptateur.`)
    } catch (error: any) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.ADAPTER_INCOMPLETE, {
        file: candidate,
        message: error?.message ?? String(error),
        hint: "Générez le kit ORM Raiton et vérifiez le token du provider.",
      })
    }
  }
  return undefined
}

/** Idempotent module plugin: configures the kernel and publishes lifecycle events. */
@Plugin({name: "raiton-knowledge"})
export class KnowledgePlugin {
  async setup(scope: PluginScope): Promise<void> {
    const project = RaitonConfig.toObject() as Record<string, any>
    const input = await moduleConfig(project)
    const config = resolveKnowledgeConfig(input)

    const configuredAdapter = await generatedAdapter(config, project)
    const adapter = configuredAdapter ?? getKnowledgeAdapter()
    const kernel = new KnowledgeKernel(config, {
      adapter,
      embeddingProvider: getKnowledgeEmbeddingProvider(),
      vectorStore: getKnowledgeVectorStore(),
    }).validate()
    lastKernel = kernel
    KnowledgeRuntime.use(kernel)

    scope.addHook("onStart", async () => {
      const health = await kernel.health()
      await kernel.logEvent("KnowledgeStarted", {
        capabilities: config.capabilities,
        adapter: kernel.adapter.name,
        embeddingModel: kernel.embeddings.model,
        embeddingVersion: kernel.embeddings.version,
        vectorStore: kernel.vectorStores.name,
        health: health.status,
      }, {})
      await kernel.logEvent("KnowledgeInstallationCompleted", {
        mode: config.mode,
        capabilities: config.capabilities,
        adapter: kernel.adapter.name,
        embeddingModel: kernel.embeddings.model,
        vectorStore: kernel.vectorStores.name,
      }, {})
    })

    if (typeof (scope as any).use === "function") {
      ;(scope as any).use(async ({context, next}: any) => {
        context.state.knowledgeModule = {
          name: "@raiton/knowledge",
          capabilities: config.capabilities,
          adapter: kernel.adapter.name,
          embeddingModel: kernel.embeddings.model,
          vectorStore: kernel.vectorStores.name,
        }
        return next()
      })
    }
  }
}

export async function knowledgeHealth(
  kernel: KnowledgeKernel | null = KnowledgeRuntime.current,
): Promise<KnowledgeHealthReport> {
  if (!kernel) {
    return {
      status: "unhealthy",
      mode: "single",
      adapter: "none",
      embeddingProvider: "none",
      embeddingModel: "none",
      embeddingVersion: "none",
      vectorStore: "none",
      capabilities: [],
      contractVersion: CONTRACT_VERSION,
      migrations: {applied: 0, pending: ["kernel"]},
      counts: {
        sources: 0,
        collections: 0,
        documents: 0,
        chunks: 0,
        embeddings: 0,
        citations: 0,
        jobs: 0,
        acls: 0,
      },
      checks: [{
        name: "kernel",
        status: "fail",
        message: "Kernel non configuré",
        remediation: "Montez KnowledgePlugin ou appelez KnowledgeRuntime.use(kernel).",
      }],
    }
  }
  return kernel.health()
}

export {KNOWLEDGE_EVENTS}
