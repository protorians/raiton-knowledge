# @raiton/knowledge — Connaissance & RAG

[English](./README.md) | **Français**

> Connecteurs, ingestion, chunking, embeddings, vector stores, retrieval hybride, citations, permissions et fraîcheur.

**Famille** : IA & Agents  
**Framework cible** : Raiton `6.22.0-beta.48`

## Objectif

`@raiton/knowledge` porte la couche connaissance de l'écosystème Raiton. Il connecte
des sources documentaires, exécute un pipeline d'ingestion versionné, découpe et
embedde le contenu, stocke les vecteurs via des adaptateurs remplaçables et répond
aux questions avec des citations vérifiables. Il alimente le RAG de `@raiton/ai`,
la mémoire de `@raiton/agents` et la recherche produit de `@raiton/search` sans
embarquer de LLM, de base vectorielle ou d'ORM dans son cœur.

## Démarrage rapide

```bash
bun install
bun run typecheck
bun test tests
bun source/bin/index.ts knowledge init --preset local
bun source/bin/index.ts knowledge doctor --json
```

```ts
import "reflect-metadata"
import {
  KnowledgeKernel,
  KnowledgeRuntime,
  MemoryConnector,
  MemoryKnowledgeAdapter,
  createKnowledgeKernel,
} from "@raiton/knowledge"

const adapter = new MemoryKnowledgeAdapter()
const kernel: KnowledgeKernel = createKnowledgeKernel({}, {adapter})
KnowledgeRuntime.use(kernel)

kernel.connectors.register(new MemoryConnector([
  {
    externalId: "handbook/vacation",
    title: "Politique de congés",
    content: "Les employés disposent de 25 jours de congés payés par an. Les demandes sont validées par un manager.",
    uri: "https://example.com/handbook/vacation",
  },
]))

const source = await kernel.connectors.connectSource({name: "handbook", kind: "memory"})
const ingestion = await kernel.ingest({sourceId: source.id})

const answer = await kernel.search({
  query: "Combien de jours de congés payés ?",
  principal: {principalId: "alice", tenantId: "acme"},
})

console.log(answer.results[0].content)
console.log(answer.citations[0].sourceName, answer.citations[0].documentVersion)
```

Depuis la CLI, un dossier est connecté et ingéré en une commande :

```bash
bun source/bin/index.ts knowledge ingest --source ./docs --json
bun source/bin/index.ts knowledge search --query "politique de congés" --json
```

> La CLI autonome utilise l'adaptateur mémoire par défaut : l'état ne survit pas
> à un nouveau processus. Générez un adaptateur de persistance avec
> `knowledge generate` et injectez-le dans l'application hôte pour une
> persistance entre commandes, ou utilisez l'API de service dans le même
> processus. Cela garde les démonstrations et les tests déterministes sans
> prétendre persister des données.

## Capacités

| Capacité | Ce qu'elle apporte | Dépend de | État |
|---|---|---|---|
| `connectors` | Sources fichiers, URLs, mémoire, stockage, bases, CMS et SaaS avec curseur, reprise, provenance et détection d'orphelins. | foundation | Implémentée |
| `ingestion` | Pipeline versionné, observable et idempotent : normalisation, validation, déduplication, chunking, embedding et indexation. | connectors | Implémentée |
| `chunking` | Stratégies fixe, structurelle et par phrases avec recouvrement, taille maximale et conservation des métadonnées. | ingestion | Implémentée |
| `embeddings` | Fournisseur remplaçable, versionnement du modèle, validation des dimensions et recalcul contrôlé. | ingestion | Implémentée |
| `vector-stores` | Contrat de store vectoriel, store mémoire et descripteurs pgvector, Qdrant, Weaviate et Pinecone. | embeddings | Implémentée |
| `retrieval` | Recherche hybride texte + vecteurs, filtres serveur, seuils, rerank déterministe et secours explicite. | vector-stores | Implémentée |
| `citations` | Citations vérifiables avec source, document, version, passage, fraîcheur et confiance. | retrieval | Implémentée |
| `permissions` | Filtrage par principal, organisation, tenant et ACL de source avant scoring ; audit des contradictions client. | retrieval | Implémentée |
| `freshness` | TTL, invalidation événementielle, réindexation due, diagnostic du retard et détection de dérive. | ingestion | Implémentée |
| `foundation` | Validation de configuration, adaptateur, plugin, santé, CQRS, HTTP, MCP, CLI, Studio et kit de persistance. | — | Implémentée |

