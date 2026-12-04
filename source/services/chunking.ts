import {randomUUID} from "node:crypto"
import type {
  Chunk,
  ChunkDraft,
  ChunkStrategy,
  Collection,
  KnowledgeConfig,
  KnowledgeDocument,
} from "../types.ts"
import {KNOWLEDGE_ERRORS, KnowledgeError} from "../errors.ts"
import {normalizeText, sha256, shortHash} from "./util.ts"

export interface ChunkingOptions {
  strategy?: ChunkStrategy
  chunkSize?: number
  overlap?: number
  maxChunkSize?: number
  preserveHeadings?: boolean
  now?: () => number
}

export class ChunkingService {
  private readonly now: () => number

  constructor(
    private readonly config: KnowledgeConfig,
    options: ChunkingOptions = {},
  ) {
    this.now = options.now ?? (() => Date.now())
  }

  split(
    content: string,
    options: ChunkingOptions = {},
  ): ChunkDraft[] {
    const strategy = options.strategy ?? this.config.chunking.strategy
    const chunkSize = options.chunkSize ?? this.config.chunking.chunkSize
    const overlap = Math.min(options.overlap ?? this.config.chunking.overlap, chunkSize - 1)
    const maxChunkSize = options.maxChunkSize ?? this.config.chunking.maxChunkSize
    const preserveHeadings = options.preserveHeadings ?? this.config.chunking.preserveHeadings
    const normalized = normalizeText(content, this.config.ingestion.normalizeWhitespace)

    if (!normalized) return []
    this.validateSettings(chunkSize, overlap, maxChunkSize)

    let drafts: ChunkDraft[]
    if (strategy === "heading" && preserveHeadings) {
      drafts = this.headingDrafts(normalized, chunkSize, overlap)
    } else if (strategy === "sentence") {
      drafts = this.sentenceDrafts(normalized, chunkSize, overlap)
    } else {
      drafts = this.fixedDrafts(normalized, chunkSize, overlap)
    }

    for (const [index, draft] of drafts.entries()) {
      draft.index = index
      if (draft.content.length > maxChunkSize) {
        throw new KnowledgeError(KNOWLEDGE_ERRORS.CHUNK_INVALID, {
          field: "maxChunkSize",
          length: draft.content.length,
          max: maxChunkSize,
          strategy,
        })
      }
      if (!draft.content.trim()) {
        throw new KnowledgeError(KNOWLEDGE_ERRORS.CHUNK_INVALID, {field: "content", hint: "Un passage vide ne peut pas être indexé."})
      }
    }
    return drafts
  }

  /** Build persisted chunks for a document without writing them. */
  chunkDocument(
    document: KnowledgeDocument,
    collection: Collection,
    options: ChunkingOptions = {},
  ): Chunk[] {
    const strategy = options.strategy ?? collection.strategy
    const drafts = this.split(document.content, {
      strategy,
      chunkSize: collection.chunkSize,
      overlap: collection.chunkOverlap,
      maxChunkSize: this.config.chunking.maxChunkSize,
      preserveHeadings: this.config.chunking.preserveHeadings,
    })
    const timestamp = new Date(this.now()).toISOString()
    return drafts.map(draft => {
      const contentHash = sha256(draft.content)
      const id = `chunk_${shortHash(`${document.id}:${draft.index}:${contentHash}:${strategy}`, 24)}`
      return {
        id,
        tenantId: document.tenantId,
        documentId: document.id,
        sourceId: document.sourceId,
        collectionId: document.collectionId,
        index: draft.index,
        content: draft.content,
        contentHash,
        offset: draft.offset,
        length: draft.content.length,
        strategy,
        heading: draft.heading,
        status: "active",
        metadata: {
          ...(document.metadata ?? {}),
          ...(draft.metadata ?? {}),
          documentTitle: document.title,
          documentVersion: document.version,
          sourceExternalId: document.externalId,
        },
        createdAt: timestamp,
        updatedAt: timestamp,
      } satisfies Chunk
    })
  }

  /** Split a list of documents deterministically, useful for generators and tests. */
  chunkDocuments(document: KnowledgeDocument, collection: Collection): Chunk[] {
    return this.chunkDocument(document, collection)
  }

  private fixedDrafts(content: string, size: number, overlap: number): ChunkDraft[] {
    const drafts: ChunkDraft[] = []
    let start = 0
    while (start < content.length) {
      const end = Math.min(start + size, content.length)
      const raw = content.slice(start, end)
      const leading = raw.length - raw.trimStart().length
      const text = raw.trim()
      if (text) {
        drafts.push({content: text, offset: start + leading, index: drafts.length})
      }
      if (end >= content.length) break
      const next = end - overlap
      start = next > start ? next : end
    }
    return drafts
  }

