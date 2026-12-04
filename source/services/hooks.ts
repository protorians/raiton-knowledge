import type {KnowledgeModuleHooks} from "../types.ts"

/** Registry of ecosystem hooks. Hooks are optional and never replace core guards. */
export class KnowledgeHookRegistry {
  private readonly hooks = new Map<string, KnowledgeModuleHooks>()

  register(hook: KnowledgeModuleHooks): () => void {
    this.hooks.set(hook.module, hook)
    return () => this.hooks.delete(hook.module)
  }

  unregister(module: string): void {
    this.hooks.delete(module)
  }

  list(): KnowledgeModuleHooks[] {
    return [...this.hooks.values()]
  }

  get(module: string): KnowledgeModuleHooks | null {
    return this.hooks.get(module) ?? null
  }

  clear(): void {
    this.hooks.clear()
  }
}
