import {randomUUID} from "node:crypto"
import type {
  AclEntry,
  AclFilter,
  GrantAclInput,
  KnowledgeAdapter,
  KnowledgeActor,
  KnowledgeAuditEntry,
  KnowledgeConfig,
  KnowledgeDocument,
  KnowledgeEventContext,
  KnowledgePrincipal,
  KnowledgeAuditAction,
  RetrievalFilters,
  Source,
  SourceAcl,
  TenantResource,
} from "../types.ts"
import {KNOWLEDGE_ERRORS, KnowledgeError} from "../errors.ts"
import {KnowledgeAuditService} from "./audit.ts"

export interface PermissionContext {
  tenantId?: string
  contradictions: string[]
}

export interface PermissionServiceOptions {
  now?: () => number
  emit?: (name: string, payload: Record<string, unknown>, context?: KnowledgeEventContext) => Promise<void>
  audit?: KnowledgeAuditService
}

export interface EffectiveTenantInput {
  tenantId?: string
  principal?: KnowledgePrincipal
  actor?: KnowledgeActor
}

export class PermissionService {
  private readonly now: () => number
  private readonly emit: NonNullable<PermissionServiceOptions["emit"]>

  constructor(
    private readonly adapter: KnowledgeAdapter,
    private readonly config: KnowledgeConfig,
    private readonly options: PermissionServiceOptions = {},
  ) {
    this.now = options.now ?? (() => Date.now())
    this.emit = options.emit ?? (async () => {})
  }

  resolvePrincipal(principal?: KnowledgePrincipal, actor?: KnowledgeActor): KnowledgePrincipal {
    return {
      principalId: principal?.principalId ?? actor?.actorId,
      tenantId: principal?.tenantId ?? actor?.tenantId,
      organizationId: principal?.organizationId ?? actor?.organizationId,
      scopes: principal?.scopes ?? actor?.scopes,
      roles: principal?.roles,
    }
  }

