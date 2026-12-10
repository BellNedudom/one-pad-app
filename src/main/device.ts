// "Forgot your code?" on this computer: the operating system checks that it is really you
// (Windows Hello, or Touch ID / login password on a Mac).
//
// The note key is stored protected by the system (Keychain on macOS, the Windows data
// protection that Credential Manager is built on), so it is useless on another computer
// or in another user account. The check below stands in front of using it.

import { app, safeStorage, systemPreferences, type BrowserWindow } from 'electron'
import { spawn } from 'child_process'
import { join } from 'path'
import type { DeviceAuth } from '../shared/types'

export type VerifyResult = 'ok' | 'cancelled' | 'unavailable'

/** Tests can replace the Windows Hello prompt. Never possible in the installed app. */
const fake = app.isPackaged ? undefined : process.env.ONEPAD_FAKE_DEVICE_AUTH

// Windows PowerShell can call Windows Hello directly, so no extra compiled module is needed.
// The prompt is attached to the OnePad window so that it opens in front of it.
const HELLO_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $ui = [Windows.Security.Credentials.UI.UserConsentVerifier, Windows.Security.Credentials.UI, ContentType = WindowsRuntime]
  $resultType = [Windows.Security.Credentials.UI.UserConsentVerificationResult, Windows.Security.Credentials.UI, ContentType = WindowsRuntime]
  $availType = [Windows.Security.Credentials.UI.UserConsentVerifierAvailability, Windows.Security.Credentials.UI, ContentType = WindowsRuntime]
  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation${'`'}1' } | Select-Object -First 1
  function Wait-Async($op, $type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
  $avail = Wait-Async ($ui::CheckAvailabilityAsync()) $availType
  if ($env:ONEPAD_HELLO_MODE -eq 'check') { Write-Output "availability:$avail"; exit 0 }
  if ("$avail" -ne 'Available') { Write-Output 'result:unavailable'; exit 0 }
  $op = $null
  try {
    Add-Type -ReferencedAssemblies System.Runtime.InteropServices.WindowsRuntime, System.Runtime.WindowsRuntime -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
[ComImport, Guid("39E050C3-4E74-441A-8DC0-B81104DF949C"), InterfaceType(ComInterfaceType.InterfaceIsIInspectable)]
public interface IUserConsentVerifierInterop {
  [return: MarshalAs(UnmanagedType.IInspectable)]
  object RequestVerificationForWindowAsync(IntPtr window, [MarshalAs(UnmanagedType.HString)] string message, [In] ref Guid riid);
}
public static class OnePadHello {
  public static object Ask(Type verifier, IntPtr window, string message, Guid riid) {
    var interop = (IUserConsentVerifierInterop)WindowsRuntimeMarshal.GetActivationFactory(verifier);
    return interop.RequestVerificationForWindowAsync(window, message, ref riid);
  }
}
'@
    $riid = ([Windows.Foundation.IAsyncOperation${'`'}1, Windows.Foundation, ContentType = WindowsRuntime]).MakeGenericType($resultType).GUID
    $op = [OnePadHello]::Ask($ui, [IntPtr][int64]$env:ONEPAD_HELLO_WINDOW, $env:ONEPAD_HELLO_MESSAGE, $riid)
  } catch { [Console]::Error.WriteLine("interop: $_") }
  if ($env:ONEPAD_HELLO_MODE -eq 'interop-test') { Write-Output "interop:$($null -ne $op)"; exit 0 }
  if ($null -eq $op) { $op = $ui::RequestVerificationAsync($env:ONEPAD_HELLO_MESSAGE) }
  $result = Wait-Async $op $resultType
  if ("$result" -eq 'Verified') { Write-Output 'result:ok' }
  elseif ("$result" -eq 'Canceled' -or "$result" -eq 'RetriesExhausted') { Write-Output 'result:cancelled' }
  else { Write-Output 'result:unavailable' }
} catch { [Console]::Error.WriteLine("$_"); Write-Output 'result:unavailable' }
`

function runHello(env: Record<string, string>, timeoutMs: number): Promise<string> {
  return new Promise((resolve) => {
    const exe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const encoded = Buffer.from(HELLO_SCRIPT, 'utf16le').toString('base64')
    const child = spawn(exe, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
      env: { ...process.env, ...env },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let out = ''
    let err = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (err += d))
    const timer = setTimeout(() => child.kill(), timeoutMs)
    const finish = () => {
      clearTimeout(timer)
      if (err.includes('interop:')) console.error('Windows Hello', err.slice(0, 400))
      resolve(out)
    }
    child.on('error', finish)
    child.on('close', finish)
  })
}

let available: Promise<DeviceAuth | null> | null = null

/** Which check this computer offers, or null if none is set up. */
export function deviceAuth(): Promise<DeviceAuth | null> {
  if (fake) return Promise.resolve('windows-hello')
  if (!safeStorage.isEncryptionAvailable()) return Promise.resolve(null)
  if (process.platform === 'darwin') return Promise.resolve(systemPreferences.canPromptTouchID() ? 'touch-id' : null)
  if (process.platform !== 'win32') return Promise.resolve(null)
  // Someone may set up Windows Hello while OnePad is open, so only a "yes" is remembered.
  available ??= runHello({ ONEPAD_HELLO_MODE: 'check' }, 20_000).then((out) => {
    if (out.includes('availability:Available')) return 'windows-hello'
    available = null
    return null
  })
  return available
}

export async function verifyUser(win: BrowserWindow | null, message: string): Promise<VerifyResult> {
  if (fake) return fake === 'ok' ? 'ok' : 'cancelled'
  if ((await deviceAuth()) === null) return 'unavailable'
  if (process.platform === 'darwin') {
    return systemPreferences.promptTouchID(message).then(
      () => 'ok' as const,
      () => 'cancelled' as const
    )
  }
  const handle = win?.getNativeWindowHandle()
  const id = handle ? (handle.length >= 8 ? handle.readBigUInt64LE() : BigInt(handle.readUInt32LE())) : 0n
  const out = await runHello({ ONEPAD_HELLO_MODE: 'verify', ONEPAD_HELLO_MESSAGE: message, ONEPAD_HELLO_WINDOW: String(id) }, 180_000)
  if (out.includes('result:ok')) return 'ok'
  return out.includes('result:unavailable') ? 'unavailable' : 'cancelled'
}

// ---------- protecting note keys with the system ----------

export const protectKey = (key: Buffer): string => safeStorage.encryptString(key.toString('base64')).toString('base64')

/** Null when it was protected by another computer or user account. */
export function unprotectKey(blob: string): Buffer | null {
  try {
    const key = Buffer.from(safeStorage.decryptString(Buffer.from(blob, 'base64')), 'base64')
    return key.length === 32 ? key : null
  } catch {
    return null
  }
}
