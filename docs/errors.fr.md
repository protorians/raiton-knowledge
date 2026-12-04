# Catalogue d'erreurs — @raiton/knowledge

[English](./errors.md) | **Français**

Chaque erreur publique porte un code stable `KNOWLEDGE_*`, un statut HTTP, un
message par défaut et une ancre de documentation. Un code ne révèle jamais
l'existence d'un enregistrement dans un autre tenant. `KnowledgeError#toJSON()`
retourne `{name, code, status, message, details, docsUrl}` et peut être renvoyé à
un client API après application de la politique de masquage de l'hôte.

## Configuration et capacités

| Code | HTTP | Message | Remédiation |
|---|---|---|---|
| `KNOWLEDGE_CONFIG_INVALID` | 500 | La configuration de connaissance est invalide. | Corrigez le champ nommé ; exécutez `raiton knowledge doctor`. |
| `KNOWLEDGE_CONTRACT_INCOMPATIBLE` | 500 | Le contrat du module est incompatible avec cette version du runtime. | Suivez `docs/migration.fr.md`. |
| `KNOWLEDGE_CAPABILITY_UNKNOWN` | 500 | La capacité demandée est inconnue. | Utilisez un identifiant, code ou alias de `CAPABILITY_DEFINITIONS`. |
| `KNOWLEDGE_CAPABILITY_DEPENDENCY` | 500 | Une dépendance de capacité est manquante. | Activez la dépendance ou retirez la capacité. |
| `KNOWLEDGE_CAPABILITY_NOT_IMPLEMENTED` | 501 | Cette capacité n'est pas encore implémentée. | Retirez-la ou mettez à jour le module. |
| `KNOWLEDGE_CAPABILITY_DISABLED` | 403 | Cette capacité est désactivée. | Activez-la dans `capabilities`. |
| `KNOWLEDGE_SECRET_MISSING` | 500 | Un secret requis est absent de l'environnement. | Renseignez la variable référencée par `.env.example` ; ne la commitez jamais. |
| `KNOWLEDGE_ADAPTER_MISSING` | 500 | Aucun adaptateur de persistance n'est configuré. | Passez `MemoryKnowledgeAdapter` ou un adaptateur généré. |
| `KNOWLEDGE_ADAPTER_INCOMPLETE` | 500 | L'adaptateur de persistance est incomplet. | Implémentez chaque opération nommée dans `details` ; utilisez le générateur. |
| `KNOWLEDGE_MIGRATION_PENDING` | 409 | Des migrations sont en attente. | Appliquez le plan généré explicitement ; le module ne migre jamais automatiquement. |

## Multi-tenant, ACL et permissions

| Code | HTTP | Message | Remédiation |
|---|---|---|---|
| `KNOWLEDGE_TENANT_REQUIRED` | 403 | Un tenant est requis. | Résolvez le tenant depuis le principal authentifié en mode multi-tenant. |
| `KNOWLEDGE_TENANT_FORBIDDEN` | 403 | Accès refusé. | Ne révélez jamais un autre tenant ; renvoyez le même refus. |
| `KNOWLEDGE_PERMISSION_DENIED` | 403 | Permission refusée. | Vérifiez le principal, l'organisation et l'ACL de source. |
| `KNOWLEDGE_ACL_INVALID` | 422 | La règle ACL est invalide. | Renseignez `sourceId` ou `collectionId`, et l'identifiant correspondant au scope. |

## Sources, collections et documents

| Code | HTTP | Message | Remédiation |
|---|---|---|---|
| `KNOWLEDGE_SOURCE_NOT_FOUND` | 404 | Source introuvable. | Vérifiez l'identifiant ; connectez d'abord la source. |
| `KNOWLEDGE_SOURCE_INVALID` | 422 | La source est invalide. | Fournissez un nom et un type autorisé. |
| `KNOWLEDGE_COLLECTION_NOT_FOUND` | 404 | Collection introuvable. | Créez ou sélectionnez une collection. |
| `KNOWLEDGE_COLLECTION_INVALID` | 422 | La collection est invalide. | Vérifiez le modèle, les dimensions, la stratégie et le store. |
| `KNOWLEDGE_DOCUMENT_NOT_FOUND` | 404 | Document introuvable. | Vérifiez l'identifiant et le tenant. |
| `KNOWLEDGE_DOCUMENT_INVALID` | 422 | Le document est invalide. | Vérifiez la longueur, la taille et la sortie du chunking. |
| `KNOWLEDGE_DOCUMENT_NOT_INDEXED` | 409 | Le document n'est pas indexé. | Lancez l'ingestion ou `raiton knowledge reindex`. |
| `KNOWLEDGE_CHUNK_NOT_FOUND` | 404 | Passage introuvable. | Réindexez le document. |
| `KNOWLEDGE_CHUNK_INVALID` | 422 | Le découpage produit un passage invalide. | Réduisez `chunking.chunkSize` ou augmentez `maxChunkSize`. |