Une capacité désactivée ne monte ni route, ni table, ni commande, ni outil MCP, ni
consommateur. Le graphe est résolu automatiquement : activer `retrieval` active
aussi `vector-stores`, `embeddings`, `ingestion`, `connectors` et `foundation`.

## Artifact Bridge

Le Bolt se consomme via l'**Artifact Bridge** Raiton, chemin d'intégration par défaut. Son `package.json` déclare :

```json
"raiton": { "artifacts": "./source/artifacts.ts" }
```

Le bridge découvre et monte `KnowledgePlugin`, les handlers CQRS, les événements, les contrats HTTP, `KnowledgeMcpServer`, les outils d'agents, les ressources Studio et les descripteurs de jobs. Le code applicatif n'appelle pas `app.register(new KnowledgePlugin())` et ne câble aucune surface à la main. Le plugin programmatique reste disponible via `@raiton/knowledge/plugin` pour les intégrations hors bridge.

## Surfaces

- **REST** — contrats schema-first dans `KNOWLEDGE_HTTP_CONTRACTS`, avec méthode, chemin et scopes.
- **GraphQL** — métadonnées optionnelles dans `KNOWLEDGE_GRAPHQL_FIELDS`, déléguées aux mêmes handlers.
- **MCP** — `knowledge.search`, `knowledge.ingest`, `knowledge.collections`, `knowledge.reindex`.
- **CLI** — `raiton knowledge init|doctor|capabilities|ingest|search|reindex|generate`.
- **Studio** — `KNOWLEDGE_STUDIO_RESOURCES`, générées depuis les contrats, sans UI admin parallèle.
- **Agents** — `KNOWLEDGE_AGENT_TOOLS` avec scopes, sans couplage à un fournisseur de modèle.

Chaque surface délègue à un seul handler CQRS et aux mêmes gardes. REST, GraphQL,
MCP, CLI et Studio ne dupliquent jamais la résolution de tenant, l'ACL, les
citations ou le scoring.

## Responsabilités vs Raiton

| Sujet | Propriétaire |
|---|---|
| Auth, principaux, organisations | `@raiton/auth` |
| Modèles d'embedding et de rerank | `@raiton/ai` |
| Recherche produit | `@raiton/search` |
| Fichiers et stockage objet | `@raiton/storage` |
| Mémoire et outils d'agents | `@raiton/agents` |
| Classification, rétention, DSR | `@raiton/compliance` |
| Queue, outbox, cache, scheduler | Runtime Raiton |
| Base de données et migrations | Projet hôte / adaptateur généré |
| Connecteurs, ingestion, chunking, contrats vectoriels, retrieval, citations, fraîcheur | `@raiton/knowledge` |

## Configuration

`raiton knowledge init` écrit `raiton-knowledge.config.json` (versionné avec
`configVersion: 1`) et un plan de persistance. `raiton.config.ts` est également lu
sous la clé `knowledge`.

