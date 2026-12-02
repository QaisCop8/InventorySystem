# Backs up the on-prem (standalone) PostgreSQL databases: the management DB named in DATABASE_URL plus every
# company DB (co_*), one pg_dump custom-format file each, into <BackupDir>\yyyy-MM-dd_HHmm\. Old folders are
# deleted after -KeepDays. Normally started by scripts\backup-db.bat (see there for scheduling).
#
# DATABASE_URL is read from the app's .env.local — plain, or DATABASE_URL_ENC=dpapi:... written by encrypt-env.ps1
# (LocalMachine scope, so this only works on the server that encrypted it).
#
# Restore one DB:  pg_restore -h HOST -p PORT -U USER -d DBNAME --clean --if-exists "file.dump"
param(
  [string]$AppDir = (Split-Path -Parent $PSScriptRoot),
  [string]$EnvFile = '.env.local',
  [string]$BackupDir = '',
  [int]$KeepDays = 14,
  [string]$PgBin = ''
)
$ErrorActionPreference = 'Stop'
if (-not $BackupDir) { $BackupDir = Join-Path $AppDir 'backups' }
New-Item -ItemType Directory -Force $BackupDir | Out-Null
$log = Join-Path $BackupDir 'backup.log'
function Write-Log([string]$text, [string]$color = 'Gray') {
  $line = '{0:yyyy-MM-dd HH:mm:ss}  {1}' -f (Get-Date), $text
  Write-Host $line -ForegroundColor $color
  Add-Content -Path $log -Value $line -Encoding UTF8
}

