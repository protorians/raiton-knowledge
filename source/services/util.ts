import {createHash} from "node:crypto"

export function sha256(value: string): string {
  return createHash("sha256").update(value, "utf-8").digest("hex")
}

export function shortHash(value: string, length = 24): string {
  return sha256(value).slice(0, length)
}

const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "de", "des", "du", "en", "est", "et", "for",
  "from", "in", "into", "is", "it", "la", "le", "les", "of", "on", "or", "that", "the", "to",
  "un", "une", "was", "were", "with",
])

/** Deterministic tokenizer shared by lexical scoring and the hash embedder. */
export function tokenize(value: string): string[] {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(token => token.length > 1 && !STOP_WORDS.has(token))
}

export function normalizeText(value: string, collapseWhitespace = true): string {
  const normalized = value.replace(/\r\n?/g, "\n").normalize("NFC")
  if (!collapseWhitespace) return normalized.trim()
  return normalized
    .split("\n")
    .map(line => line.replace(/[ \t]+/g, " ").trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

export function cosineSimilarity(left: number[], right: number[]): number {
  const length = Math.min(left.length, right.length)
  let dot = 0
  let leftNorm = 0
  let rightNorm = 0
  for (let index = 0; index < length; index += 1) {
    dot += left[index] * right[index]
    leftNorm += left[index] ** 2
    rightNorm += right[index] ** 2
  }
  if (leftNorm === 0 || rightNorm === 0) return 0
  return dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm))
}

export function vectorScore(left: number[], right: number[], metric: "cosine" | "dot" | "euclidean" = "cosine"): number {
  if (metric === "dot") {
    let dot = 0
    const length = Math.min(left.length, right.length)
    for (let index = 0; index < length; index += 1) dot += left[index] * right[index]
    return Math.max(0, Math.min(1, dot))
  }
  if (metric === "euclidean") {
    const length = Math.min(left.length, right.length)
    let total = 0
    for (let index = 0; index < length; index += 1) total += (left[index] - right[index]) ** 2
    return 1 / (1 + Math.sqrt(total))
  }
  return Math.max(0, Math.min(1, cosineSimilarity(left, right)))
}

/**
 * Deterministic lexical score inspired by TF-IDF: query token coverage weighted
 * by inverse chunk frequency is approximated by the share of distinct query
 * tokens present, with a term-frequency bonus. The score stays in [0, 1].
 */
export function lexicalScore(queryTokens: string[], content: string): number {
  if (queryTokens.length === 0) return 0
  const tokens = tokenize(content)
  if (tokens.length === 0) return 0
  const frequencies = new Map<string, number>()
  for (const token of tokens) frequencies.set(token, (frequencies.get(token) ?? 0) + 1)
  const uniqueQuery = [...new Set(queryTokens)]
  let matched = 0
  let weighted = 0
  for (const token of uniqueQuery) {
    const frequency = frequencies.get(token) ?? 0
    if (frequency > 0) {
      matched += 1
      weighted += 1 + Math.log(1 + frequency)
    }
  }
  const coverage = matched / uniqueQuery.length
  const density = weighted / (uniqueQuery.length + Math.log(1 + tokens.length))
  return Math.max(0, Math.min(1, coverage * 0.7 + density * 0.3))
}

export function clamp(value: number, min = 0, max = 1): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

export function ageDays(from: string | undefined, now: number): number {
  if (!from) return Number.POSITIVE_INFINITY
  const value = Date.parse(from)
  if (Number.isNaN(value)) return Number.POSITIVE_INFINITY
  return Math.max(0, (now - value) / 86_400_000)
}
