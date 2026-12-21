export function readJsonFile(path: string): any
export function resolvePluginDataPaths(options?: {
  env?: NodeJS.ProcessEnv
  modulePath?: string
  pluginId?: string
  dataDir?: string
  storagePath?: string
  scan?: boolean
}): { pluginId: string; pluginKey: string; userDataDir: string; dataDir: string; legacyDir: string | null; storagePath: string }