## Connecteurs et ingestion

| Code | HTTP | Message | Remédiation |
|---|---|---|---|
| `KNOWLEDGE_CONNECTOR_NOT_FOUND` | 404 | Le connecteur demandé n'est pas disponible. | Enregistrez un connecteur pour ce type de source. |
| `KNOWLEDGE_CONNECTOR_FAILED` | 502 | Le connecteur a échoué. | Vérifiez l'URI, les credentials et le réseau ; retentez selon la politique hôte. |
| `KNOWLEDGE_CONNECTOR_CURSOR_INVALID` | 409 | Le curseur du connecteur est invalide ou obsolète. | Lancez une resynchronisation complète. |
| `KNOWLEDGE_INGESTION_FAILED` | 500 | L'ingestion a échoué. | Inspectez `IndexJob.errors` ; aucune donnée partielle n'est marquée indexée. |
| `KNOWLEDGE_INGESTION_PARTIAL` | 409 | L'ingestion est partielle : certains documents n'ont pas été indexés. | Rejouez les documents en échec ; inspectez `failurePolicy`. |
| `KNOWLEDGE_REINDEX_FAILED` | 409 | La réindexation a échoué. | Vérifiez les erreurs du job et la disponibilité du connecteur. |

## Embeddings et vector stores

| Code | HTTP | Message | Remédiation |
|---|---|---|---|
| `KNOWLEDGE_EMBEDDING_FAILED` | 502 | La génération d'embeddings a échoué. | Vérifiez le fournisseur ; rejouez le lot. |
| `KNOWLEDGE_EMBEDDING_DIMENSION_MISMATCH` | 422 | Les dimensions du vecteur ne correspondent pas au modèle. | Alignez les dimensions du fournisseur et `embeddings.dimensions`. |
| `KNOWLEDGE_EMBEDDING_MODEL_INVALID` | 422 | Le modèle d'embedding est invalide. | Utilisez un identifiant de modèle non vide et versionné. |
| `KNOWLEDGE_EMBEDDING_VERSION_MISMATCH` | 409 | Les vecteurs de versions différentes ne peuvent pas être comparés sans recalcul. | Exécutez `raiton knowledge reindex`. |
| `KNOWLEDGE_VECTOR_STORE_UNAVAILABLE` | 503 | Le store vectoriel est indisponible. | Injectez un adaptateur ou activez `retrieval.fallback = "lexical"`. |
| `KNOWLEDGE_VECTOR_STORE_PROVIDER_UNKNOWN` | 500 | Le fournisseur de store vectoriel est inconnu. | Utilisez `memory`, `pgvector`, `qdrant`, `weaviate` ou `pinecone`. |
| `KNOWLEDGE_INDEX_UNAVAILABLE` | 503 | Aucun index exploitable n'est disponible pour cette requête. | Réindexez ou configurez un secours déclaré ; n'inventez jamais de résultats. |

## Retrieval, citations, fraîcheur et qualité

| Code | HTTP | Message | Remédiation |
|---|---|---|---|
| `KNOWLEDGE_RETRIEVAL_INVALID` | 422 | La requête de retrieval est invalide. | Vérifiez `topK`, `threshold` et la stratégie. |
| `KNOWLEDGE_RETRIEVAL_EMPTY_QUERY` | 422 | La requête de retrieval est vide. | Fournissez une `query` non vide. |
| `KNOWLEDGE_CITATION_INVALID` | 422 | La citation est invalide. | Augmentez le score du résultat ou baissez `citations.minConfidence`. |
| `KNOWLEDGE_CITATION_INACCESSIBLE` | 403 | La source de cette citation n'est pas accessible au principal. | Ne citez jamais une source refusée ou invalidée. |
| `KNOWLEDGE_FRESHNESS_INVALID` | 422 | La politique de fraîcheur est invalide. | Vérifiez le TTL, la grâce et les seuils de dérive. |
| `KNOWLEDGE_QUALITY_INVALID` | 422 | Le jeu de questions de référence est invalide. | Fournissez des identifiants uniques et au moins un document ou passage attendu. |
| `KNOWLEDGE_QUOTA_EXCEEDED` | 429 | Le quota ou le budget est dépassé. | Augmentez explicitement le quota ; ne dégradez pas silencieusement. |

## Codes de sortie (CLI)

| Code | Signification |
|---|---|
| `0` | Succès. |
| `1` | Échec client, contrat, permission ou ingestion partielle. |
| `2` | Échec interne, configuration, schéma ou fournisseur ; consultez le `code` JSON. |
