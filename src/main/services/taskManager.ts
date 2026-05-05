import { randomUUID } from 'node:crypto'
import type { TaskLogEntry, TaskRecord } from '../../shared/contracts'
import { SqliteStoreClient } from './sqliteStore'

type TaskRunner = (prompt: string, sessionId?: string) => Promise<string>

function nowIso(): string {
  return new Date().toISOString()
}

export class TaskManager {
  private readonly sqlite: SqliteStoreClient
  private readonly tasks = new Map<string, TaskRecord>()
  private loaded = false
  private active = Promise.resolve()

  constructor(
    workspaceRoot: string,
    pythonExe: string,
    private readonly runner: TaskRunner
  ) {
    this.sqlite = new SqliteStoreClient(workspaceRoot, pythonExe)
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) {
      return
    }

    const result = await this.sqlite.invoke<{ tasks: TaskRecord[] }>('list_tasks')
    this.tasks.clear()
    for (const task of result.tasks || []) {
      this.tasks.set(task.id, task)
    }
    this.loaded = true
  }

  private async persistTask(task: TaskRecord): Promise<void> {
    await this.sqlite.invoke('upsert_task', { task })
  }

  private appendLog(task: TaskRecord, message: string, level: TaskLogEntry['level'] = 'info'): void {
    task.logs.push({
      timestamp: nowIso(),
      level,
      message
    })
    task.updatedAt = nowIso()
  }

  async listTasks(): Promise<TaskRecord[]> {
    await this.ensureLoaded()
    return [...this.tasks.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  async createTask(title: string, prompt: string, sessionId?: string, maxAttempts = 2): Promise<TaskRecord> {
    await this.ensureLoaded()
    const createdAt = nowIso()
    const task: TaskRecord = {
      id: randomUUID(),
      title: title.trim() || 'Untitled task',
      kind: 'workflow',
      status: 'queued',
      createdAt,
      updatedAt: createdAt,
      attempts: 0,
      maxAttempts: Math.max(1, maxAttempts),
      input: {
        prompt,
        sessionId
      },
      logs: [
        {
          timestamp: createdAt,
          level: 'info',
          message: 'Task queued.'
        }
      ]
    }
    this.tasks.set(task.id, task)
    await this.persistTask(task)
    this.active = this.active.then(() => this.runTask(task.id))
    return task
  }

  async recordChatExchange(command: string, responsePreview: string, sessionId?: string, model?: string): Promise<TaskRecord> {
    await this.ensureLoaded()
    const createdAt = nowIso()
    const task: TaskRecord = {
      id: randomUUID(),
      title: command.trim() || 'Chat request',
      kind: 'chat',
      status: 'completed',
      createdAt,
      updatedAt: createdAt,
      attempts: 1,
      maxAttempts: 1,
      input: {
        prompt: command,
        sessionId,
        model
      },
      output: responsePreview,
      logs: [
        {
          timestamp: createdAt,
          level: 'info',
          message: 'Chat exchange stored.'
        }
      ]
    }
    this.tasks.set(task.id, task)
    await this.persistTask(task)
    return task
  }

  async runTask(taskId: string): Promise<void> {
    await this.ensureLoaded()
    const task = this.tasks.get(taskId)
    if (!task) {
      return
    }

    const prompt = String(task.input.prompt || '')
    const sessionId = typeof task.input.sessionId === 'string' ? task.input.sessionId : undefined

    while (task.attempts < task.maxAttempts) {
      task.attempts += 1
      task.status = task.attempts === 1 ? 'running' : 'retrying'
      this.appendLog(task, `Attempt ${task.attempts} started.`)
      await this.persistTask(task)

      try {
        const output = await this.runner(prompt, sessionId)
        task.status = 'completed'
        task.output = output
        task.error = undefined
        this.appendLog(task, 'Task completed successfully.')
        await this.persistTask(task)
        return
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        task.error = message
        this.appendLog(task, `Attempt ${task.attempts} failed: ${message}`, 'error')
        await this.persistTask(task)
      }
    }

    task.status = 'failed'
    this.appendLog(task, 'Task exhausted all retries.', 'error')
    await this.persistTask(task)
  }

  async reset(): Promise<void> {
    this.tasks.clear()
    this.loaded = true
    this.active = Promise.resolve()
    await this.sqlite.invoke('reset_all')
  }
}
