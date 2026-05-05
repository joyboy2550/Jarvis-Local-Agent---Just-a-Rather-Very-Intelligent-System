import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { ScheduleRecord } from '../../shared/contracts'

interface ScheduleStoreFile {
  version: 1
  schedules: ScheduleRecord[]
}

type ScheduleRunner = (prompt: string, sessionId: string) => Promise<void>

function nextIntervalDate(intervalMinutes: number, from = Date.now()): string {
  return new Date(from + intervalMinutes * 60_000).toISOString()
}

export class SchedulerService {
  private readonly filePath: string
  private readonly schedules = new Map<string, ScheduleRecord>()
  private loaded = false
  private timer: NodeJS.Timeout | null = null

  constructor(
    workspaceRoot: string,
    private readonly runner: ScheduleRunner
  ) {
    this.filePath = path.join(workspaceRoot, '.jarvis', 'state', 'schedules.json')
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) {
      return
    }

    try {
      const content = await fs.readFile(this.filePath, 'utf8')
      const parsed = JSON.parse(content) as ScheduleStoreFile
      for (const schedule of parsed.schedules || []) {
        this.schedules.set(schedule.id, schedule)
      }
    } catch {
      this.schedules.clear()
    }

    this.loaded = true
  }

  private async persist(): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true })
    const payload: ScheduleStoreFile = {
      version: 1,
      schedules: [...this.schedules.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    }
    await fs.writeFile(this.filePath, JSON.stringify(payload, null, 2), 'utf8')
  }

  async start(): Promise<void> {
    await this.ensureLoaded()
    if (this.timer) {
      return
    }

    this.timer = setInterval(() => {
      void this.tick()
    }, 30_000)
  }

  async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  async listSchedules(): Promise<ScheduleRecord[]> {
    await this.ensureLoaded()
    return [...this.schedules.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  async createSchedule(name: string, prompt: string, intervalMinutes: number, sessionId: string): Promise<ScheduleRecord> {
    await this.ensureLoaded()
    const now = new Date().toISOString()
    const schedule: ScheduleRecord = {
      id: randomUUID(),
      name: name.trim() || 'Scheduled task',
      prompt,
      sessionId,
      cadenceType: 'interval',
      intervalMinutes: Math.max(1, Math.round(intervalMinutes)),
      enabled: true,
      createdAt: now,
      updatedAt: now,
      nextRunAt: nextIntervalDate(Math.max(1, Math.round(intervalMinutes)))
    }
    this.schedules.set(schedule.id, schedule)
    await this.persist()
    return schedule
  }

  async toggleSchedule(scheduleId: string, enabled: boolean): Promise<ScheduleRecord | null> {
    await this.ensureLoaded()
    const schedule = this.schedules.get(scheduleId)
    if (!schedule) {
      return null
    }

    schedule.enabled = enabled
    schedule.updatedAt = new Date().toISOString()
    if (enabled) {
      schedule.nextRunAt = nextIntervalDate(schedule.intervalMinutes)
    }
    await this.persist()
    return schedule
  }

  private async tick(): Promise<void> {
    await this.ensureLoaded()
    const now = Date.now()

    for (const schedule of this.schedules.values()) {
      if (!schedule.enabled) {
        continue
      }

      const due = new Date(schedule.nextRunAt).getTime()
      if (Number.isNaN(due) || due > now) {
        continue
      }

      schedule.lastRunAt = new Date().toISOString()
      schedule.nextRunAt = nextIntervalDate(schedule.intervalMinutes, now)
      schedule.updatedAt = schedule.lastRunAt
      await this.persist()

      try {
        await this.runner(schedule.prompt, schedule.sessionId)
      } catch {
        // The task manager will store the failure details.
      }
    }
  }

  async reset(): Promise<void> {
    this.schedules.clear()
    this.loaded = true

    try {
      await fs.rm(this.filePath, { force: true })
    } catch {
      // Ignore missing state.
    }
  }
}
