# Sécurité — @raiton/knowledge

[English](./security.md) | **Français**

`@raiton/knowledge` est une surface de sortie de données : une réponse RAG peut
divulguer un document que le principal n'a jamais eu le droit de lire. La
sécurité est donc structurelle, pas une instruction de prompt.

## Isolation des tenants

- Le tenant effectif est résolu côté serveur depuis le principal ou l'acteur
  authentifié. En `mode: "multi"`, un tenant absent échoue avec
  `KNOWLEDGE_TENANT_REQUIRED`.
- Un tenant fourni par le client qui contredit le tenant serveur est ignoré. La
  tentative est écrite dans l'audit (`retrieval.contradiction`) et émise comme
  `KnowledgeFilterContradiction`. La réponse est construite avec le tenant serveur.
- Les filtres sur sources, collections et métadonnées ne peuvent que réduire le
  périmètre serveur. `PermissionService.resolveFilters` intersecte les
  identifiants de sources du client avec l'ensemble serveur et n'élargit jamais
  un tenant, une collection ou une ACL.
- Les lectures d'adaptateur sont filtrées par tenant. `MemoryKnowledgeAdapter` et
  les adaptateurs générés doivent retourner uniquement les correspondances
  exactes lorsqu'un tenant est fourni.
- Un tenant étranger ou inconnu renvoie la même forme `403`/vide qu'une ressource
  absente : l'existence n'est jamais révélée.

## Évaluation ACL

1. L'égalité de tenant est vérifiée d'abord. Une ressource sans tenant est refusée
   lorsqu'un tenant est fourni en mode multi-tenant.
2. Les lignes `AclEntry` stockées pour la source ou la collection sont évaluées
   ensuite. Un refus explicite gagne ; si des entrées existent et qu'aucune ne
   correspond, l'accès est refusé.
3. Sans entrée stockée, l'ACL de source est évaluée par visibilité : `public`,
   `tenant`, `organization` ou `principal`.
4. Sans ACL, `permissions.aclMode` décide : `strict` refuse, `tenant` exige un
   tenant, `source`/`collection` restent internes au tenant.
5. L'évaluation s'applique aux sources, documents et chunks avant le scoring
   vectoriel ou lexical, puis de nouveau lors de la construction d'une citation.

Le même évaluateur sert aux lectures de mémoire d'agent via
`PermissionService.readMemory`.

## Citations

Une citation est une preuve. Avant de l'émettre, le service recharge le chunk, le
document et la source depuis l'adaptateur, exige un document `indexed` avec un
chunk `active`, réévalue l'ACL du principal et refuse toute source inaccessible
ou périmée avec `KNOWLEDGE_CITATION_INACCESSIBLE`. Le retrieval retire le
résultat plutôt que de le retourner sans citation.
`citations.requireAccessibleSource` vaut `true` par défaut et ne doit être
désactivé que sur décision de risque explicite.

## Ingestion partielle

Un document n'est marqué `indexed` qu'après persistance de ses chunks, embeddings
et enregistrements vectoriels. En cas d'échec d'embedding ou de vecteur, les
chunks partiels sont invalidés, les embeddings et vecteurs sont supprimés, et le
document est marqué `failed`. Le retrieval ne considère que les documents
`indexed` et les chunks `active` : un lot en échec n'est jamais présenté comme
complet.

## Intégrité des embeddings et fournisseurs

- Modèle, version et dimensions sont stockés sur chaque embedding et chaque chunk.
- Le retrieval ne score que les chunks dont le modèle et la version correspondent
  au fournisseur actif ; sinon il échoue avec `KNOWLEDGE_INDEX_UNAVAILABLE`
  jusqu'à réindexation.
- Les stores vectoriels externes sont des adaptateurs explicites. Le cœur
  n'embarque aucun client et échoue fail-closed avec
  `KNOWLEDGE_VECTOR_STORE_UNAVAILABLE` ; un secours lexical doit être déclaré.
- Le fournisseur déterministe est réservé aux tests et au développement local. La
  production doit injecter un fournisseur `@raiton/ai`.

## Secrets et audit

- Les contextes d'audit et les événements de cycle de vie sont nettoyés. Les clés
  correspondant à `secret|password|token|authorization|api key|private
  key|credential` et les champs de contenu/extrait sont masqués ou exclus.
- Les credentials de connecteurs appartiennent à `@raiton/vault` ou à des
  variables d'environnement référencées par `.env.example` ; ils ne sont jamais
  stockés dans la configuration de source ou les logs.
- Les actions sensibles écrivent une entrée d'audit avec acteur, tenant,
  ressource, décision et identifiant de corrélation : connexion/suppression/
  resynchronisation de source, ingestion, retrieval, contradiction, citation,
  invalidation, réindexation, qualité et octroi ACL.
- `KnowledgeError#toJSON()` ne contient que le code, le statut, le message, les
  détails et l'URL de documentation. Les hôtes doivent tout de même appliquer
  leur propre politique de masquage aux `details`.

## Surfaces

- REST, GraphQL, MCP, CLI et Studio délèguent aux mêmes handlers CQRS et gardes.
  Il n'existe pas de seconde voie d'autorisation.
- Les outils MCP déclarent `knowledge:read` ou `knowledge:write` ; les outils
  destructifs positionnent `destructiveHint`. La limitation de débit appartient
  au serveur MCP et à l'hôte.
- La sortie CLI est JSON-safe et ne contient jamais de secret. Les opérations
  destructrices exigent `--force` ou une confirmation explicite de l'hôte.

## Signalement

Signalez une vulnérabilité aux mainteneurs plutôt que d'ouvrir une issue publique
avec des détails d'exploitation. Indiquez la version du module, les capacités
actives, la forme de la configuration (sans secret) et une reproduction minimale.
