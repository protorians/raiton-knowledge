import fs from "node:fs/promises"
import path from "node:path"
import {randomUUID} from "node:crypto"
import type {
  Collection,
  ConnectSourceInput,
  ConnectorBatch,
  ConnectorCursor,
  ConnectorDocument,
  ConnectorFetchInput,
  KnowledgeAdapter,
  KnowledgeConfig,
  KnowledgeConnector,
  KnowledgeDocument,
  KnowledgeEventContext,
  ResyncResult,
  Source,
  SourceAcl,
  SourceFilter,
  SourceKind,
} from "../types.ts"
import {KNOWLEDGE_ERRORS, KnowledgeError} from "../errors.ts"
import {normalizeText, sha256} from "./util.ts"
import {KnowledgeAuditService} from "./audit.ts"

const DEFAULT_ACL: SourceAcl = {visibility: "tenant"}

const TEXT_EXTENSIONS = new Set([
  ".txt", ".md", ".markdown", ".mdx", ".json", ".jsonl", ".csv", ".tsv", ".html", ".htm",
  ".xml", ".yml", ".yaml", ".ts", ".tsx", ".js", ".jsx", ".py", ".rb", ".go", ".rs", ".sql",
  ".java", ".kt", ".swift", ".c", ".h", ".cpp", ".hpp", ".css", ".toml", ".ini", ".conf",
])

/** In-memory connector used by tests, demos and agent evaluations. */
export class MemoryConnector implements KnowledgeConnector {
  readonly kind: SourceKind = "memory"
  readonly name = "memory"
  private documents: ConnectorDocument[]
  private revision = 0

  constructor(documents: ConnectorDocument[] = []) {
    this.documents = structuredClone(documents)
  }

  setDocuments(documents: ConnectorDocument[]): void {
    this.documents = structuredClone(documents)
    this.revision += 1
  }

  removeDocuments(externalIds: string[]): void {
    const removed = new Set(externalIds)
    this.documents = this.documents.filter(document => !removed.has(document.externalId))
    this.revision += 1
  }

  async fetch(_input: ConnectorFetchInput): Promise<ConnectorBatch> {
    return {
      documents: structuredClone(this.documents),
      cursor: `memory:${this.revision}`,
      hasMore: false,
    }
  }
}

export interface FileConnectorOptions {
  root?: string
  extensions?: string[]
  maxBytes?: number
}

/** Filesystem folder connector. Reads text files recursively and deterministically. */
export class FileConnector implements KnowledgeConnector {
  readonly kind: SourceKind = "file"
  readonly name = "file"
  private readonly options: FileConnectorOptions

  constructor(options: FileConnectorOptions = {}) {
    this.options = options
  }

  async fetch(input: ConnectorFetchInput): Promise<ConnectorBatch> {
    const root = path.resolve(input.source.uri ?? this.options.root ?? ".")
    let entries: string[]
    try {
      entries = await walk(root)
    } catch (error) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.CONNECTOR_FAILED, {
        connector: this.name,
        root,
        message: error instanceof Error ? error.message : String(error),
      })
    }
    const allowed = new Set(
      (this.options.extensions ?? (input.source.config?.extensions as string[] | undefined) ?? [...TEXT_EXTENSIONS])
        .map(extension => extension.startsWith(".") ? extension.toLowerCase() : `.${extension.toLowerCase()}`),
    )
    const maxBytes = this.options.maxBytes ?? 1_000_000
    const documents: ConnectorDocument[] = []
    let latest = 0
    for (const file of entries.sort()) {
      const extension = path.extname(file).toLowerCase()
      if (!allowed.has(extension)) continue
      const stats = await fs.stat(file)
      if (!stats.isFile()) continue
      if (stats.size > maxBytes) continue
      const content = await fs.readFile(file, "utf-8")
      const relative = path.relative(root, file).split(path.sep).join("/")
      const hash = sha256(content)
      latest = Math.max(latest, stats.mtimeMs)
      documents.push({
        externalId: relative,
        title: path.basename(file),
        content,
        mimeType: mimeFor(extension),
        uri: file,
        revision: String(stats.mtimeMs),
        hash,
        metadata: {size: stats.size, extension, path: relative},
      })
    }
    return {documents, cursor: `file:${latest}:${documents.length}`, hasMore: false}
  }
}

export interface UrlConnectorOptions {
  timeoutMs?: number
  maxBytes?: number
}

/** Single URL connector. Text is fetched through the platform fetch, never cached. */
export class UrlConnector implements KnowledgeConnector {
  readonly kind: SourceKind = "url"
  readonly name = "url"
  private readonly options: UrlConnectorOptions

