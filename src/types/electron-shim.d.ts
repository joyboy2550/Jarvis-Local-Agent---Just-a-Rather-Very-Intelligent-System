declare module 'electron' {
  export const BrowserWindow: {
    getFocusedWindow(): unknown
    getAllWindows(): unknown[]
  }

  export const dialog: {
    showMessageBox(
      window: unknown,
      options: {
        type?: string
        buttons?: string[]
        defaultId?: number
        cancelId?: number
        noLink?: boolean
        title?: string
        message?: string
        detail?: string
      }
    ): Promise<{ response: number }>
  }

  export const shell: {
    openExternal(url: string): Promise<void>
  }
}
