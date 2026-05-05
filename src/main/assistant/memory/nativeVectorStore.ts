import fs from 'node:fs/promises'
import path from 'node:path'

export interface VectorRecord {
  id: string
  text: string
  metadata: Record<string, unknown>
  embedding: number[]
  updatedAt: string
}

interface VectorCollectionFile {
  version: 1
  records: VectorRecord[]
}

export interface VectorQueryOptions {
  topK: number
  where?: Record<string, unknown>
}

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0
  let normA = 0
  let normB = 0

  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    dot += a[index] * b[index]
    normA += a[index] * a[index]
    normB += b[index] * b[index]
  }

  if (!normA || !normB) {
    return 0
  }

  return dot / (Math.sqrt(normA) * Math.sqrt(normB))
}

function normalizeWords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((part) => part.length > 2)
  )
}

function lexicalScore(query: string, candidate: string): number {
  const queryWords = normalizeWords(query)
  const candidateWords = normalizeWords(candidate)

  if (queryWords.size === 0 || candidateWords.size === 0) {
    return 0
  }

  let overlap = 0
  for (const word of queryWords) {
    if (candidateWords.has(word)) {
      overlap += 1
    }
  }

  return overlap / queryWords.size
}

function recencyScore(updatedAt: string): number {
  const time = new Date(updatedAt).getTime()
  if (!Number.isFinite(time)) {
    return 0
  }

  const ageDays = Math.max(0, (Date.now() - time) / (1000 * 60 * 60 * 24))
  return 1 / (1 + ageDays / 30)
}

function metadataMatches(where: Record<string, unknown> | undefined, metadata: Record<string, unknown>): boolean {
  if (!where) {
    return true
  }

  return Object.entries(where).every(([key, value]) => metadata[key] === value)
}

export class NativeVectorStore {
  constructor(private readonly rootPath: string) {}

  private collectionPath(collection: string): string {
    return path.join(this.rootPath, `${collection}.json`)
  }

  private async readCollection(collection: string): Promise<VectorCollectionFile> {
    await fs.mkdir(this.rootPath, { recursive: true })
    const targetPath = this.collectionPath(collection)

    try {
      const content = await fs.readFile(targetPath, 'utf8')
      const parsed = JSON.parse(content) as VectorCollectionFile
      return {
        version: 1,
        records: Array.isArray(parsed.records) ? parsed.records : []
      }
    } catch {
      return {
        version: 1,
        records: []
      }
    }
  }

  private async writeCollection(collection: string, payload: VectorCollectionFile): Promise<void> {
    await fs.mkdir(this.rootPath, { recursive: true })
    await fs.writeFile(this.collectionPath(collection), JSON.stringify(payload, null, 2), 'utf8')
  }

  async upsert(collection: string, records: VectorRecord[]): Promise<void> {
    const file = await this.readCollection(collection)
    const map = new Map(file.records.map((record) => [record.id, record]))

    for (const record of records) {
      map.set(record.id, record)
    }

    await this.writeCollection(collection, {
      version: 1,
      records: [...map.values()]
    })
  }

  async query(collection: string, queryText: string, queryEmbedding: number[], options: VectorQueryOptions): Promise<Array<VectorRecord & { score: number }>> {
    const file = await this.readCollection(collection)
    const candidates = file.records.filter((record) => metadataMatches(options.where, record.metadata))
    const ranked = candidates
      .map((record) => {
        const vector = cosineSimilarity(queryEmbedding, record.embedding)
        const lexical = lexicalScore(queryText, `${record.text} ${JSON.stringify(record.metadata)}`)
        const recency = recencyScore(record.updatedAt)
        const score = vector * 0.7 + lexical * 0.25 + recency * 0.05

        return {
          ...record,
          score
        }
      })
      .sort((left, right) => right.score - left.score)

    return ranked.slice(0, options.topK)
  }

  async count(collection: string): Promise<number> {
    const file = await this.readCollection(collection)
    return file.records.length
  }
}