  constructor(options: UrlConnectorOptions = {}) {
    this.options = options
  }

  async fetch(input: ConnectorFetchInput): Promise<ConnectorBatch> {
    const url = input.source.uri
    if (!url) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.SOURCE_INVALID, {field: "uri", sourceId: input.source.id})
    }
    const timeout = this.options.timeoutMs ?? 10_000
    let response: Response
    try {
      response = await fetch(url, {signal: AbortSignal.timeout(timeout)})
    } catch (error) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.CONNECTOR_FAILED, {
        connector: this.name,
        url,
        message: error instanceof Error ? error.message : String(error),
      })
    }
    if (!response.ok) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.CONNECTOR_FAILED, {
        connector: this.name,
        url,
        status: response.status,
      })
    }
    const content = await response.text()
    const maxBytes = this.options.maxBytes ?? 1_000_000
    if (Buffer.byteLength(content, "utf-8") > maxBytes) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.CONNECTOR_FAILED, {
        connector: this.name,
        url,
        hint: `Le document dépasse la limite de ${maxBytes} octets.`,
      })
    }
    const mimeType = response.headers.get("content-type")?.split(";")[0]?.trim() || "text/html"
    return {
      documents: [{
        externalId: url,
        title: titleFromUrl(url),
        content,
        mimeType,
        uri: url,
        revision: response.headers.get("etag") ?? undefined,
        hash: sha256(content),
        metadata: {contentType: mimeType},
      }],
      cursor: `url:${response.headers.get("etag") ?? sha256(content).slice(0, 16)}`,
      hasMore: false,
    }
  }
}

async function walk(root: string): Promise<string[]> {
  const entries = await fs.readdir(root, {withFileTypes: true})
  const files: string[] = []
  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue
    const target = path.join(root, entry.name)
    if (entry.isDirectory()) files.push(...await walk(target))
    else if (entry.isFile()) files.push(target)
  }
  return files
}

function mimeFor(extension: string): string {
  const map: Record<string, string> = {
    ".md": "text/markdown",
    ".markdown": "text/markdown",
    ".html": "text/html",
    ".htm": "text/html",
    ".json": "application/json",
    ".csv": "text/csv",
    ".xml": "application/xml",
    ".yml": "application/yaml",
    ".yaml": "application/yaml",
  }
  return map[extension] ?? "text/plain"
}

function titleFromUrl(url: string): string {
  try {
    const parsed = new URL(url)
    const last = parsed.pathname.split("/").filter(Boolean).pop()
    return decodeURIComponent(last ?? parsed.hostname)
  } catch {
    return url
  }
}

export interface ConnectorServiceOptions {
  now?: () => number
  emit?: (name: string, payload: Record<string, unknown>, context?: KnowledgeEventContext) => Promise<void>
  audit?: KnowledgeAuditService
  onOrphan?: (document: KnowledgeDocument) => Promise<void>
}

/**
 * Connector orchestration: registry, cursor, resync, dedupe hash, provenance,
 * orphan marking and source ACL propagation.
 */
export class ConnectorService {
  private readonly connectors = new Map<string, KnowledgeConnector>()
  private readonly now: () => number
  private readonly emit: NonNullable<ConnectorServiceOptions["emit"]>

  constructor(
    private readonly adapter: KnowledgeAdapter,
    private readonly config: KnowledgeConfig,
    private readonly options: ConnectorServiceOptions = {},
  ) {
    this.now = options.now ?? (() => Date.now())
    this.emit = options.emit ?? (async () => {})
    this.register(new MemoryConnector())
    this.register(new FileConnector({maxBytes: config.connectors.maxDocumentBytes}))
    this.register(new UrlConnector({timeoutMs: config.connectors.fetchTimeoutMs, maxBytes: config.connectors.maxDocumentBytes}))
  }

  register(connector: KnowledgeConnector): void {
    this.connectors.set(connector.kind, connector)
  }

  connector(kind: SourceKind): KnowledgeConnector | null {
    return this.connectors.get(kind) ?? null
  }

  connectorsList(): KnowledgeConnector[] {
    return [...this.connectors.values()]
  }

