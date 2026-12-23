# BugRadar scanner: one-command setup for Windows 10 and 11.
#
#   irm https://raw.githubusercontent.com/Cautiouszeal1/bugradar/main/scripts/scanner.ps1 | iex
#
# Run it again any time to see the scanner's status. Other commands:
#   powershell -ExecutionPolicy Bypass -File "$HOME\.bugradar-scanner\scanner.ps1" [setup|start|stop|status|logs|update|uninstall]
#
# It checks Docker Desktop, asks for your Supabase secret key (typed locally and
# hidden), saves it in %USERPROFILE%\.bugradar-scanner\.env readable only by you,
# and runs the scanner in a locked-down container.

param([string]$Command = "")

# "Continue": native tools write progress to stderr, which "Stop" would treat as a failure.
$ErrorActionPreference = "Continue"
$Repo = "Cautiouszeal1/bugradar"
$Branch = "main"
$Image = if ($env:BUGRADAR_SCANNER_IMAGE) { $env:BUGRADAR_SCANNER_IMAGE } else { "ghcr.io/cautiouszeal1/bugradar-scanner:latest" }
$ScriptUrl = "https://raw.githubusercontent.com/$Repo/$Branch/scripts/scanner.ps1"
$SourceUrl = "https://codeload.github.com/$Repo/tar.gz/refs/heads/$Branch"
$DefaultSupabaseUrl = if ($env:BUGRADAR_SUPABASE_URL) { $env:BUGRADAR_SUPABASE_URL } else { "https://nwrsvjrkuqxqcprgsohq.supabase.co" }
$DefaultAppUrl = if ($env:BUGRADAR_APP_URL) { $env:BUGRADAR_APP_URL } else { "https://bugradar-henna.vercel.app" }
$HomeDir = Join-Path $HOME ".bugradar-scanner"
$EnvFile = Join-Path $HomeDir ".env"
$ComposeFile = Join-Path $HomeDir "compose.yml"
$Project = "bugradar-scanner"

function Say($text) { Write-Host $text }
function Step($text) { Write-Host ""; Write-Host $text -ForegroundColor White }
function Ok($text) { Write-Host "[ok] $text" -ForegroundColor Green }
function Warn($text) { Write-Host "[!] $text" -ForegroundColor Yellow }
# throw, not exit: exit would close the window when run with "irm ... | iex".
function Fail($text) { Write-Host "[x] $text" -ForegroundColor Red; throw "BugRadar scanner setup stopped." }

function Ask($prompt, $default) {
  $label = if ($default) { "$prompt [$default]" } else { $prompt }
  $answer = Read-Host $label
  if ([string]::IsNullOrWhiteSpace($answer)) { return $default }
  return $answer.Trim()
}

function Ask-Secret($prompt) {
  $secure = Read-Host $prompt -AsSecureString
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

function Confirm($prompt, $default) {
  $answer = Ask "$prompt (y/n)" $default
  return ($answer -match '^[Yy]')
}

function Test-Docker {
  & docker info *> $null
  return ($LASTEXITCODE -eq 0)
}

function Compose { & docker compose -p $Project -f $ComposeFile @args }

function Ensure-Docker {
  Step "1. Checking Docker"
  if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Say "Docker Desktop isn't installed. Install it, open it once, then run this command again:"
    Say "  https://www.docker.com/products/docker-desktop/"
    if (Get-Command winget -ErrorAction SilentlyContinue) {
      if (Confirm "Install Docker Desktop now with winget?" "y") {
        winget install -e --id Docker.DockerDesktop --accept-package-agreements
        Fail "Restart Windows if Docker asks you to, open Docker Desktop, then run this command again."
      }
    } elseif (Confirm "Open the download page now?" "y") {
      Start-Process "https://www.docker.com/products/docker-desktop/"
    }
    Fail "Run this command again once Docker Desktop is installed and open."
  }
  if (-not (Test-Docker)) {
    Say "Starting Docker Desktop..."
    $exe = Join-Path $env:ProgramFiles "Docker\Docker\Docker Desktop.exe"
    if (Test-Path $exe) { Start-Process $exe } else { Fail "Open Docker Desktop, wait for 'Engine running', then run this again." }
    $waited = 0
    while (-not (Test-Docker)) {
      Start-Sleep -Seconds 3; $waited += 3
      if ($waited -ge 180) { Fail "Docker Desktop didn't start. Open it, wait for 'Engine running', then run this again." }
    }
  }
  & docker compose version *> $null
  if ($LASTEXITCODE -ne 0) { Fail "Docker Compose is missing. Update Docker Desktop and try again." }
  $mem = 0
  try { $mem = [int64](& docker info --format '{{.MemTotal}}') } catch { $mem = 0 }
  if ($mem -gt 0 -and $mem -lt 1900000000) {
    Warn ("Docker has {0} MB of memory. The scanner needs about 2 GB." -f [int]($mem / 1MB))
  }
  Ok "Docker is ready"
}

