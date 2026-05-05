import fs from 'node:fs'
import path from 'node:path'
import type { WorkspaceWatchEvent } from '../../shared/contracts'

export class WorkspaceWatcher {
  private watcher: fs.FSWatcher | null = null
  private readonly events: WorkspaceWatchEvent[] = []

  constructor(private readonly workspaceRoot: string) {}

  start(): void {
    if (this.watcher) {
      return
    }

    try {
      this.watcher = fs.watch(this.workspaceRoot, { recursive: true }, (eventType, fileName) => {
        if (!fileName) {
          return
        }

        this.events.unshift({
          timestamp: new Date().toISOString(),
          type: eventType === 'rename' ? 'rename' : 'change',
          path: path.join(this.workspaceRoot, fileName.toString())
        })

        if (this.events.length > 100) {
          this.events.splice(100)
        }
      })
    } catch {
      this.watcher = null
    }
  }

  stop(): void {
    this.watcher?.close()
    this.watcher = null
  }

  listEvents(): WorkspaceWatchEvent[] {
    return [...this.events]
  }

  reset(): void {
    this.events.splice(0, this.events.length)
  }
}
