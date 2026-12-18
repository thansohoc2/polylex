<#
  Installs or updates PolyLex from the published images. No source code needed.

  .\update.ps1                   newest build ("latest")
  .\update.ps1 -Tag sha-1a2b3c4  a specific build
  .\update.ps1 -Rollback         the build that ran before the current one
  .\update.ps1 -SkipSeed         do not run the seed step

  Every run backs up the database first (folder .\backups), pulls the images,
  runs database migrations, starts everything and checks that the site answers.
  Works with Windows PowerShell 5.1 and PowerShell 7.
#>
[CmdletBinding()]
param(
  [string]$Tag,
  [switch]$Rollback,
  [switch]$SkipSeed,
  [switch]$SkipBackup
)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

$historyFile = Join-Path $PSScriptRoot 'deployed-tags.txt'

function Invoke-Native {
  param([string]$Title, [scriptblock]$Command)
  Write-Host ''
  Write-Host "==> $Title" -ForegroundColor Cyan
  & $Command
  if ($LASTEXITCODE -ne 0) { throw "$Title failed (exit code $LASTEXITCODE)" }
}

function Read-DotEnv {
  param([string]$Path)
  $values = @{}
  foreach ($line in Get-Content -LiteralPath $Path) {
    if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
      $values[$Matches[1]] = $Matches[2].Trim().Trim('"').Trim("'")
    }
  }
  return $values
}

function Get-History {
  if (-not (Test-Path -LiteralPath $historyFile)) { return @() }
  return @(Get-Content -LiteralPath $historyFile | Where-Object { $_ -match "`t" } | ForEach-Object { ($_ -split "`t")[1] })
}

foreach ($file in 'docker-compose.yml', '.env', 'backend.env') {
  if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot $file))) {
    throw "Missing $file in $PSScriptRoot. See WINDOWS.md (steps 3 and 4)."
  }
}

$settings = Read-DotEnv (Join-Path $PSScriptRoot '.env')
$httpPort = if ($settings['HTTP_PORT']) { $settings['HTTP_PORT'] } else { '8002' }
$registry = if ($settings['POLYLEX_REGISTRY']) { $settings['POLYLEX_REGISTRY'] } else { 'ghcr.io/thansohoc2' }

if ($Rollback) {
  $history = Get-History
  if ($history.Count -eq 0) { throw 'No earlier deploy is recorded in deployed-tags.txt.' }
  $current = $history[-1]
  $previous = $history | Where-Object { $_ -ne $current } | Select-Object -Last 1
  if (-not $previous) { throw "Only one build ($current) has been deployed here; nothing to roll back to." }
  $Tag = $previous
  $SkipSeed = $true
  Write-Host "Rolling back from $current to $Tag." -ForegroundColor Yellow
  Write-Host 'Database migrations are not undone: a rollback only works if the older build accepts the current database.' -ForegroundColor Yellow
}

if (-not $Tag) { $Tag = if ($settings['POLYLEX_TAG']) { $settings['POLYLEX_TAG'] } else { 'latest' } }
# docker compose reads this before the value in .env.
$env:POLYLEX_TAG = $Tag

try {
  Invoke-Native 'Check that Docker is running' { docker version --format 'Docker {{.Server.Version}}' }

  Invoke-Native "Download images ($Tag)" { docker compose pull }

  Invoke-Native 'Start database and cache' { docker compose up -d --wait postgres redis }

  if (-not $SkipBackup) {
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    New-Item -ItemType Directory -Force -Path (Join-Path $PSScriptRoot 'backups') | Out-Null
    Invoke-Native "Back up the database (backups\polylex-$stamp.dump)" {
      docker compose exec -T postgres sh -c "pg_dump -U `$POSTGRES_USER -d `$POSTGRES_DB -Fc -f /backups/polylex-$stamp.dump"
    }
    # Keep the 14 newest backups.
    Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'backups') -Filter 'polylex-*.dump' |
      Sort-Object LastWriteTime -Descending | Select-Object -Skip 14 | Remove-Item -Force
  }

  Invoke-Native 'Apply database migrations' { docker compose run --rm --no-deps backend npm run migrate:deploy }

  if (-not $SkipSeed) {
    Invoke-Native 'Seed base data (languages and similar)' { docker compose run --rm --no-deps backend npm run db:seed }
  }

  Invoke-Native 'Start the app' { docker compose up -d --remove-orphans --wait --wait-timeout 300 }

  Write-Host ''
  Write-Host '==> Check that the site answers' -ForegroundColor Cyan
  foreach ($path in '/healthz', '/api/v1/health') {
    $url = "http://127.0.0.1:$httpPort$path"
    $response = Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 15
    Write-Host "$url -> $($response.StatusCode)"
  }

  # Record the exact build that runs, so -Rollback can return to it later.
  $ErrorActionPreference = 'Continue'
  # (No double quotes inside the format: Windows PowerShell 5.1 strips them.)
  $labelsJson = "$(docker image inspect "$registry/polylex-backend:$Tag" --format '{{json .Config.Labels}}' 2>$null)"
  $ErrorActionPreference = 'Stop'
  $revision = ''
  if ($labelsJson -and $labelsJson -ne 'null') {
    try { $revision = [string](($labelsJson | ConvertFrom-Json).'org.opencontainers.image.revision') } catch { $revision = '' }
  }
  $deployed = if ($Tag -like 'sha-*') { $Tag }
    elseif ($revision -match '^[0-9a-f]{7,}') { 'sha-' + $revision.Substring(0, 7) }
    else { $Tag }
  Add-Content -LiteralPath $historyFile -Value ("{0}`t{1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $deployed)

  docker image prune -f | Out-Null

  Write-Host ''
  Write-Host "PolyLex $deployed is running at http://localhost:$httpPort" -ForegroundColor Green
  exit 0
}
catch {
  Write-Host ''
  Write-Host "Update failed: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host 'Last log lines:' -ForegroundColor Yellow
  docker compose logs --no-color --tail 80
  Write-Host ''
  Write-Host 'To go back to the build that ran before: .\update.ps1 -Rollback' -ForegroundColor Yellow
  exit 1
}
