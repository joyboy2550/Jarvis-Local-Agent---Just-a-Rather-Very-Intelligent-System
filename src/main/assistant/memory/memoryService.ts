import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { OllamaEmbeddings } from '@langchain/ollama'
import type { AssistantConfig } from '../config'
import { NativeVectorStore } from './nativeVectorStore'
import type { RetrievedMemory } from '../core/types'

type MemoryCollection = 'user_memory' | 'workspace_knowledge' | 'operational_knowledge'

interface EmbeddingCacheFile {
  version: 1
  entries: Record<string, number[]>
}

interface ChunkDefinition {
  id: string
  text: string
  metadata: Record<string, unknown>
}

function hashText(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex')
}

function chunkText(text: string, sourceId: string, metadata: Record<string, unknown>): ChunkDefinition[] {
  const words = text.replace(/\r\n/g, '\n').split(/\s+/).filter(Boolean)
  if (words.length === 0) {
    return []
  }

  const chunkSize = 320
  const overlap = 60
  const chunks: ChunkDefinition[] = []

  for (let start = 0, index = 0; start < words.length; start += chunkSize - overlap, index += 1) {
    const chunkWords = words.slice(start, start + chunkSize)
    if (chunkWords.length === 0) {
      continue
    }

    chunks.push({
      id: `${sourceId}::${index}`,
      text: chunkWords.join(' '),
      metadata: {
        ...metadata,
        sourceId,
        chunk: index
      }
    })
  }

  return chunks
}

export class MemoryService {
  private readonly embeddings: OllamaEmbeddings
  private readonly vectorStore: NativeVectorStore
  private readonly vectorRoot: string
  private readonly embeddingCachePath: string
  private embeddingCacheLoaded = false
  private embeddingCache: EmbeddingCacheFile = { version: 1, entries: {} }

  constructor(private readonly config: AssistantConfig) {
    this.embeddings = new OllamaEmbeddings({
      model: config.ollamaEmbedModel,
      baseUrl: config.ollamaBaseUrl
    })
    this.vectorRoot = path.resolve(config.workspaceRoot, '.jarvis', 'vector-store')
    this.embeddingCachePath = path.resolve(config.workspaceRoot, '.jarvis', 'cache', 'embeddings.json')
    this.vectorStore = new NativeVectorStore(this.vectorRoot)
  }

  private async loadEmbeddingCache(): Promise<void> {
    if (this.embeddingCacheLoaded) {
      return
    }

    try {
      const content = await fs.readFile(this.embeddingCachePath, 'utf8')
      const parsed = JSON.parse(content) as EmbeddingCacheFile
      this.embeddingCache = {
        version: 1,
        entries: parsed.entries || {}
      }
    } catch {
      this.embeddingCache = { version: 1, entries: {} }
    }

    this.embeddingCacheLoaded = true
  }

  private async saveEmbeddingCache(): Promise<void> {
    await fs.mkdir(path.dirname(this.embeddingCachePath), { recursive: true })
    await fs.writeFile(this.embeddingCachePath, JSON.stringify(this.embeddingCache, null, 2), 'utf8')
  }

  private async embedText(text: string): Promise<number[]> {
    await this.loadEmbeddingCache()
    const key = hashText(text)
    const cached = this.embeddingCache.entries[key]
    if (cached) {
      return cached
    }

    const embedding = await this.embeddings.embedQuery(text)
    this.embeddingCache.entries[key] = embedding
    await this.saveEmbeddingCache()
    return embedding
  }

  private async embedDocuments(texts: string[]): Promise<number[][]> {
    await this.loadEmbeddingCache()
    const embeddings: number[][] = []
    const missing: Array<{ key: string; text: string; index: number }> = []

    texts.forEach((text, index) => {
      const key = hashText(text)
      const cached = this.embeddingCache.entries[key]
      if (cached) {
        embeddings[index] = cached
      } else {
        missing.push({ key, text, index })
      }
    })

    if (missing.length > 0) {
      const computed = await this.embeddings.embedDocuments(missing.map((item) => item.text))
      missing.forEach((item, index) => {
        embeddings[item.index] = computed[index]
        this.embeddingCache.entries[item.key] = computed[index]
      })
      await this.saveEmbeddingCache()
    }

    return embeddings
  }

  async saveFact(text: string, metadata: Record<string, unknown>): Promise<void> {
    console.log(`[MemoryService] Saving fact: "${text}"`)
    const embedding = await this.embedText(text)
    await this.vectorStore.upsert('user_memory', [
      {
        id: crypto.randomUUID(),
        text,
        metadata,
        embedding,
        updatedAt: new Date().toISOString()
      }
    ])
  }