  /**
   * The server is authoritative for the tenant. A client-supplied tenant that
   * contradicts the principal is ignored and audited; a missing tenant in
   * multi-tenant mode fails closed.
   */
  effectiveTenant(input: EffectiveTenantInput): PermissionContext {
    const serverTenant = input.principal?.tenantId ?? input.actor?.tenantId
    const requested = input.tenantId ?? input.actor?.tenantId
    const contradictions: string[] = []
    if (requested !== undefined && serverTenant !== undefined && requested !== serverTenant) {
      contradictions.push("tenantId")
    }
    const tenantId = serverTenant ?? requested
    if (this.config.mode === "multi" && !tenantId) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.TENANT_REQUIRED, {resource: "knowledge"})
    }
    return {tenantId, contradictions}
  }

  async recordContradiction(
    context: PermissionContext,
    principal: KnowledgePrincipal,
    filters: string[] = [],
    actor?: KnowledgeActor,
  ): Promise<void> {
    if (context.contradictions.length === 0) return
    if (this.config.permissions.auditContradictions) {
      await this.options.audit?.record({
        action: "retrieval.contradiction",
        outcome: "denied",
        resourceType: "retrieval",
        resourceId: "filter",
        actor: {tenantId: context.tenantId, actorId: actor?.actorId ?? principal.principalId, correlationId: actor?.correlationId},
        context: {
          attemptedTenantId: actor?.tenantId,
          authoritativeTenantId: context.tenantId,
          filters: [...context.contradictions, ...filters],
        },
      })
    }
    await this.emit("KnowledgeFilterContradiction", {
      principalId: principal.principalId,
      authoritativeTenantId: context.tenantId,
      attemptedTenantId: actor?.tenantId,
      filters: [...context.contradictions, ...filters],
    }, {tenantId: context.tenantId, actorId: principal.principalId, correlationId: actor?.correlationId})
  }

  /** Fail-closed tenant check shared by retrieval, citations and memory reads. */
  assertTenant(resourceTenant: string | undefined, tenantId: string | undefined): void {
    if (resourceTenant !== undefined && resourceTenant !== tenantId) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.PERMISSION_DENIED, {resource: "knowledge"})
    }
    if (resourceTenant === undefined && tenantId !== undefined && this.config.mode === "multi") {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.PERMISSION_DENIED, {resource: "knowledge"})
    }
  }

  tenantAllowed(resourceTenant: string | undefined, tenantId: string | undefined): boolean {
    if (resourceTenant !== undefined) return resourceTenant === tenantId
    if (this.config.mode === "multi" && tenantId !== undefined) return false
    return true
  }

  /**
   * Evaluate stored ACL entries first (deny wins), then the source ACL. An
   * absent ACL follows the configured aclMode; strict mode denies by default.
   */
  async canAccess(
    resource: TenantResource,
    principal?: KnowledgePrincipal,
    tenantId?: string,
  ): Promise<boolean> {
    const effectiveTenant = tenantId ?? principal?.tenantId
    if (!this.tenantAllowed(resource.tenantId, effectiveTenant)) return false
    if (!this.config.permissions.enforce) return true

    const entries = await this.adapter.listAcls({
      tenantId: resource.tenantId,
      sourceId: resource.sourceId,
      collectionId: resource.collectionId,
    })
    if (entries.length > 0) {
      let allowed = false
      for (const entry of entries) {
        if (!this.matches(entry, principal, effectiveTenant)) continue
        if (!entry.allow) return false
        allowed = true
      }
      return allowed
    }

    return this.evaluateAcl(resource.acl, principal, effectiveTenant)
  }

  evaluateAcl(acl: SourceAcl | undefined, principal?: KnowledgePrincipal, tenantId?: string): boolean {
    if (!acl) {
      if (this.config.permissions.aclMode === "strict") return false
      if (this.config.permissions.aclMode === "tenant") return tenantId !== undefined
      return true
    }
    switch (acl.visibility) {
      case "public":
        return true
      case "tenant":
        return tenantId !== undefined || this.config.mode === "single"
      case "organization":
        return Boolean(principal?.organizationId && acl.organizations?.includes(principal.organizationId))
      case "principal":
        return Boolean(principal?.principalId && acl.principals?.includes(principal.principalId))
      default:
        return false
    }
  }

  async filterDocuments(
    documents: KnowledgeDocument[],
    principal?: KnowledgePrincipal,
    tenantId?: string,
  ): Promise<KnowledgeDocument[]> {
    if (!this.config.permissions.enforce) {
      return documents.filter(document => this.tenantAllowed(document.tenantId, tenantId ?? principal?.tenantId))
    }
    const allowed: KnowledgeDocument[] = []
    for (const document of documents) {
      if (await this.canAccess(document, principal, tenantId)) allowed.push(document)
    }
    return allowed
  }

  async filterSources(sources: Source[], principal?: KnowledgePrincipal, tenantId?: string): Promise<Source[]> {
    const allowed: Source[] = []
    for (const source of sources) {
      if (await this.canAccess(source, principal, tenantId)) allowed.push(source)
    }
    return allowed
  }

  /** Agent memory records use the exact same tenant and ACL evaluation. */
  async readMemory<T extends TenantResource>(
    records: T[],
    principal?: KnowledgePrincipal,
    tenantId?: string,
  ): Promise<T[]> {
    const allowed: T[] = []
    for (const record of records) {
      if (await this.canAccess(record, principal, tenantId)) allowed.push(record)
    }
    return allowed
  }

  /** Merge client filters without ever letting them widen the server scope. */
  resolveFilters(
    serverFilters: RetrievalFilters | undefined,
    clientFilters: RetrievalFilters | undefined,
  ): RetrievalFilters {
    if (!clientFilters || !this.config.permissions.allowClientFilters) return {...(serverFilters ?? {})}
    const merged: RetrievalFilters = {...(serverFilters ?? {})}
    if (merged.sourceId === undefined && clientFilters.sourceId) merged.sourceId = clientFilters.sourceId
    if (merged.language === undefined && clientFilters.language) merged.language = clientFilters.language
    if (merged.classification === undefined && clientFilters.classification) merged.classification = clientFilters.classification
    if (merged.metadata === undefined && clientFilters.metadata) merged.metadata = {...clientFilters.metadata}
    if (clientFilters.sourceIds?.length) {
      merged.sourceIds = merged.sourceIds?.length
        ? merged.sourceIds.filter(sourceId => clientFilters.sourceIds!.includes(sourceId))
        : [...clientFilters.sourceIds]
    }
    return merged
  }

  async grant(input: GrantAclInput): Promise<AclEntry> {
    this.assertCapability("permissions")
    if (!input.sourceId && !input.collectionId) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.ACL_INVALID, {field: "sourceId/collectionId"})
    }
    if (input.scope === "principal" && !input.principalId) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.ACL_INVALID, {field: "principalId"})
    }
    if (input.scope === "organization" && !input.organizationId) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.ACL_INVALID, {field: "organizationId"})
    }
    const tenantId = input.tenantId ?? input.actor?.tenantId
    const timestamp = new Date(this.now()).toISOString()
    const existing = (await this.adapter.listAcls({tenantId, sourceId: input.sourceId, collectionId: input.collectionId}))
      .find(entry =>
        entry.scope === input.scope
        && entry.principalId === input.principalId
        && entry.organizationId === input.organizationId,
      )
    const entry: AclEntry = existing ?? {
      id: randomUUID(),
      tenantId,
      sourceId: input.sourceId,
      collectionId: input.collectionId,
      scope: input.scope,
      principalId: input.principalId,
      organizationId: input.organizationId,
      allow: input.allow ?? true,
      createdAt: timestamp,
      updatedAt: timestamp,
    }
    entry.allow = input.allow ?? entry.allow
    entry.updatedAt = timestamp
    if (existing) await this.adapter.updateAcl(entry)
    else await this.adapter.createAcl(entry)
    const context = {tenantId, actorId: input.actor?.actorId, correlationId: input.actor?.correlationId}
    await this.options.audit?.record({
      action: "acl.grant",
      outcome: "success",
      resourceType: "acl",
      resourceId: entry.id,
      actor: context,
      context: {scope: entry.scope, allow: entry.allow, sourceId: entry.sourceId, collectionId: entry.collectionId},
    })
    return entry
  }

  async listAcls(filter: AclFilter = {}): Promise<AclEntry[]> {
    return this.adapter.listAcls(filter)
  }

  async auditDenied(input: {
    principal?: KnowledgePrincipal
    tenantId?: string
    action?: KnowledgeAuditAction
    resourceType?: string
    resourceId?: string
    reason?: string
  }): Promise<void> {
    const context = {tenantId: input.tenantId, actorId: input.principal?.principalId}
    await this.options.audit?.record({
      action: input.action ?? "retrieval.deny",
      outcome: "denied",
      resourceType: input.resourceType ?? "retrieval",
      resourceId: input.resourceId ?? "query",
      actor: context,
      context: {reason: input.reason ?? "acl"},
    })
    await this.emit("KnowledgePermissionsDenied", {
      principalId: input.principal?.principalId,
      resourceType: input.resourceType ?? "retrieval",
      resourceId: input.resourceId ?? "query",
      reason: input.reason ?? "acl",
    }, context)
  }

  /** Convenience for tests and Studio: returns the audit trail of a tenant. */
  async auditTrail(tenantId?: string): Promise<KnowledgeAuditEntry[]> {
    return this.adapter.listAudit({tenantId})
  }

  private matches(entry: AclEntry, principal?: KnowledgePrincipal, tenantId?: string): boolean {
    switch (entry.scope) {
      case "public":
        return true
      case "tenant":
        return entry.tenantId === undefined || entry.tenantId === tenantId
      case "organization":
        return Boolean(principal?.organizationId && entry.organizationId === principal.organizationId)
      case "principal":
        return Boolean(principal?.principalId && entry.principalId === principal.principalId)
      default:
        return false
    }
  }

  private assertCapability(capability: "permissions"): void {
    if (!this.config.capabilities.includes(capability)) {
      throw new KnowledgeError(KNOWLEDGE_ERRORS.CAPABILITY_DISABLED, {capability})
    }
  }
}
