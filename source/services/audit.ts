import {randomUUID} from "node:crypto"
import type {
  AuditFilter,
  KnowledgeAdapter,
  KnowledgeAuditAction,
  KnowledgeAuditEntry,
  KnowledgeErrorOutcome,
  KnowledgeEventContext,
} from "../types.ts"
import {KNOWLEDGE_ERRORS, KnowledgeError} from "../errors.ts"

export interface AuditRecordInput {
  action: KnowledgeAuditAction
  outcome: KnowledgeErrorOutcome
  resourceType: string
  resourceId: string
  context?: Record<string, unknown>
  actor?: KnowledgeEventContext
}

export class KnowledgeAuditService {
  constructor(
    private readonly adapter: KnowledgeAdapter,
    private readonly now: () => number = () => Date.now(),
  ) {}

  async record(input: AuditRecordInput): Promise<KnowledgeAuditEntry> {
    const entry: KnowledgeAuditEntry = {
      id: randomUUID(),
      action: input.action,
      outcome: input.outcome,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      tenantId: input.actor?.tenantId,
      actorId: input.actor?.actorId,
      correlationId: input.actor?.correlationId,
      context: sanitizeContext(input.context),
      occurredAt: new Date(this.now()).toISOString(),
    }
    await this.adapter.appendAudit(entry)
    return entry
  }

  async list(filter: AuditFilter = {}): Promise<KnowledgeAuditEntry[]> {
    return this.adapter.listAudit(filter)
  }

  async requireEnabled(): Promise<void> {
    // Audit is mandatory: it is the substrate of every retrieval decision.
    if (!this.adapter) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.ADAPTER_MISSING)
    }
  }
}

const SECRET_KEY = /(secret|password|passwd|token|authorization|api[-_]?key|private[-_]?key|credential|content|snippet)/i

/** Remove obvious secret and document material from an audit context. */
export function sanitizeContext(value: unknown, depth = 0): Record<string, unknown> | undefined {
  if (value === null || value === undefined) return undefined
  if (depth > 4) return {truncated: true}
  if (Array.isArray(value)) {
    return {items: value.slice(0, 100).map(item => sanitizeValue(item, depth + 1))} as Record<string, unknown>
  }
  if (typeof value !== "object") return {value: sanitizeValue(value, depth + 1)} as Record<string, unknown>
  const result: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_KEY.test(key)) {
      result[key] = "[REDACTED]"
    } else {
      result[key] = sanitizeValue(item, depth + 1)
    }
  }
  return result
}

function sanitizeValue(value: unknown, depth: number): unknown {
  if (value === null || value === undefined) return value
  if (typeof value === "string") return value.length > 300 ? `${value.slice(0, 300)}…` : value
  if (typeof value !== "object") return value
  if (depth > 4) return "[TRUNCATED]"
  if (Array.isArray(value)) return value.slice(0, 100).map(item => sanitizeValue(item, depth + 1))
  const result: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    result[key] = SECRET_KEY.test(key) ? "[REDACTED]" : sanitizeValue(item, depth + 1)
  }
  return result
}