  async ensureCollection(input: {
    collectionId?: string
    name?: string
    tenantId?: string
  } = {}): Promise<Collection> {
    if (input.collectionId) {
      const collection = await this.adapter.getCollection(input.collectionId)
      if (!collection) {
        throw new KnowledgeError(KNOWLEDGE_ERRORS.COLLECTION_NOT_FOUND, {collectionId: input.collectionId})
      }
      this.assertTenant(collection.tenantId, input.tenantId)
      return collection
    }
    const name = input.name ?? this.config.vectorStores.collection
    const existing = await this.adapter.listCollections({tenantId: input.tenantId})
    const match = existing.find(collection => collection.name === name)
    if (match) return match
    const timestamp = new Date(this.now()).toISOString()
    const collection: Collection = {
      id: randomUUID(),
      tenantId: input.tenantId,
      name,
      embeddingModel: this.config.embeddings.model,
      embeddingDimensions: this.config.embeddings.dimensions,
      embeddingVersion: this.config.embeddings.version,
      strategy: this.config.chunking.strategy,
      chunkSize: this.config.chunking.chunkSize,
      chunkOverlap: this.config.chunking.overlap,
      vectorStore: this.config.vectorStores.provider,
      aclMode: this.config.permissions.aclMode,
      createdAt: timestamp,
      updatedAt: timestamp,
    }
    await this.adapter.createCollection(collection)
    return collection
  }