  async indexDocument(collection: Exclude<MemoryCollection, 'user_memory'>, sourceId: string, content: string, metadata: Record<string, unknown> = {}): Promise<number> {
    const chunks = chunkText(content, sourceId, metadata)
    if (chunks.length === 0) {
      return 0
    }

    const embeddings = await this.embedDocuments(chunks.map((chunk) => chunk.text))
    await this.vectorStore.upsert(
      collection,
      chunks.map((chunk, index) => ({
        id: chunk.id,
        text: chunk.text,
        metadata: chunk.metadata,
        embedding: embeddings[index],
        updatedAt: new Date().toISOString()
      }))
    )

    return chunks.length
  }

  async query(collection: MemoryCollection, query: string, topK = 4, where?: Record<string, unknown>): Promise<RetrievedMemory[]> {
    console.log(`[MemoryService] Querying ${collection}: "${query}" (topK: ${topK})`)
    const embedding = await this.embedText(query)
    const results = await this.vectorStore.query(collection, query, embedding, { topK, where })
    console.log(`[MemoryService] Query returned ${results.length} results`)
    return results.map((item) => ({
      id: item.id,
      text: item.text,
      metadata: item.metadata,
      score: item.score
    }))
  }

  async seedOperationalKnowledge(): Promise<void> {
    const knowledgePath = path.join(this.config.workspaceRoot, 'docs', 'jarvis_operational_knowledge.md')
    const content = await fs.readFile(knowledgePath, 'utf8').catch(() => '')
    if (content.trim()) {
      await this.indexDocument('operational_knowledge', knowledgePath, content, {
        type: 'operational_knowledge',
        path: knowledgePath
      })
    }
  }

  async seedWorkspaceKnowledge(): Promise<void> {
    const seedFiles = [
      'README.md',
      'package.json',
      'requirements.txt',
      '.env.example',
      'src\\main\\assistant\\tts.ts'
    ]

    for (const relativePath of seedFiles) {
      const fullPath = path.join(this.config.workspaceRoot, relativePath)
      const content = await fs.readFile(fullPath, 'utf8').catch(() => '')
      if (!content.trim()) {
        continue
      }

      await this.indexDocument('workspace_knowledge', fullPath, content, {
        type: 'workspace_file',
        path: fullPath
      })
    }
  }

  async indexWorkspacePath(targetPath?: string): Promise<number> {
    const startPath = targetPath ? path.resolve(this.config.workspaceRoot, targetPath) : this.config.workspaceRoot
    const files = await collectIndexableFiles(startPath)
    let indexed = 0

    for (const filePath of files) {
      const content = await fs.readFile(filePath, 'utf8').catch(() => '')
      if (!content.trim()) {
        continue
      }

      indexed += await this.indexDocument('workspace_knowledge', filePath, content, {
        type: 'workspace_file',
        path: filePath
      })
    }

    return indexed
  }

  async reset(): Promise<void> {
    this.embeddingCache = { version: 1, entries: {} }
    this.embeddingCacheLoaded = true

    await Promise.allSettled([
      fs.rm(this.vectorRoot, { recursive: true, force: true }),
      fs.rm(path.dirname(this.embeddingCachePath), { recursive: true, force: true })
    ])
  }

  async getStats(): Promise<{
    userMemoryCount: number
    workspaceKnowledgeCount: number
    operationalKnowledgeCount: number
    embeddingCacheCount: number
  }> {
    await this.loadEmbeddingCache()
    const [userMemoryCount, workspaceKnowledgeCount, operationalKnowledgeCount] = await Promise.all([
      this.vectorStore.count('user_memory'),
      this.vectorStore.count('workspace_knowledge'),
      this.vectorStore.count('operational_knowledge')
    ])

    return {
      userMemoryCount,
      workspaceKnowledgeCount,
      operationalKnowledgeCount,
      embeddingCacheCount: Object.keys(this.embeddingCache.entries).length
    }
  }
}

async function collectIndexableFiles(startPath: string): Promise<string[]> {
  const stats = await fs.stat(startPath)
  if (stats.isFile()) {
    return [startPath]
  }

  const entries = await fs.readdir(startPath, { withFileTypes: true })
  const files: string[] = []

  for (const entry of entries) {
    const nextPath = path.join(startPath, entry.name)
    if (entry.isDirectory()) {
      if (['node_modules', 'out', '.git', '.venv', '.jarvis'].includes(entry.name)) {
        continue
      }

      files.push(...(await collectIndexableFiles(nextPath)))
      continue
    }

    if (/\.(md|txt|ts|tsx|js|jsx|json|py|yml|yaml)$/i.test(entry.name)) {
      files.push(nextPath)
    }
  }

  return files
}
