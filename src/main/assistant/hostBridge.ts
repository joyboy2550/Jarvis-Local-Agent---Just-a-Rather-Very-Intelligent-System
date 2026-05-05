import { execFile } from 'node:child_process'

export function isHeadlessJarvisHost(): boolean {
  return process.env.JARVIS_WEB_API === '1' || process.env.JARVIS_HOST === 'web'
}

function execFileAsync(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { windowsHide: true }, (error) => {
      if (error) {
        reject(error)
        return
      }

      resolve()
    })
  })
}

export async function confirmWithUser(title: string, detail: string): Promise<boolean> {
  if (isHeadlessJarvisHost()) {
    console.warn(`[Jarvis web API] Auto-approved: ${title}`)
    return true
  }

  if (process.versions.electron) {
    const { BrowserWindow, dialog } = await import('electron')
    const ownerWindow = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0]
    const result = await dialog.showMessageBox(ownerWindow ?? null, {
      type: 'warning',
      buttons: ['Allow', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
      title,
      message: title,
      detail
    })
    return result.response === 0
  }

  console.warn(`[Jarvis] Auto-approved (no Electron UI): ${title}`)
  return true
}

export async function openExternalUrl(url: string): Promise<void> {
  if (process.versions.electron) {
    const { shell } = await import('electron')
    await shell.openExternal(url)
    return
  }

  const platform = process.platform
  if (platform === 'win32') {
    await execFileAsync('cmd.exe', ['/c', 'start', '', url])
  } else if (platform === 'darwin') {
    await execFileAsync('open', [url])
  } else {
    await execFileAsync('xdg-open', [url])
  }
}
