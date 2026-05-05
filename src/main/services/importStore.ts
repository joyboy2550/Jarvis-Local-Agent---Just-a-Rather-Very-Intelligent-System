import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { ImportedFileRecord } from '../../shared/contracts'
import { SqliteStoreClient } from './sqliteStore'

export class ImportStore {
  private readonly sqlite: SqliteStoreClient
  private readonly importRoot: string

  constructor(workspaceRoot: string, pythonExe: string) {
    this.sqlite = new SqliteStoreClient(workspaceRoot, pythonExe)
    this.importRoot = path.join(workspaceRoot, '.jarvis', 'imports')
  }

  async listFiles(): Promise<ImportedFileRecord[]> {
    const result = await this.sqlite.invoke<{ files: ImportedFileRecord[] }>('list_imports')
    return result.files || []
  }

  async importFiles(sourcePaths: string[]): Promise<ImportedFileRecord[]> {
    await fs.mkdir(this.importRoot, { recursive: true })
    const existing = await this.listFiles()
    const imported: ImportedFileRecord[] = []

    for (const sourcePath of sourcePaths) {
      const stats = await fs.stat(sourcePath)
      if (!stats.isFile()) {
        continue
      }

      const id = randomUUID()
      const name = path.basename(sourcePath)
      const targetPath = path.join(this.importRoot, `${id}-${name}`)
      await fs.copyFile(sourcePath, targetPath)
      imported.push({
        id,
        name,
        path: targetPath,
        size: stats.size,
        mimeType: guessMimeType(name),
        importedAt: new Date().toISOString()
      })
    }

    const next = [...imported, ...existing].sort((a, b) => b.importedAt.localeCompare(a.importedAt))
    const result = await this.sqlite.invoke<{ files: ImportedFileRecord[] }>('replace_imports', { files: next })
    return result.files || []
  }

  async reset(): Promise<void> {
    await this.sqlite.invoke('replace_imports', { files: [] })
    try {
      await fs.rm(this.importRoot, { recursive: true, force: true })
    } catch {
      // Ignore missing imports.
    }
  }
}

function guessMimeType(fileName: string): string {
  const lower = fileName.toLowerCase()
  if (lower.endsWith('.csv')) return 'text/csv'
  if (lower.endsWith('.tsv')) return 'text/tab-separated-values'
  if (lower.endsWith('.pdf')) return 'application/pdf'
  if (lower.endsWith('.json')) return 'application/json'
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
  return 'application/octet-stream'
}
