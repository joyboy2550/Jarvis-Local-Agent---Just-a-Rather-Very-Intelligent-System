import path from 'node:path'

export interface AssistantConfig {
  ollamaBaseUrl: string
  ollamaModel: string
  ollamaLightModel: string
  ollamaClassifierModel: string
  ollamaEmbedModel: string
  ddgsRegion: string
  pythonExe: string
  piperVoiceModel: string
  piperVoiceConfig: string
  whisperApiUrl: string
  whisperModel: string
  workspaceRoot: string
  allowShell: boolean
  defaultGitRemote: string
}

export function loadAssistantConfig(): AssistantConfig {
  const workspaceRoot = process.env.WORKSPACE_ROOT || process.cwd()

  return {
    ollamaBaseUrl: process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434',
    ollamaModel: process.env.OLLAMA_MODEL || 'gemma4:e2b',
    ollamaLightModel: process.env.OLLAMA_LIGHT_MODEL || 'mistral:latest',
    ollamaClassifierModel: process.env.OLLAMA_CLASSIFIER_MODEL || 'phi4-mini:latest',
    ollamaEmbedModel: process.env.OLLAMA_EMBED_MODEL || 'mxbai-embed-large',
    ddgsRegion: process.env.DDGS_REGION || 'wt-wt',
    pythonExe: process.env.PYTHON_EXE || path.resolve(workspaceRoot, '.venv', 'Scripts', 'python.exe'),
    piperVoiceModel: process.env.PIPER_VOICE_MODEL || '',
    piperVoiceConfig: process.env.PIPER_VOICE_CONFIG || '',
    whisperApiUrl: process.env.WHISPER_API_URL || '',
    whisperModel: process.env.WHISPER_MODEL || 'whisper-1',
    workspaceRoot: path.resolve(workspaceRoot),
    allowShell: process.env.ALLOW_SHELL !== 'false',
    defaultGitRemote: process.env.DEFAULT_GIT_REMOTE || 'origin'
  }
}