  private headingDrafts(content: string, size: number, overlap: number): ChunkDraft[] {
    const lines = content.split("\n")
    const offsets: number[] = []
    let cursor = 0
    for (const line of lines) {
      offsets.push(cursor)
      cursor += line.length + 1
    }
    const sections: Array<{heading?: string; headingOffset: number; start: number; end: number}> = []
    let current: {heading?: string; headingOffset: number; start: number} | null = null
    for (const [index, line] of lines.entries()) {
      const match = /^(#{1,6})\s+(.*)$/.exec(line.trim())
      if (match) {
        if (current) sections.push({...current, end: offsets[index]})
        current = {
          heading: match[2].trim(),
          headingOffset: offsets[index],
          start: offsets[index] + line.length + 1,
        }
      }
    }
    if (current) sections.push({...current, end: content.length})
    if (sections.length === 0) return this.fixedDrafts(content, size, overlap)

    const drafts: ChunkDraft[] = []
    const preambleEnd = sections[0].headingOffset
    const preamble = content.slice(0, preambleEnd).trim()
    if (preamble) drafts.push({content: preamble, offset: 0, index: drafts.length})
    for (const section of sections) {
      const body = content.slice(section.start, section.end).trim()
      if (!body) continue
      if (body.length <= size) {
        const offset = content.indexOf(body, section.start)
        drafts.push({
          content: body,
          offset: offset >= 0 ? offset : section.start,
          index: drafts.length,
          heading: section.heading,
        })
        continue
      }
      const sectionDrafts = this.fixedDrafts(body, size, overlap)
      for (const draft of sectionDrafts) {
        drafts.push({
          ...draft,
          index: drafts.length,
          offset: draft.offset + section.start,
          heading: section.heading,
        })
      }
    }
    return drafts
  }

  private sentenceDrafts(content: string, size: number, overlap: number): ChunkDraft[] {
    const sentences: Array<{text: string; offset: number}> = []
    const regex = /[^.!?\n]+[.!?]+(?:[ \t]+|$)|\S[^.!?\n]*$/gu
    let match: RegExpExecArray | null
    while ((match = regex.exec(content)) !== null) {
      const text = match[0].trim()
      if (text) sentences.push({text, offset: match.index + match[0].indexOf(text)})
      if (match.index === regex.lastIndex) regex.lastIndex += 1
    }
    if (sentences.length === 0) return this.fixedDrafts(content, size, overlap)

    const drafts: ChunkDraft[] = []
    let buffer: Array<{text: string; offset: number}> = []
    let bufferedLength = 0
    let lastEmittedEnd = -1

    const flush = (): void => {
      if (buffer.length === 0) return
      const first = buffer[0]
      const last = buffer[buffer.length - 1]
      const raw = content.slice(first.offset, last.offset + last.text.length)
      drafts.push({content: raw.trim(), offset: first.offset, index: drafts.length})
      lastEmittedEnd = last.offset + last.text.length
      const tail: Array<{text: string; offset: number}> = []
      let tailLength = 0
      for (let index = buffer.length - 1; index >= 0; index -= 1) {
        const sentence = buffer[index]
        if (tailLength + sentence.text.length > overlap) break
        tail.unshift(sentence)
        tailLength += sentence.text.length
      }
      if (tail.length === buffer.length) {
        buffer = []
        bufferedLength = 0
      } else {
        buffer = tail
        bufferedLength = tailLength
      }
    }

    for (const sentence of sentences) {
      if (buffer.length > 0 && bufferedLength + sentence.text.length > size) {
        flush()
      }
      buffer.push(sentence)
      bufferedLength += sentence.text.length
      if (bufferedLength >= size) {
        flush()
      }
    }
    const bufferEnd = buffer.length > 0 ? buffer[buffer.length - 1].offset + buffer[buffer.length - 1].text.length : -1
    if (buffer.length > 0 && bufferEnd > lastEmittedEnd) flush()
    return drafts
  }

  private validateSettings(chunkSize: number, overlap: number, maxChunkSize: number): void {
    if (!Number.isFinite(chunkSize) || chunkSize < 32) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.CHUNK_INVALID, {field: "chunkSize", value: chunkSize, min: 32})
    }
    if (!Number.isFinite(overlap) || overlap < 0 || overlap >= chunkSize) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.CHUNK_INVALID, {field: "overlap", value: overlap, max: chunkSize - 1})
    }
    if (!Number.isFinite(maxChunkSize) || maxChunkSize < chunkSize) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.CHUNK_INVALID, {field: "maxChunkSize", value: maxChunkSize, min: chunkSize})
    }
  }

  /** Exposed for deterministic identifiers in ingestion jobs. */
  newChunkId(documentId: string, index: number, contentHash: string, strategy: ChunkStrategy): string {
    return `chunk_${shortHash(`${documentId}:${index}:${contentHash}:${strategy}`, 24)}`
  }

  newJobId(): string {
    return `job_${randomUUID()}`
  }
}