  async connectSource(input: ConnectSourceInput): Promise<Source> {
    this.assertCapability("connectors")
    const kind = input.kind ?? this.config.connectors.defaultKind
    if (!this.config.connectors.allowedKinds.includes(kind)) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.SOURCE_INVALID, {
        field: "kind",
        value: kind,
        allowed: this.config.connectors.allowedKinds,
      })
    }
    if (!input.name?.trim()) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.SOURCE_INVALID, {field: "name"})
    }
    if (!this.connector(kind)) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.CONNECTOR_NOT_FOUND, {kind})
    }
    const tenantId = input.tenantId ?? input.actor?.tenantId
    if (this.config.mode === "multi" && !tenantId) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.TENANT_REQUIRED, {resource: "source"})
    }
    if (input.actor?.tenantId && input.tenantId && input.actor.tenantId !== input.tenantId) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.TENANT_FORBIDDEN, {resource: "source"})
    }
    const collection = await this.ensureCollection({
      collectionId: input.collectionId,
      name: input.collection,
      tenantId,
    })
    const existing = (await this.adapter.listSources({tenantId})).find(source =>
      source.name === input.name.trim() && source.collectionId === collection.id && source.kind === kind,
    )
    if (existing) {
      existing.uri = input.uri ?? existing.uri
      existing.config = input.config ?? existing.config
      existing.acl = input.acl ?? existing.acl
      existing.freshnessDays = input.freshnessDays ?? existing.freshnessDays
      existing.metadata = input.metadata ?? existing.metadata
      existing.updatedAt = new Date(this.now()).toISOString()
      await this.adapter.updateSource(existing)
      return existing
    }

    const timestamp = new Date(this.now()).toISOString()
    const source: Source = {
      id: randomUUID(),
      tenantId,
      collectionId: collection.id,
      name: input.name.trim(),
      kind,
      uri: input.uri,
      connector: this.connector(kind)!.name,
      status: "connected",
      acl: input.acl ?? {...DEFAULT_ACL},
      freshnessDays: input.freshnessDays ?? this.config.freshness.ttlDays,
      config: input.config,
      metadata: input.metadata,
      documentCount: 0,
      createdAt: timestamp,
      updatedAt: timestamp,
    }
    await this.adapter.createSource(source)
    const context = this.context(source.tenantId, input.actor)
    await this.options.audit?.record({
      action: "source.connect",
      outcome: "success",
      resourceType: "source",
      resourceId: source.id,
      actor: context,
      context: {kind, collectionId: source.collectionId},
    })
    await this.emit("KnowledgeSourceConnected", {
      sourceId: source.id,
      collectionId: source.collectionId,
      kind: source.kind,
      name: source.name,
    }, context)
    return source
  }

  async getSource(id: string, tenantId?: string): Promise<Source> {
    const source = await this.adapter.getSource(id)
    if (!source) throw new KnowledgeError(KNOWLEDGE_ERRORS.SOURCE_NOT_FOUND, {sourceId: id})
    this.assertTenant(source.tenantId, tenantId)
    return source
  }

  async resolveSource(idOrName: string, tenantId?: string): Promise<Source> {
    const byId = await this.adapter.getSource(idOrName)
    if (byId) {
      this.assertTenant(byId.tenantId, tenantId)
      return byId
    }
    const matches = await this.adapter.listSources({tenantId})
    const byName = matches.find(source => source.name === idOrName)
    if (byName) return byName
    throw new KnowledgeError(KNOWLEDGE_ERRORS.SOURCE_NOT_FOUND, {sourceId: idOrName})
  }

  async listSources(filter: SourceFilter = {}): Promise<Source[]> {
    return this.adapter.listSources(filter)
  }

  async fetch(sourceId: string, tenantId?: string): Promise<{source: Source; batch: ConnectorBatch; cursor: ConnectorCursor | null}> {
    const source = await this.getSource(sourceId, tenantId)
    const connector = this.connector(source.kind)
    if (!connector) throw new KnowledgeError(KNOWLEDGE_ERRORS.CONNECTOR_NOT_FOUND, {kind: source.kind})
    const cursor = await this.adapter.getCursor(source.id)
    let batch: ConnectorBatch
    try {
      batch = await connector.fetch({source, cursor, tenantId: source.tenantId})
    } catch (error) {
      if (error instanceof KnowledgeError) throw error
      throw new KnowledgeError(KNOWLEDGE_ERRORS.CONNECTOR_FAILED, {
        connector: connector.name,
        message: error instanceof Error ? error.message : String(error),
      })
    }
    return {source, batch, cursor}
  }

  async resync(sourceId: string, options: {tenantId?: string; actor?: {actorId?: string; tenantId?: string; correlationId?: string}} = {}): Promise<ResyncResult> {
    this.assertCapability("connectors")
    const {source, batch, cursor} = await this.fetch(sourceId, options.tenantId)
    const tenantId = source.tenantId
    const context = this.context(tenantId, options.actor)
    source.status = "syncing"
    source.updatedAt = new Date(this.now()).toISOString()
    await this.adapter.updateSource(source)

    const existing = await this.adapter.listDocuments({sourceId: source.id, tenantId})
    const byExternalId = new Map(existing.map(document => [document.externalId, document]))
    const seen = new Set<string>()
    const timestamp = new Date(this.now()).toISOString()
    let created = 0
    let updated = 0
    let unchanged = 0

    for (const incoming of batch.documents) {
      const externalId = String(incoming.externalId ?? "").trim()
      if (!externalId) continue
      seen.add(externalId)
      const content = this.normalizeContent(incoming.content)
      const contentHash = incoming.hash ?? sha256(content)
      const previous = byExternalId.get(externalId)
      const classification = incoming.acl?.classification ?? source.acl.classification ?? "internal"
      if (previous) {
        const changed = previous.contentHash !== contentHash
        const revived = previous.status === "orphaned" || previous.status === "failed"
        if (!changed && !revived && previous.status === "indexed") {
          // A source ACL or classification change must propagate even when the
          // document content is unchanged.
          previous.acl = incoming.acl ?? source.acl
          previous.classification = classification
          previous.updatedAt = timestamp
          await this.adapter.updateDocument(previous)
          unchanged += 1
          continue
        }
        previous.title = incoming.title?.trim() || previous.title
        previous.content = content
        previous.contentHash = contentHash
        previous.mimeType = incoming.mimeType ?? previous.mimeType
        previous.language = incoming.language ?? previous.language
        previous.acl = incoming.acl ?? source.acl
        previous.classification = classification
        previous.provenance = {
          connector: source.connector,
          externalId,
          uri: incoming.uri,
          path: typeof incoming.metadata?.path === "string" ? incoming.metadata.path : previous.provenance.path,
          revision: incoming.revision,
          fetchedAt: timestamp,
          hash: contentHash,
        }
        previous.metadata = {...(previous.metadata ?? {}), ...(incoming.metadata ?? {})}
        if (changed) previous.version += 1
        previous.status = "pending"
        previous.updatedAt = timestamp
        await this.adapter.updateDocument(previous)
        updated += 1
        continue
      }
      const document: KnowledgeDocument = {
        id: randomUUID(),
        tenantId,
        sourceId: source.id,
        collectionId: source.collectionId,
        externalId,
        title: incoming.title?.trim() || externalId,
        mimeType: incoming.mimeType ?? "text/plain",
        language: incoming.language,
        content,
        contentHash,
        version: 1,
        status: "pending",
        pipelineVersion: this.config.ingestion.pipelineVersion,
        classification,
        acl: incoming.acl ?? source.acl,
        provenance: {
          connector: source.connector,
          externalId,
          uri: incoming.uri,
          path: typeof incoming.metadata?.path === "string" ? incoming.metadata.path : undefined,
          revision: incoming.revision,
          fetchedAt: timestamp,
          hash: contentHash,
        },
        metadata: incoming.metadata,
        chunkCount: 0,
        createdAt: timestamp,
        updatedAt: timestamp,
      }
      await this.adapter.createDocument(document)
      created += 1
    }

    const deleted = new Set(batch.deletedExternalIds ?? [])
    const orphaned: KnowledgeDocument[] = []
    for (const document of existing) {
      if (seen.has(document.externalId) && !deleted.has(document.externalId)) continue
      if (document.status === "orphaned") continue
      document.status = "orphaned"
      document.updatedAt = timestamp
      await this.adapter.updateDocument(document)
      await this.invalidateChunks(document.id, timestamp)
      orphaned.push(document)
      await this.options.onOrphan?.(document)
      await this.options.audit?.record({
        action: "source.resync",
        outcome: "success",
        resourceType: "document",
        resourceId: document.id,
        actor: context,
        context: {orphaned: true, externalId: document.externalId},
      })
      await this.emit("KnowledgeSourceOrphaned", {
        sourceId: source.id,
        documentId: document.id,
        externalId: document.externalId,
      }, context)
    }

    const nextCursor: ConnectorCursor = {
      id: cursor?.id ?? randomUUID(),
      tenantId,
      sourceId: source.id,
      value: batch.cursor,
      version: (cursor?.version ?? 0) + 1,
      lastSyncAt: timestamp,
      lastFullSyncAt: !batch.hasMore ? timestamp : cursor?.lastFullSyncAt,
      updatedAt: timestamp,
    }
    await this.adapter.upsertCursor(nextCursor)
    source.status = "ready"
    source.lastSyncedAt = timestamp
    source.documentCount = (await this.adapter.listDocuments({sourceId: source.id, tenantId}))
      .filter(document => document.status !== "orphaned").length
    source.updatedAt = timestamp
    await this.adapter.updateSource(source)

    await this.options.audit?.record({
      action: "source.resync",
      outcome: "success",
      resourceType: "source",
      resourceId: source.id,
      actor: context,
      context: {fetched: batch.documents.length, created, updated, unchanged, orphaned: orphaned.length},
    })
    await this.emit("KnowledgeSourceResynced", {
      sourceId: source.id,
      fetched: batch.documents.length,
      created,
      updated,
      unchanged,
      orphaned: orphaned.length,
    }, context)
    return {
      source,
      fetched: batch.documents.length,
      created,
      updated,
      unchanged,
      orphaned,
      cursor: nextCursor,
    }
  }

  async deleteSource(sourceId: string, options: {tenantId?: string; actor?: {actorId?: string; tenantId?: string; correlationId?: string}} = {}): Promise<{source: Source; orphaned: number}> {
    this.assertCapability("connectors")
    const source = await this.getSource(sourceId, options.tenantId)
    const documents = await this.adapter.listDocuments({sourceId: source.id, tenantId: source.tenantId})
    const timestamp = new Date(this.now()).toISOString()
    for (const document of documents) {
      document.status = "orphaned"
      document.updatedAt = timestamp
      await this.adapter.updateDocument(document)
      await this.invalidateChunks(document.id, timestamp)
      await this.options.onOrphan?.(document)
    }
    await this.adapter.deleteSource(source.id)
    const context = this.context(source.tenantId, options.actor)
    await this.options.audit?.record({
      action: "source.delete",
      outcome: "success",
      resourceType: "source",
      resourceId: source.id,
      actor: context,
      context: {orphaned: documents.length},
    })
    return {source, orphaned: documents.length}
  }

  private normalizeContent(content: string): string {
    const value = typeof content === "string" ? content : String(content ?? "")
    return normalizeText(value, this.config.ingestion.normalizeWhitespace)
  }

  private async invalidateChunks(documentId: string, timestamp: string): Promise<void> {
    const chunks = await this.adapter.listChunks({documentId, status: "active"})
    for (const chunk of chunks) {
      chunk.status = "invalidated"
      chunk.updatedAt = timestamp
      await this.adapter.updateChunk(chunk)
    }
  }

  private context(tenantId?: string, actor?: {actorId?: string; tenantId?: string; correlationId?: string}): KnowledgeEventContext {
    return {tenantId, actorId: actor?.actorId, correlationId: actor?.correlationId}
  }

  private assertCapability(capability: "connectors"): void {
    if (!this.config.capabilities.includes(capability)) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.CAPABILITY_DISABLED, {capability})
    }
  }

  private assertTenant(resourceTenant: string | undefined, requested?: string): void {
    if (resourceTenant !== undefined && requested !== undefined && resourceTenant !== requested) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.TENANT_FORBIDDEN, {resource: "source"})
    }
  }
}
