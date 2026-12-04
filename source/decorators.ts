import "reflect-metadata"
import type {ClassificationLevel, ChunkStrategy, RetrievalStrategy, SourceKind} from "./types.ts"

export interface SourceBoundOptions {
  kind?: SourceKind
  collection?: string
  freshnessDays?: number
}

export interface SourceBoundMetadata extends SourceBoundOptions {
  property: string
}

const SOURCE_METADATA = Symbol.for("@raiton/knowledge:source-bound")

/** Bind an entity property to a knowledge source, kind or collection. */
export function SourceBound(options: SourceBoundOptions = {}): PropertyDecorator {
  return (target: object, propertyKey: string | symbol) => {
    if (typeof propertyKey !== "string") return
    const fields = sourceBoundFields(target.constructor)
    fields[propertyKey] = {...options, property: propertyKey}
    Reflect.defineMetadata(SOURCE_METADATA, fields, target.constructor)
  }
}

export function sourceBoundFields(target: Function): Record<string, SourceBoundMetadata> {
  return {...(Reflect.getMetadata(SOURCE_METADATA, target) ?? {})}
}

export interface ClassifiedDocumentOptions {
  level: ClassificationLevel
  redact?: boolean
  purpose?: string
}

export interface ClassifiedDocumentMetadata extends ClassifiedDocumentOptions {
  property: string
}

const CLASSIFIED_METADATA = Symbol.for("@raiton/knowledge:classified-document")

/**
 * Mark a property as a classified knowledge document. The decorator records
 * metadata only: ingestion reads it to apply classification, redaction and
 * compliance hooks before indexing.
 */
export function ClassifiedDocument(options: ClassifiedDocumentOptions): PropertyDecorator {
  return (target: object, propertyKey: string | symbol) => {
    if (typeof propertyKey !== "string") return
    const fields = classifiedDocumentFields(target.constructor)
    fields[propertyKey] = {...options, property: propertyKey}
    Reflect.defineMetadata(CLASSIFIED_METADATA, fields, target.constructor)
  }
}

export function classifiedDocumentFields(target: Function): Record<string, ClassifiedDocumentMetadata> {
  return {...(Reflect.getMetadata(CLASSIFIED_METADATA, target) ?? {})}
}

export interface FreshnessOptions {
  ttlDays: number
  graceHours?: number
  invalidateOnEvent?: boolean
}

export interface FreshnessMetadata extends FreshnessOptions {
  property: string
}

const FRESHNESS_METADATA = Symbol.for("@raiton/knowledge:freshness")

/** Declare the freshness policy consumed by the freshness sweep and generator. */
export function Freshness(options: FreshnessOptions): PropertyDecorator {
  return (target: object, propertyKey: string | symbol) => {
    if (typeof propertyKey !== "string") return
    const fields = freshnessFields(target.constructor)
    fields[propertyKey] = {...options, property: propertyKey}
    Reflect.defineMetadata(FRESHNESS_METADATA, fields, target.constructor)
  }
}

export function freshnessFields(target: Function): Record<string, FreshnessMetadata> {
  return {...(Reflect.getMetadata(FRESHNESS_METADATA, target) ?? {})}
}

export interface RetrievalScopedOptions {
  collection?: string
  strategy?: ChunkStrategy | RetrievalStrategy
  topK?: number
  threshold?: number
}

export interface RetrievalScopedMetadata extends RetrievalScopedOptions {
  property: string
}

const RETRIEVAL_METADATA = Symbol.for("@raiton/knowledge:retrieval-scoped")

/** Bind a field to a collection, strategy and retrieval scope. */
export function RetrievalScoped(options: RetrievalScopedOptions = {}): PropertyDecorator {
  return (target: object, propertyKey: string | symbol) => {
    if (typeof propertyKey !== "string") return
    const fields = retrievalScopedFields(target.constructor)
    fields[propertyKey] = {...options, property: propertyKey}
    Reflect.defineMetadata(RETRIEVAL_METADATA, fields, target.constructor)
  }
}

export function retrievalScopedFields(target: Function): Record<string, RetrievalScopedMetadata> {
  return {...(Reflect.getMetadata(RETRIEVAL_METADATA, target) ?? {})}
}
