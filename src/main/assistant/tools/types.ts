export interface ToolExecutionResult {
  ok: boolean
  name: string
  summary: string
  raw: unknown
  durationMs: number
  retryable?: boolean
}

export interface ToolContextBase {
  workspaceRoot: string
  allowShell: boolean
  pythonExe: string
  defaultGitRemote: string
  ddgsRegion: string
}
