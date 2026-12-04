# Migration — @raiton/knowledge

[English](./migration.md) | **Français**

## Règles de versionnement

| Changement | Sévérité |
|---|---|
| Opération `KnowledgeAdapter` ajoutée, renommée ou supprimée | Majeure |
| Nom CQRS, nom/version d'événement ou chemin HTTP modifié | Majeure |
| Clé de configuration supprimée, renommée ou changeant de sens | Majeure |
| Changement de modèle d'embedding ou de stratégie de chunking imposant un recalcul | Majeure avec procédure de réindexation |
| Champ optionnel additif, opération d'adaptateur avec défaut ou nouvelle capacité | Mineure |

Une rupture majeure est livrée avec ce guide, une entrée `CHANGELOG.md` et, si
possible, un codemod. Le module ne migre jamais automatiquement une base.

## 0.1.0 — Version initiale

Aucune version précédente. Une nouvelle installation démarre sur `beta`, exécute
`raiton knowledge doctor`, puis passe sur `main` après validation.

## Changer le modèle ou la version d'embedding

Les vecteurs de versions différentes ne sont jamais comparés. Le retrieval échoue
avec `KNOWLEDGE_INDEX_UNAVAILABLE` jusqu'au recalcul de la collection.

1. Mettez à jour `embeddings.model`, `embeddings.version` et
   `embeddings.dimensions` dans `raiton-knowledge.config.json` (ou injectez le
   `EmbeddingProvider` correspondant).
2. Exécutez `raiton knowledge doctor` ; le contrôle `embedding-versions` signale
   les vecteurs encore à l'ancienne version.
3. Exécutez `raiton knowledge reindex --collection <id>` (ou `--source`). Le
   modèle de collection est mis à jour et chaque chunk actif est re-embeddé.
4. Vérifiez avec `raiton knowledge search --query "..." --json` ; le champ
   `embeddingVersion` de la réponse doit être le nouveau.
5. Les anciennes lignes d'embedding sont supprimées par collection avant
   recalcul. Conservez une sauvegarde si votre politique de rétention l'exige.

Ne mélangez jamais deux kernels avec des versions d'embedding différentes sur la
même collection : le second refusera le retrieval jusqu'à réindexation.

## Changer la stratégie de chunking

Les identifiants de chunks sont déterministes à partir de l'identifiant du
document, de l'index, du hash de contenu et de la stratégie. Changer
`chunking.strategy`, `chunkSize` ou `overlap` change les frontières.

1. Mettez à jour les champs de collection ou la configuration `chunking` globale.
2. Exécutez `raiton knowledge reindex --collection <id>`.
3. Les anciens chunks actifs sont invalidés, leurs embeddings et vecteurs
   supprimés, et de nouveaux chunks créés. Les citations vers les anciens chunks
   cessent d'être valides : c'est le comportement fail-closed attendu.

## Mettre à jour l'adaptateur

`KnowledgeAdapter` est versionné par sa forme, pas par une chaîne de version.
Un adaptateur généré doit implémenter chaque opération. Une opération manquante
échoue au démarrage avec `KNOWLEDGE_ADAPTER_INCOMPLETE` et nomme la capacité.

1. Régénérez le squelette :
   `raiton knowledge generate --orm <orm> --dialect <dialect> --out source/database`.
2. Portez le code personnalisé vers les nouveaux noms d'opérations.
3. Appliquez le SQL généré ou votre propre migration explicitement.
4. Exécutez `bun run typecheck`, `bun test tests`, puis `raiton knowledge doctor`.

## Compatibilité de configuration

`raiton-knowledge.config.json` porte `configVersion: 1`. Une version différente
est refusée avec `KNOWLEDGE_CONTRACT_INCOMPATIBLE`. Quand une clé déménage,
l'ancienne est rejetée plutôt qu'ignorée silencieusement : la configuration
fail-closed est intentionnelle.

## Compatibilité des événements et routes

Les événements sont schema-first et versionnés (`defineEvent({name, version})`).
Ajouter un champ optionnel est rétrocompatible ; retirer un champ ou changer son
type est majeur. Les contrats HTTP sont indexés par nom CQRS ; changer un chemin
ou un scope est majeur et doit être répercuté dans `KNOWLEDGE_HTTP_CONTRACTS` et
le snapshot de contrats.

## Migration multi-tenant

1. Passez `mode: "multi"`.
2. Renseignez `tenantId` sur chaque ligne source, document, chunk, collection,
   embedding, citation, job et ACL via votre migration d'adaptateur.
3. Résolvez le tenant depuis le principal authentifié ; n'acceptez jamais un
   tenant client comme autorité.
4. Ajoutez des ACL de source ou passez `permissions.aclMode` à `strict`.
5. Exécutez les tests d'isolation (`tests/knowledge.test.ts`) sur une copie.

## Assistance

Ouvrez une issue avec la version du module, les capacités actives, la commande en
échec et le code d'erreur JSON. N'incluez jamais de secret, de jeton ou de
document réel.
