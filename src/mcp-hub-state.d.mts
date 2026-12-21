export function writeHubFileAtomic(path: string, content: string | Buffer): void
export function migrateHubLedger(dataDir: string, legacyDir: string | null, ledgerPath?: string): void
export function isHubToken(value: unknown): value is string
export function loadHubToken(dataDir: string, legacyDir?: string | null, ledgerPath?: string, lockPath?: string): string
