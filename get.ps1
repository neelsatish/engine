# Engine one-line installer for Windows 10 and 11 (stock Windows PowerShell 5.1 and the built-in curl.exe).
#
#   curl.exe -fsSL https://raw.githubusercontent.com/neelsatish/engine/master/get.ps1 | powershell -NoProfile -ExecutionPolicy Bypass -Command -
#
# Downloads the latest release's installer, runs it silently (per user, no admin prompt) and opens Engine.
# Use curl.exe, not curl: in Windows PowerShell 5.1, curl is an alias for Invoke-WebRequest.
#
# Environment:
#   ENGINE_VERSION   install that release (for example engine-v0.2.13) instead of the latest
#   ENGINE_REPO      GitHub owner/repo to download from (default neelsatish/engine)
#   ENGINE_URL       exact installer URL to use instead
#   ENGINE_NO_OPEN   set to 1 to install without starting Engine
#
# Read from stdin, PowerShell runs each complete statement as soon as it has it, so everything sits in one
# script block that closes on the last line: a download cut off halfway through runs nothing. Keep this file
# ASCII; Windows PowerShell reads piped text in the console code page.

& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'

  # Keep in step with the "Attach to a draft release" step in .github/workflows/release.yml.
  $name = 'Engine-windows-x64-setup.exe'
  $repo = if ($env:ENGINE_REPO) { $env:ENGINE_REPO } else { 'neelsatish/engine' }
  $url = $env:ENGINE_URL

  if (-not [Environment]::Is64BitOperatingSystem) {
    Write-Host 'error: Engine needs 64-bit Windows.' -ForegroundColor Red
    exit 1
  }

  $tmp = Join-Path ([IO.Path]::GetTempPath()) ('engine-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  $setup = Join-Path $tmp $name

  try {
    Write-Host 'Engine installer'
    if (-not $url) {
      $tag = $env:ENGINE_VERSION
      if (-not $tag) {
        $feedUri = "https://raw.githubusercontent.com/$repo/updates/latest.json"
        try { $feed = Invoke-RestMethod -Uri $feedUri -UseBasicParsing } catch { throw 'Could not read the Engine Desktop release feed. Check your connection and that a desktop release is published.' }
        if ($feed.version -notmatch '^\d+\.\d+\.\d+$') { throw 'The Engine Desktop release feed has an invalid version.' }
        $tag = "engine-v$($feed.version)"
      }
      $url = "https://github.com/$repo/releases/download/$tag/$name"
    }
    Write-Host "-> downloading $url"
    $curl = Get-Command curl.exe -CommandType Application -ErrorAction SilentlyContinue
    if ($curl) {
      & $curl.Source -fsSL $url -o $setup
      if ($LASTEXITCODE -ne 0) { throw "download failed: $url (curl exit code $LASTEXITCODE)" }
    } else {
      [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
      Invoke-WebRequest -Uri $url -OutFile $setup -UseBasicParsing
    }
    if (-not (Test-Path $setup) -or (Get-Item $setup).Length -lt 1MB) { throw "download failed: $url" }

    # Close a running copy so the installer can replace it (roamies: its program name before the rename).
    $dirs = @((Join-Path $env:LOCALAPPDATA 'Programs/Engine'), (Join-Path $env:LOCALAPPDATA 'Engine'), (Join-Path $env:ProgramFiles 'Engine'))
    Get-Process -Name engine, roamies -ErrorAction SilentlyContinue | Where-Object {
      $p = $_.Path; $p -and ($dirs | Where-Object { $p.StartsWith($_, [StringComparison]::OrdinalIgnoreCase) })
    } | Stop-Process -Force -ErrorAction SilentlyContinue

    Write-Host '-> installing'
    $proc = Start-Process -FilePath $setup -ArgumentList '/S' -Wait -PassThru -WindowStyle Hidden
    if ($proc.ExitCode -ne 0) { throw "the installer failed (exit code $($proc.ExitCode))" }

    $uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Engine'
    $entry = Get-ItemProperty -LiteralPath $uninstallKey -ErrorAction SilentlyContinue
    $location = if ($entry.InstallLocation) { $entry.InstallLocation.Trim('"') } else { Join-Path $env:LOCALAPPDATA 'Engine' }
    $app = Join-Path $location 'engine.exe'
    if (-not (Test-Path -LiteralPath $app -PathType Leaf)) { throw 'the installer finished, but Engine is not where it should be' }
    if ($env:ENGINE_NO_OPEN -ne '1') { Start-Process -FilePath $app }
    Write-Host "Engine is installed in $(Split-Path $app)" -ForegroundColor Green
  } catch {
    Write-Host "error: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
  } finally {
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
  }
}

