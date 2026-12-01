# Encrypts secrets in an env file with Windows DPAPI (LocalMachine), bound to THIS machine.
# Run it ON THE CUSTOMER SERVER, inside the app folder:
#   powershell -ExecutionPolicy Bypass -File scripts\encrypt-env.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\encrypt-env.ps1 -Keys DATABASE_URL,GEMINI_API_KEY -EnvFile .env.local
# Each KEY=value becomes KEY_ENC=dpapi:<base64>; the plain line is removed. A backup is NOT kept on purpose.
# The app (lib/secure-env.ts via instrumentation.ts) decrypts *_ENC at startup into memory only.
param(
  [string[]]$Keys = @('DATABASE_URL'),
  [string]$EnvFile = '.env.local'
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
# with -File, "-Keys A,B" arrives as one string "A,B"
$Keys = @($Keys | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })

if (-not (Test-Path $EnvFile)) { throw "Env file not found: $EnvFile" }
$lines = [IO.File]::ReadAllLines((Resolve-Path $EnvFile), [Text.Encoding]::UTF8)
$found = @{}
$out = foreach ($line in $lines) {
  $m = [regex]::Match($line, '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$')
  if ($m.Success -and $Keys -contains $m.Groups[1].Value) {
    $key = $m.Groups[1].Value
    $value = $m.Groups[2].Value.Trim()
    if ($value.Length -ge 2 -and (($value[0] -eq '"' -and $value[-1] -eq '"') -or ($value[0] -eq "'" -and $value[-1] -eq "'"))) {
      $value = $value.Substring(1, $value.Length - 2)
    }
    $enc = [Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($value), $null, 'LocalMachine')
    $found[$key] = $true
    "${key}_ENC=dpapi:" + [Convert]::ToBase64String($enc)
  } else {
    $line
  }
}
[IO.File]::WriteAllLines((Resolve-Path $EnvFile), [string[]]$out, (New-Object Text.UTF8Encoding $false))

foreach ($k in $Keys) {
  if ($found[$k]) { Write-Host "Encrypted $k -> ${k}_ENC" -ForegroundColor Green }
  else { Write-Host "Not found (skipped): $k" -ForegroundColor Yellow }
}
Write-Host "Done. Restart the app. This file now only works on this machine."
