import { confirmWithUser } from '../hostBridge'

const SAFE_SHELL_ALLOWLIST = [
  /^pwd$/i,
  /^echo\s+/i,
  /^dir(?:\s|$)/i,
  /^ls(?:\s|$)/i,
  /^type\s+/i,
  /^cat\s+/i,
  /^rg(?:\s|$)/i,
  /^git\s+status(?:\s|$)/i,
  /^git\s+rev-parse(?:\s|$)/i,
  /^npm\.cmd\s+run\s+dev(?:\s|$)/i,
  /^npm\.cmd\s+run\s+(typecheck|build)(?:\s|$)/i,
  /^python(?:\.exe)?\s+.+$/i,
  /^python(?:\.exe)?\s+--version$/i
]

export async function ensureShellAllowed(command: string, workingDirectory: string): Promise<void> {
  const allowed = SAFE_SHELL_ALLOWLIST.some((rule) => rule.test(command.trim()))
  if (!allowed) {
    throw new Error(`Shell command is not in the safe allowlist: ${command}`)
  }

  const confirmed = await confirmWithUser(
    'Allow shell command?',
    `Jarvis wants to run this safe shell command:\n\n${command}\n\nWorking directory:\n${workingDirectory}`
  )
  if (!confirmed) {
    throw new Error('Action cancelled by user.')
  }
}

export async function confirmFileWrite(targetPath: string, contentLength: number): Promise<void> {
  const confirmed = await confirmWithUser(
    'Allow file write?',
    `Jarvis wants to write this file:\n\n${targetPath}\n\nContent length: ${contentLength} characters`
  )
  if (!confirmed) {
    throw new Error('Action cancelled by user.')
  }
}

export async function confirmGitPush(workingDirectory: string, message: string, remote: string, branch?: string): Promise<void> {
  const confirmed = await confirmWithUser(
    'Allow git commit and push?',
    `Jarvis wants to commit and push changes.\n\nDirectory:\n${workingDirectory}\n\nMessage:\n${message}\n\nRemote: ${remote}${branch ? `\nBranch: ${branch}` : ''}`
  )
  if (!confirmed) {
    throw new Error('Action cancelled by user.')
  }
}
