import "reflect-metadata"
import {MemoryKnowledgeAdapter} from "../source/adapters/memory.ts"
import {KnowledgeKernel, KnowledgeRuntime, createKnowledgeKernel} from "../source/kernel.ts"
import {
  IMPLEMENTED_CAPABILITIES,
  type ConnectorDocument,
  type EmbeddingProvider,
  type KnowledgeAdapter,
  type KnowledgeConfigInput,
  type VectorStore,
} from "../source/types.ts"

export class TestClock {
  current: number

  constructor(start = Date.parse("2026-01-01T00:00:00.000Z")) {
    this.current = start
  }

  now = (): number => this.current

  advance(ms: number): number {
    this.current += ms
    return this.current
  }
}

export function config(input: KnowledgeConfigInput = {}): KnowledgeConfigInput {
  return {
    mode: "single",
    capabilities: [...IMPLEMENTED_CAPABILITIES],
    ...input,
  }
}

export interface KernelHarness {
  kernel: KnowledgeKernel
  adapter: MemoryKnowledgeAdapter
  clock: TestClock
}

export function makeKernel(
  input: KnowledgeConfigInput = {},
  options: {
    adapter?: KnowledgeAdapter
    embeddingProvider?: EmbeddingProvider
    vectorStore?: VectorStore
    clock?: TestClock
  } = {},
): KernelHarness {
  const adapter = options.adapter instanceof MemoryKnowledgeAdapter ? options.adapter : new MemoryKnowledgeAdapter()
  const clock = options.clock ?? new TestClock()
  const kernel = createKnowledgeKernel(config(input), {
    adapter: options.adapter ?? adapter,
    embeddingProvider: options.embeddingProvider,
    vectorStore: options.vectorStore,
    now: clock.now,
  })
  KnowledgeRuntime.use(kernel)
  return {kernel, adapter, clock}
}

export function doc(
  externalId: string,
  content: string,
  overrides: Partial<ConnectorDocument> = {},
): ConnectorDocument {
  return {
    externalId,
    title: overrides.title ?? externalId,
    content,
    mimeType: overrides.mimeType ?? "text/plain",
    ...overrides,
  }
}

export const VACATION = "Employees receive 25 days of paid vacation each year. Vacation requests must be approved by a manager before booking."
export const SECURITY = "All production secrets must be rotated every 90 days. Never log a token or a private key."
export const ONBOARDING = "New employees complete onboarding during their first week, including security training."

export function clean(): void {
  KnowledgeRuntime.reset()
}
