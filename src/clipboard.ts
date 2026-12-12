import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { env, platform } from 'node:process'

function copyWith(command: string, args: string[], text: string): Promise<boolean> {
  return new Promise(resolve => {
    const process = spawn(command, args, {
      stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true, timeout: 2000
    })
    process.on('error', () => resolve(false))
    process.on('close', code => resolve(code === 0))
    process.stdin.on('error', () => resolve(false))
    process.stdin.end(text, 'utf8')
  })
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (platform === 'win32') {
    const powershell = join(env.SystemRoot ?? 'C:/Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    return copyWith(powershell, ['-NoProfile', '-NonInteractive', '-Command',
      '[Console]::InputEncoding = [Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd()) -ErrorAction Stop'], text)
  }
  if (platform === 'darwin') return copyWith('/usr/bin/pbcopy', [], text)
  if (env.WAYLAND_DISPLAY && await copyWith('wl-copy', [], text)) return true
  return !!env.DISPLAY && await copyWith('xclip', ['-selection', 'clipboard'], text)
}