function Test-Key($url, $key) {
  $body = '{"p_bucket":"scanner_setup","p_subject":"key_check","p_window_seconds":60,"p_max":1000}'
  $headers = @{ apikey = $key; Authorization = "Bearer $key" }
  try {
    Invoke-RestMethod -Method Post -Uri "$url/rest/v1/rpc/consume_rate_limit" -Headers $headers `
      -ContentType "application/json" -Body $body -TimeoutSec 20 -ErrorAction Stop | Out-Null
    return $true
  } catch {
    $code = 0
    if ($_.Exception.Response) { $code = [int]$_.Exception.Response.StatusCode }
    switch ($code) {
      0 { Warn "Couldn't reach $url. Check your internet connection." }
      { $_ -eq 401 -or $_ -eq 403 } { Warn "Supabase refused this key (HTTP $code). Use the secret key, not the publishable one." }
      404 { Warn "Supabase answered 404. Run supabase/setup.sql in the SQL editor first." }
      default { Warn "Supabase answered HTTP $code." }
    }
    return $false
  }
}

function Protect-File($path) {
  # Only the current user may read the file.
  $acl = New-Object System.Security.AccessControl.FileSecurity
  $acl.SetAccessRuleProtection($true, $false)
  $user = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
  $rule = New-Object System.Security.AccessControl.FileSystemAccessRule($user, "FullControl", "Allow")
  $acl.AddAccessRule($rule)
  Set-Acl -Path $path -AclObject $acl
}

function Write-Utf8($path, $text) {
  [System.IO.File]::WriteAllText($path, $text, (New-Object System.Text.UTF8Encoding($false)))
}

function Write-Compose {
  $compose = @"
# Written by scanner.ps1. Same hardening as packages/scanner/docker-compose.yml.
services:
  scanner:
    image: $Image
    env_file: .env
    environment:
      NODE_ENV: production
      SCANNER_DEV_ALLOW_LOOPBACK: "false"
    restart: unless-stopped
    read_only: true
    tmpfs:
      - /tmp:size=512m
    cap_drop: [ALL]
    security_opt:
      - no-new-privileges:true
    mem_limit: 1536m
    cpus: 1.5
    pids_limit: 512
    stop_grace_period: 45s
    dns: [1.1.1.1, 9.9.9.9]
    logging:
      driver: json-file
      options: { max-size: "5m", max-file: "2" }
"@
  Write-Utf8 $ComposeFile ($compose -replace "`r`n", "`n")
}

function Get-Image {
  Step "3. Downloading the scanner"
  Say "About 1 GB the first time. This can take a few minutes."
  & docker pull $Image
  if ($LASTEXITCODE -eq 0) { Ok "Scanner downloaded"; return }
  Warn "The ready-made download isn't available, so the scanner will be built on this computer (10-20 minutes)."
  $src = Join-Path $HomeDir "src"
  if (Test-Path $src) { Remove-Item -Recurse -Force $src }
  New-Item -ItemType Directory -Path $src | Out-Null
  $archive = Join-Path $HomeDir "source.tar.gz"
  Invoke-WebRequest -Uri $SourceUrl -OutFile $archive -UseBasicParsing -ErrorAction Stop
  & tar -xzf $archive -C $src --strip-components=1
  Remove-Item $archive
  & docker build -f (Join-Path $src "packages/scanner/Dockerfile") -t $Image $src
  if ($LASTEXITCODE -ne 0) { Fail "The build failed. The lines above say why." }
  Ok "Scanner built"
}

function Save-Self {
  $target = Join-Path $HomeDir "scanner.ps1"
  if ($PSCommandPath -and ((Resolve-Path $PSCommandPath).Path -eq $target)) { return }
  if ($PSCommandPath) { Copy-Item $PSCommandPath $target -Force }
  else { try { Invoke-WebRequest -Uri $ScriptUrl -OutFile $target -UseBasicParsing } catch { } }
}

function Wait-ForStart {
  for ($i = 0; $i -lt 30; $i++) {
    $output = (Compose logs --no-color scanner 2>$null) -join "`n"
    if ($output -match '"worker started"') { Ok "The scanner is running and waiting for scans"; return }
    if ($output -match 'Missing SUPABASE|Invalid scanner configuration') {
      Compose logs --no-color --tail 20 scanner
      Fail "The scanner couldn't start. The lines above say why."
    }
    Start-Sleep -Seconds 2
  }
  Warn "The scanner is starting slowly. Check it by running this command again."
}

function Cmd-Setup {
  Say "BugRadar scanner setup"
  Say "This computer will run BugRadar scans for your account while it's on and online."
  Ensure-Docker

  Step "2. Connecting to your Supabase project"
  Say "Find your secret key in Supabase: Project Settings > API Keys > Secret keys."
  Say "It starts with sb_secret_. Paste it below (right-click pastes); it stays hidden."
  Say "First, press Enter to keep the project URL shown in brackets."
  while ($true) {
    $supabaseUrl = (Ask "Supabase project URL" $DefaultSupabaseUrl).TrimEnd("/")
    if ($supabaseUrl.StartsWith("sb_") -or $supabaseUrl.StartsWith("eyJ")) {
      Warn "That's a key, not the URL, so it was not saved. Press Enter here; the key comes next."
      Warn "The key showed on screen: run Clear-Host afterwards to clear it."
      continue
    }
    if ($supabaseUrl.StartsWith("https://")) { break }
    Warn "The Supabase URL starts with https://. Press Enter to use the one in brackets."
  }
  while ($true) {
    $key = (Ask-Secret "Supabase secret key") -replace '\s', ''
    if (-not $key) { Warn "Nothing was pasted. Try again."; continue }
    if ($key.StartsWith("sb_publishable_")) { Warn "That's the publishable key. Copy the one under Secret keys (sb_secret_...)."; continue }
    if (-not ($key.StartsWith("sb_secret_") -or $key.StartsWith("eyJ"))) { Warn "That doesn't look like a Supabase secret key (sb_secret_...)."; continue }
    if (Test-Key $supabaseUrl $key) { Ok "Key accepted"; break }
  }
  $appUrl = (Ask "BugRadar web address" $DefaultAppUrl).TrimEnd("/")
  $suffix = -join ((48..57) + (97..122) | Get-Random -Count 6 | ForEach-Object { [char]$_ })
  $machine = ($env:COMPUTERNAME -replace '[^A-Za-z0-9-]', '').ToLower()
  if ($machine.Length -gt 40) { $machine = $machine.Substring(0, 40) }
  $workerId = "scanner-$machine-$suffix"

  New-Item -ItemType Directory -Force -Path $HomeDir | Out-Null
  $envText = "# BugRadar scanner settings. This file holds your secret key: keep it private.`n" +
    "SUPABASE_URL=$supabaseUrl`nSUPABASE_SECRET_KEY=$key`nNEXT_PUBLIC_APP_URL=$appUrl`n" +
    "SCANNER_WORKER_ID=$workerId`nSCANNER_ALLOWED_PORTS=80,443`nSCANNER_MAX_CONCURRENCY=2`n"
  Write-Utf8 $EnvFile $envText
  Protect-File $EnvFile
  $key = $null; $envText = $null
  Write-Compose
  Save-Self
  Ok "Settings saved in $EnvFile (only you can read it)"

  Get-Image
  Step "4. Starting the scanner"
  Compose up -d --remove-orphans
  Wait-ForStart
  Say ""
  Say "Done. Queued scans start within a few seconds."
  Say "It keeps running in the background while Docker Desktop is open. In Docker Desktop,"
  Say "turn on Settings > General > 'Start Docker Desktop when you sign in'."
  Say ""
  Say "To check on it later, run the same command again. Other commands:"
  Say "  powershell -ExecutionPolicy Bypass -File `"$HomeDir\scanner.ps1`" stop|start|logs|update|uninstall"
}

function Need-Install {
  if (-not ((Test-Path $EnvFile) -and (Test-Path $ComposeFile))) { Fail "The scanner isn't set up yet. Run the setup command first." }
  if (-not (Test-Docker)) { Fail "Docker isn't running. Open Docker Desktop and try again." }
}

function Cmd-Status {
  Need-Install
  $state = (Compose ps --format '{{.State}}' scanner 2>$null | Select-Object -First 1)
  if ($state -eq "running") {
    Ok "The scanner is running"
    Say "Latest activity:"
    Compose logs --no-color --tail 5 scanner
  } else {
    Warn "The scanner is stopped. Start it with the 'start' command."
  }
}

function Cmd-Uninstall {
  if (-not (Test-Path $HomeDir)) { Ok "Nothing to remove."; return }
  if (-not (Confirm "Stop the scanner and delete its settings, including the saved key?" "n")) { Say "Nothing changed."; return }
  if ((Test-Docker) -and (Test-Path $ComposeFile)) {
    Compose down --remove-orphans
    & docker image rm $Image *> $null
  }
  Remove-Item -Recurse -Force $HomeDir
  Ok "Removed."
}

if (-not $Command) { $Command = if (Test-Path $EnvFile) { "status" } else { "setup" } }
switch ($Command) {
  { $_ -in "setup", "install" } { Cmd-Setup }
  "start" { Need-Install; Compose up -d; Wait-ForStart }
  "stop" { Need-Install; Compose stop; Ok "The scanner is stopped. Queued scans wait until you start it again." }
  "status" { Cmd-Status }
  "logs" { Need-Install; Compose logs --no-color --tail 50 -f scanner }
  "update" { Need-Install; Write-Compose; Get-Image; Compose up -d --remove-orphans; Save-Self; Wait-ForStart }
  "uninstall" { Cmd-Uninstall }
  default { Fail "Unknown command '$Command'. Use: setup, start, stop, status, logs, update or uninstall." }
}