try {
  # ── DATABASE_URL (plain or DPAPI): -EnvFile, then .env.local / .env.production / .env in the app folder,
  #    then Windows environment variables (process, machine, user) — same sources the Next server reads ──
  function Resolve-DbUrl([string]$name, [string]$value) {
    $value = "$value".Trim().Trim('"').Trim("'")
    if (-not $value) { return $null }
    if ($name -eq 'DATABASE_URL_ENC') {
      if (-not $value.StartsWith('dpapi:')) { throw 'DATABASE_URL_ENC must start with dpapi:' }
      Add-Type -AssemblyName System.Security
      $bytes = [Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($value.Substring(6)), $null, 'LocalMachine')
      return [Text.Encoding]::UTF8.GetString($bytes)
    }
    return $value
  }
  $url = $null
  $source = $null
  $candidates = @($EnvFile, '.env.local', '.env.production.local', '.env.production', '.env') | Select-Object -Unique |
    ForEach-Object { if ([IO.Path]::IsPathRooted($_)) { $_ } else { Join-Path $AppDir $_ } }
  foreach ($envPath in $candidates) {
    if ($url -or -not (Test-Path $envPath)) { continue }
    $found = @{}
    foreach ($line in [IO.File]::ReadAllLines($envPath, [Text.Encoding]::UTF8)) {
      $m = [regex]::Match($line, '^\s*(DATABASE_URL(?:_ENC)?)\s*=\s*(.*)$')
      if ($m.Success) { $found[$m.Groups[1].Value] = $m.Groups[2].Value }
    }
    foreach ($name in 'DATABASE_URL_ENC', 'DATABASE_URL') {
      if (-not $url -and $found.ContainsKey($name)) { $url = Resolve-DbUrl $name $found[$name]; if ($url) { $source = "$envPath ($name)" } }
    }
  }
  if (-not $url) {
    foreach ($scope in 'Process', 'Machine', 'User') {
      foreach ($name in 'DATABASE_URL_ENC', 'DATABASE_URL') {
        if (-not $url) { $url = Resolve-DbUrl $name ([Environment]::GetEnvironmentVariable($name, $scope)); if ($url) { $source = "$scope environment variable $name" } }
      }
    }
  }
  if (-not $url) { throw "DATABASE_URL not found. Looked in: $($candidates -join ', ') and Windows environment variables. Run the script from the app folder's scripts folder, or pass -EnvFile <path to env file>." }
  Write-Log "Connection settings from: $source"

  $uri = [Uri]$url
  $dbHost = $uri.Host
  $port = if ($uri.Port -gt 0) { $uri.Port } else { 5432 }
  $userInfo = $uri.UserInfo.Split(':', 2)
  $user = [Uri]::UnescapeDataString($userInfo[0])
  $env:PGPASSWORD = if ($userInfo.Count -gt 1) { [Uri]::UnescapeDataString($userInfo[1]) } else { '' }
  $mainDb = [Uri]::UnescapeDataString($uri.AbsolutePath.TrimStart('/'))
  if (-not $mainDb) { $mainDb = 'postgres' }
  if ($url -match 'sslmode=require') { $env:PGSSLMODE = 'require' }

  # ── pg_dump / psql: -PgBin, PATH, then the newest C:\Program Files\PostgreSQL\<ver>\bin ──
  if (-not $PgBin) {
    $cmd = Get-Command pg_dump.exe -ErrorAction SilentlyContinue
    if ($cmd) { $PgBin = Split-Path -Parent $cmd.Source }
    else {
      $PgBin = Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\pg_dump.exe' -ErrorAction SilentlyContinue |
        Sort-Object { [double]($_.Directory.Parent.Name -replace '[^\d.]', '') } -Descending |
        Select-Object -First 1 | ForEach-Object { $_.DirectoryName }
    }
  }
  if (-not $PgBin -or -not (Test-Path (Join-Path $PgBin 'pg_dump.exe'))) { throw 'pg_dump.exe not found — install PostgreSQL client tools or pass -PgBin "C:\Program Files\PostgreSQL\16\bin"' }
  $pgDump = Join-Path $PgBin 'pg_dump.exe'
  $psql = Join-Path $PgBin 'psql.exe'

  # ── databases: management DB + all company DBs ──
  $companyDbs = & $psql -h $dbHost -p $port -U $user -d $mainDb -At -w -c "SELECT datname FROM pg_database WHERE datname LIKE 'co\_%' AND NOT datistemplate ORDER BY datname"
  if ($LASTEXITCODE -ne 0) { throw "Cannot connect to $dbHost`:$port/$mainDb as $user" }
  $databases = @($mainDb) + @($companyDbs | Where-Object { $_ -and $_ -ne $mainDb })

  $target = Join-Path $BackupDir ('{0:yyyy-MM-dd_HHmm}' -f (Get-Date))
  New-Item -ItemType Directory -Force $target | Out-Null
  Write-Log "Backup started: $($databases.Count) database(s) -> $target" 'Cyan'
  $failed = 0
  foreach ($db in $databases) {
    $file = Join-Path $target "$db.dump"
    & $pgDump -h $dbHost -p $port -U $user -w -Fc -Z 6 -f $file $db 2>&1 | ForEach-Object { Write-Log "  $db : $_" 'Yellow' }
    if ($LASTEXITCODE -eq 0 -and (Test-Path $file)) {
      Write-Log ("  OK   {0}  ({1:N1} MB)" -f $db, ((Get-Item $file).Length / 1MB)) 'Green'
    } else {
      $failed++
      Write-Log "  FAIL $db (pg_dump exit $LASTEXITCODE)" 'Red'
    }
  }

  # ── retention ──
  if ($KeepDays -gt 0) {
    Get-ChildItem $BackupDir -Directory | Where-Object { $_.Name -match '^\d{4}-\d{2}-\d{2}_\d{4}$' -and $_.CreationTime -lt (Get-Date).AddDays(-$KeepDays) } | ForEach-Object {
      Remove-Item $_.FullName -Recurse -Force
      Write-Log "  removed old backup $($_.Name)"
    }
  }

  if ($failed) { Write-Log "Backup finished with $failed failure(s)" 'Red'; exit 1 }
  Write-Log 'Backup finished successfully' 'Green'
  exit 0
} catch {
  Write-Log "ERROR: $($_.Exception.Message)" 'Red'
  exit 1
} finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}