```json
{
  "configVersion": 1,
  "mode": "multi",
  "capabilities": ["connectors", "ingestion", "chunking", "embeddings", "vector-stores", "retrieval", "citations", "permissions", "freshness"],
  "embeddings": {"provider": "deterministic", "model": "raiton-hash", "version": "1", "dimensions": 64, "batchSize": 32},
  "vectorStores": {"provider": "memory", "collection": "default", "metric": "cosine"},
  "retrieval": {"topK": 5, "maxTopK": 50, "threshold": 0.05, "strategy": "hybrid", "rerank": true, "lexicalWeight": 0.45, "vectorWeight": 0.55, "fallback": "none"},
  "permissions": {"aclMode": "source", "enforce": true, "auditContradictions": true, "allowClientFilters": true},
  "freshness": {"ttlDays": 30, "reindexGraceHours": 24, "driftThresholdDays": 7, "maxStalenessDays": 90}
}
```

Préréglages : `local` (mono-tenant, mémoire), `team` (multi-tenant, topK plus
large), `regulated` (multi-tenant, ACL stricte, abandon en cas d'échec
d'ingestion, seuils de qualité plus élevés). La validation est fail-closed :
capacité inconnue, valeur hors bornes, dimensions d'embedding invalides,
fournisseur non supporté ou adaptateur incomplet bloquent le démarrage.

## Implémentation livrée

- `source/types.ts` — graphe de capacités, modèle de domaine, contrats d'adaptateur, d'embedding et de store.
- `source/config.ts` — valeurs par défaut, préréglages, résolution des dépendances, validation, chargement JSON/TS.
- `source/kernel.ts` — `KnowledgeKernel`, `KnowledgeRuntime`, câblage des services, santé et événements.
- `source/services/` — connecteurs, ingestion, chunking, embeddings, vector stores, retrieval, citations, permissions, fraîcheur, qualité, audit et hooks.
- `source/adapters/memory.ts` — adaptateur mémoire tenant-aware pour toutes les entités.
- `source/cqrs/` — une commande/requête par action et handlers Raiton.
- `source/http/`, `source/mcp/`, `source/agents/`, `source/studio/`, `source/graphql/` — surfaces publiques.
- `source/jobs.ts` — descripteurs des jobs d'ingestion, lots d'embeddings, réindexation, balayage de fraîcheur et mesure de qualité.
- `source/persistence/` — modèle canonique, SQL PostgreSQL/MySQL/SQLite et squelettes d'adaptateurs ORM.
- `source/cli/` + `source/commands/` + `source/bin/` — `raiton knowledge` et `raiton-knowledge`.
- `source/plugin.ts` — `@Plugin({name: "raiton-knowledge"})` idempotent avec injection d'adaptateur, de fournisseur d'embedding et de store vectoriel.

## Persistance et adaptateurs

Le cœur n'importe ni ORM ni client de base. `KnowledgeAdapter` est le contrat de
persistance ; `MemoryKnowledgeAdapter` est fourni pour les tests, les démonstrations
et les évaluations d'agents. Générez un schéma et un squelette d'adaptateur :

```bash
bun source/bin/index.ts knowledge generate --orm prisma --dialect postgres --out source/database
```

Le SQL généré crée `knowledge_collections`, `knowledge_sources`,
`knowledge_documents`, `knowledge_chunks`, `knowledge_embeddings`,
`knowledge_citations`, `knowledge_index_jobs`, `knowledge_cursors`,
`knowledge_acl`, `knowledge_audit` et `knowledge_quality`. L'adaptateur généré
nomme chaque opération manquante : un adaptateur incomplet échoue avant la
première requête.

## Embeddings et vector stores

`EmbeddingProvider` est injecté. `DeterministicEmbeddingProvider` est réservé aux
tests et au développement local ; la production injecte un fournisseur
`@raiton/ai`. Modèle et version sont stockés sur chaque embedding et chaque chunk.
Un changement de version n'est jamais comparé silencieusement à des vecteurs
anciens : le retrieval échoue fail-closed jusqu'à ce que
`raiton knowledge reindex` recalcule les vecteurs.

Le store mémoire implémente les scores cosinus, dot et euclidien avec filtres
tenant, collection et chunks. pgvector, Qdrant, Weaviate et Pinecone sont déclarés
via `VECTOR_STORE_DESCRIPTORS` ; le cœur n'embarque aucun client externe et lève
`KNOWLEDGE_VECTOR_STORE_UNAVAILABLE` jusqu'à injection d'un adaptateur. Activez
`retrieval.fallback = "lexical"` pour un index de secours déclaré.

## Invariants de sécurité

- Les filtres tenant et ACL sont appliqués aux sources, documents et chunks avant tout scoring ou rerank.
- Un tenant ou un filtre client qui contredit le périmètre serveur est ignoré et audité ; il ne peut jamais élargir l'accès.
- Les citations rechargent la source et le document puis réévaluent l'ACL du principal ; une source inaccessible ou périmée n'est jamais citée.
- Un échec d'embedding ou d'écriture vectorielle invalide les chunks partiels et ne marque jamais le document comme indexé.
- Les secrets, jetons, contenus et extraits de documents n'apparaissent jamais dans les contextes d'audit ou les événements.
- Les outils MCP et agents déclarent leurs scopes ; ils ne contournent pas le modèle d'autorisation HTTP.

Voir [docs/security.fr.md](./docs/security.fr.md) pour le modèle de menace détaillé.

## Documentation

- [Catalogue d'erreurs](./docs/errors.fr.md) — codes `KNOWLEDGE_*` stables, statut HTTP et remédiation.
- [Sécurité](./docs/security.fr.md) — isolation tenant, ACL, citations, secrets et fournisseurs.
- [Migration](./docs/migration.fr.md) — ruptures d'adaptateur, de configuration, d'événement et de version d'embedding.
- [llms.txt](./llms.txt) — référence concise pour agents.
- [AGENTS.md](./AGENTS.md) — invariants et commandes du module.
- [CHANGELOG.md](./CHANGELOG.md) — historique des versions.

## Tests

```bash
bun install
bun run typecheck
bun test tests
```

La couverture inclut les valeurs par défaut et la configuration fail-closed, la
résolution des capacités, la santé et les événements, l'ingestion
(normalisation/déduplication/chunk/embed/index), le retrieval hybride et les
citations, l'isolation tenant et ACL avec audit des contradictions, le balayage
de fraîcheur/réindexation/dérive, les changements de version d'embedding, les
métriques de qualité, la CLI init/doctor/generate/ingest/search et un snapshot de
contrats versionné.

## Modes de déploiement

| Mode | Adaptateur | Embeddings | Store vectoriel | Usage |
|---|---|---|---|---|
| Local | `MemoryKnowledgeAdapter` | `DeterministicEmbeddingProvider` | `MemoryVectorStore` | Tests, démonstrations, évaluation d'agents |
| Équipe | Adaptateur ORM généré | `@raiton/ai` | pgvector ou Qdrant | Base de connaissance partagée |
| Régulé | Adaptateur ORM généré | `@raiton/ai` | Store vectoriel managé | ACL stricte, audit et rétention |

Les jobs sont déclarés, pas implémentés : la queue Raiton hôte applique la
déduplication, le retry, la DLQ et l'outbox. `planKnowledgeJobs(config)` ne
retourne que les jobs activés par les capacités actives.

## Principes

1. Le retrieval est fail-closed : pas de tenant, pas de décision ACL, pas de résultat.
2. Une citation est une preuve, pas une décoration : elle est vérifiée contre la source vivante.
3. Les embeddings sont versionnés ; les vecteurs de versions différentes ne sont jamais mélangés.
4. Une ingestion partielle n'est jamais présentée comme indexée.
5. Chaque action a un seul handler ; chaque surface y délègue.
6. Le cœur est agnostique : ni LLM, ni base vectorielle, ni ORM.
7. Les événements et audits sont typés, en UTC, attribués au tenant et sans secret.

## Licence

MIT © ProTorians
