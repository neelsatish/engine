// Finding apps and sites by the name the user says ("open Opera GX", "open Rusty Files", "open YouTube").
// siteFor: well-known sites said by name, which aren't installed apps, go to their web address.
// WIN_OPEN: the PowerShell behind tools.mjs winOpen. Start-Process only finds programs on PATH or in App Paths, so a
// name it can't start is looked up the way the Start menu would: Start menu and desktop shortcuts, Start apps (Store
// and per-user installs, #81) and per-user install folders (%LOCALAPPDATA%\<name>, …\Programs\<name>). Names match
// with spaces and punctuation ignored ("Rusty Files" is RustyFiles), exact first, then the start of a name ("Opera GX"
// is "Opera GX Browser"), then anywhere in one; the shortest name wins a tie ("Opera" is Opera Browser, not Opera GX).

/** A name reduced to letters and digits, lowercase: how app and site names are compared. */
export const nameKey = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

// Sites people open by name that are only sites (apps that are also sites, like Spotify or Discord, stay apps).
const SITES = {
  youtube: 'https://www.youtube.com', youtubemusic: 'https://music.youtube.com', youtubestudio: 'https://studio.youtube.com',
  google: 'https://www.google.com', gmail: 'https://mail.google.com', googlemail: 'https://mail.google.com',
  googledrive: 'https://drive.google.com', googledocs: 'https://docs.google.com', googlesheets: 'https://sheets.google.com',
  googleslides: 'https://slides.google.com', googlecalendar: 'https://calendar.google.com', googlemaps: 'https://maps.google.com',
  googletranslate: 'https://translate.google.com', googlephotos: 'https://photos.google.com', gemini: 'https://gemini.google.com',
  chatgpt: 'https://chatgpt.com', claude: 'https://claude.ai',
  reddit: 'https://www.reddit.com', twitter: 'https://x.com', facebook: 'https://www.facebook.com',
  linkedin: 'https://www.linkedin.com', tiktok: 'https://www.tiktok.com', twitch: 'https://www.twitch.tv',
  wikipedia: 'https://www.wikipedia.org', amazon: 'https://www.amazon.com', ebay: 'https://www.ebay.com',
  github: 'https://github.com', stackoverflow: 'https://stackoverflow.com', pinterest: 'https://www.pinterest.com',
  hackernews: 'https://news.ycombinator.com', outlookweb: 'https://outlook.live.com',
};

// Sites that also have a desktop app people mean when they say the name ("open Claude": the Claude app, Neel
// 2026-12-18). On Windows the app is tried first and the site is only the fallback when it isn't installed.
const APP_FIRST = new Set(['claude', 'chatgpt']);
/** Should "open <name>" try the installed app before the site? */
export const appFirst = (name) => APP_FIRST.has(nameKey(name));

/** The web address for a site said by name ("YouTube", "you tube", "Google Docs"), or null. */
export function siteFor(name) {
  return Object.hasOwn(SITES, nameKey(name)) ? SITES[nameKey(name)] : null;
}

// ENGINE_OPEN: what to open. ENGINE_OPEN_APP: the app to open it in (a link or file), by name or path.
// A failure says "Unable to find application", as macOS's open does, for the open tool's message.
export const WIN_OPEN = String.raw`
$ErrorActionPreference = 'Stop'
$t = $env:ENGINE_OPEN; $app = $env:ENGINE_OPEN_APP
function Key($s) { return ([string]$s -replace '[^\p{L}\p{N}]', '').ToLowerInvariant() }
function Find-App($n) {
  $k = Key $n
  if (-not $k) { return $null }
  $c = New-Object System.Collections.ArrayList
  $dirs = @([Environment]::GetFolderPath('StartMenu'), [Environment]::GetFolderPath('CommonStartMenu'), [Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('CommonDesktopDirectory')) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }
  foreach ($f in @(if ($dirs) { Get-ChildItem -LiteralPath $dirs -Recurse -Filter *.lnk -ErrorAction SilentlyContinue })) {
    if ($f.BaseName -notmatch 'uninstall') { [void]$c.Add(@{ Name = $f.BaseName; Lnk = $f.FullName }) }
  }
  try { foreach ($s in @(Get-StartApps -ErrorAction SilentlyContinue)) { if ($s.Name -notmatch 'uninstall') { [void]$c.Add(@{ Name = $s.Name; Id = $s.AppID }) } } } catch {}
  foreach ($root in @((Join-Path $env:LOCALAPPDATA 'Programs'), $env:LOCALAPPDATA, $env:ProgramFiles, [Environment]::GetFolderPath('ProgramFilesX86'))) {
    if (-not $root -or -not (Test-Path -LiteralPath $root)) { continue }
    foreach ($d in @(Get-ChildItem -LiteralPath $root -Directory -ErrorAction SilentlyContinue)) {
      if ((Key $d.Name) -ne $k) { continue }
      foreach ($exe in @((Join-Path $d.FullName ($d.Name + '.exe')), (Join-Path $d.FullName ('current\' + $d.Name + '.exe')), (Join-Path $d.FullName 'launcher.exe'))) {
        if (Test-Path -LiteralPath $exe) { [void]$c.Add(@{ Name = $d.Name; Exe = $exe }); break }
      }
    }
  }
  $best = $null; $bs = 0
  foreach ($x in $c) {
    $xk = Key $x.Name
    if (-not $xk) { continue }
    $s = if ($xk -eq $k) { 3 } elseif ($xk.StartsWith($k)) { 2 } elseif ($k.Length -ge 3 -and $xk.Contains($k)) { 1 } else { 0 }
    if ($s -gt $bs -or ($s -gt 0 -and $s -eq $bs -and $xk.Length -lt (Key $best.Name).Length)) { $best = $x; $bs = $s }
  }
  return $best
}
function Start-Found($a, $arg) {
  if ($a.Lnk -and $arg) {
    $l = (New-Object -ComObject WScript.Shell).CreateShortcut($a.Lnk)
    if ($l.TargetPath -match '\.exe$') { Start-Process -FilePath $l.TargetPath -ArgumentList ((@($l.Arguments, ('"' + $arg + '"')) | Where-Object { $_ }) -join ' ') -WorkingDirectory $(if ($l.WorkingDirectory) { $l.WorkingDirectory } else { Split-Path $l.TargetPath }); return }
  }
  $p = if ($a.Lnk) { $a.Lnk } elseif ($a.Exe) { $a.Exe } else { 'shell:AppsFolder\' + $a.Id }
  if ($arg) { Start-Process -FilePath $p -ArgumentList ('"' + $arg + '"') } else { Start-Process -FilePath $p }
}
function Fail($m) { [Console]::Error.WriteLine('Unable to find application: ' + $m); exit 1 }
if ($app) {
  try { Start-Process -FilePath $app -ArgumentList ('"' + $t + '"'); exit 0 } catch { $e = $_ }
  if ($app -match '[\\/:]') { Fail $e.Exception.Message }
  $a = Find-App $app
  if (-not $a) { Fail $e.Exception.Message }
  Start-Found $a $t
} else {
  try { Start-Process -FilePath $t; exit 0 } catch { $e = $_ }
  if ($t -match '[\\/:]') { Fail $e.Exception.Message }
  $a = Find-App $t
  if (-not $a) { Fail $e.Exception.Message }
  Start-Found $a ''
}
`;
/** WIN_OPEN as powershell's -EncodedCommand (UTF-16LE, base64), so no quoting of the script can break it. */
export const WIN_OPEN_ENCODED = Buffer.from(WIN_OPEN, 'utf16le').toString('base64');
