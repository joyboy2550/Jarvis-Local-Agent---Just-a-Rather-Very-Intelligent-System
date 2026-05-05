import fs from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import type { SystemHealthView } from '../../shared/contracts'
import type { AssistantConfig } from './config'
import { MemoryService } from './memory/memoryService'

function execFileAsync(file: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(stderr || error.message))
        return
      }

      resolve(stdout.trim())
    })
  })
}

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath)
    return true
  } catch {
    return false
  }
}

export async function inspectAssistantHealth(config: AssistantConfig): Promise<SystemHealthView> {
  const items: SystemHealthView['items'] = []
  const memory = new MemoryService(config)

  const workspaceExists = await pathExists(config.workspaceRoot)
  items.push({
    key: 'workspace',
    label: 'Workspace',
    ok: workspaceExists,
    detail: workspaceExists ? config.workspaceRoot : `Missing workspace root: ${config.workspaceRoot}`
  })

  const pythonExists = await pathExists(config.pythonExe)
  let pythonDetail = pythonExists ? config.pythonExe : `Missing Python interpreter: ${config.pythonExe}`
  if (pythonExists) {
    try {
      const version = await execFileAsync(config.pythonExe, ['--version'])
      pythonDetail = `${config.pythonExe} (${version})`
    } catch (error) {
      pythonDetail = error instanceof Error ? error.message : String(error)
    }
  }
  items.push({
    key: 'python',
    label: 'Python',
    ok: pythonExists,
    detail: pythonDetail
  })

  const piperConfigured = Boolean(config.piperVoiceModel)
  const piperModelExists = piperConfigured ? await pathExists(config.piperVoiceModel) : false
  const piperConfigExists = !config.piperVoiceConfig || (await pathExists(config.piperVoiceConfig))
  items.push({
    key: 'piper',
    label: 'Piper TTS',
    ok: piperConfigured && piperModelExists && piperConfigExists,
    detail: !piperConfigured
      ? 'No Piper voice model configured.'
      : !piperModelExists
        ? `Missing voice model: ${config.piperVoiceModel}`
        : !piperConfigExists
          ? `Missing voice config: ${config.piperVoiceConfig}`
          : config.piperVoiceModel
  })

  const vectorStorePath = path.join(config.workspaceRoot, '.jarvis', 'vector-store')
  const embeddingCachePath = path.join(config.workspaceRoot, '.jarvis', 'cache')
  const memoryStats = await memory.getStats().catch(() => ({
    userMemoryCount: 0,
    workspaceKnowledgeCount: 0,
    operationalKnowledgeCount: 0,
    embeddingCacheCount: 0
  }))
  items.push({
    key: 'memory',
    label: 'Memory Mode',
    ok: true,
    detail: `Native vector memory at ${vectorStorePath} with cache at ${embeddingCachePath}.`
  })
  items.push({
    key: 'user-memory',
    label: 'User Memory',
    ok: true,
    detail: `${memoryStats.userMemoryCount} records`
  })
  items.push({
    key: 'workspace-memory',
    label: 'Workspace Knowledge',
    ok: true,
    detail: `${memoryStats.workspaceKnowledgeCount} records`
  })
  items.push({
    key: 'ops-memory',
    label: 'Operational Knowledge',
    ok: true,
    detail: `${memoryStats.operationalKnowledgeCount} records`
  })
  items.push({
    key: 'embedding-cache',
    label: 'Embedding Cache',
    ok: true,
    detail: `${memoryStats.embeddingCacheCount} cached embeddings`
  })

  let ollamaOk = false
  let ollamaDetail = `${config.ollamaBaseUrl} (${config.ollamaModel})`
  try {
    const response = await fetch(new URL('/api/tags', config.ollamaBaseUrl))
    if (response.ok) {
      const payload = (await response.json()) as { models?: Array<{ name?: string }> }
      const modelInstalled = payload.models?.some((item) => item.name === config.ollamaModel) ?? false
      ollamaOk = modelInstalled
      ollamaDetail = modelInstalled
        ? `${config.ollamaModel} is available at ${config.ollamaBaseUrl}`
        : `${config.ollamaModel} is not installed on ${config.ollamaBaseUrl}`
    } else {
      ollamaDetail = `Ollama responded with status ${response.status}`
    }
  } catch (error) {
    ollamaDetail = error instanceof Error ? error.message : String(error)
  }
  items.push({
    key: 'ollama',
    label: 'Ollama',
    ok: ollamaOk,
    detail: ollamaDetail
  })

  const ready = items.every((item) => item.ok || item.key === 'piper')

  return {
    ready,
    items
  }
}
