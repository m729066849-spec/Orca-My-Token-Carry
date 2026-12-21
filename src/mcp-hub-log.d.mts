export const HUB_LOG_MAX_BYTES: number
export function redactHubLog(value: unknown, secrets?: string[]): string
export function prepareHubLog(path: string, incomingBytes?: number): void
export function createHubLogger(path: string | null, secrets?: string[]): ((message: unknown) => void) & { close(): void }
export function captureHubStderr(stream: NodeJS.ReadableStream, log: (message: unknown) => void, label: string): void
