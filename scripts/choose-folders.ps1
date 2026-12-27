<#
  Chooses the folders on this computer that MindSearch may read, and mounts
  them into its container, read-only.

  Writes docker-compose.override.yml, which Docker Compose reads by itself.
  Your .env, docker-compose.yml and your files are not changed.

  Double-click choose-folders.cmd, or:
    .\scripts\choose-folders.ps1 -Paths "C:\Users\me\Documents","D:\Projects"
#>
param([string[]]$Paths, [switch]$NoStart)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$file = Join-Path $root 'docker-compose.override.yml'
$mark = '# Written by choose-folders. Run it again to change the folders.'

if ((Test-Path -LiteralPath $file) -and -not ((Get-Content -LiteralPath $file -Raw) -like "*$mark*")) {
  Write-Host "docker-compose.override.yml was written by someone else, so it is left alone."
  Write-Host "Add your folders to it by hand. docs/INSTALL.md shows how."
  exit 1
}

$chosen = New-Object System.Collections.Generic.List[string]
function Add-Folder([string]$p) {
  if ([string]::IsNullOrWhiteSpace($p)) { return }
  if (-not (Test-Path -LiteralPath $p -PathType Container)) { Write-Host "Not a folder, left out: $p"; return }
  $full = (Resolve-Path -LiteralPath $p).ProviderPath
  if ($full.Length -gt 3) { $full = $full.TrimEnd('\', '/') }
  foreach ($c in $chosen) {
    if ($c -eq $full) { return }
    if ($full.StartsWith($c.TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar)) { Write-Host "Already part of $c`: $full"; return }
  }
  $chosen.Add($full)
}

# Folders chosen earlier stay, unless this run names its own.
if (-not $Paths -and (Test-Path -LiteralPath $file)) {
  foreach ($line in Get-Content -LiteralPath $file) { if ($line -match "^\s*source: '(.*)'\s*$") { Add-Folder ($Matches[1].Replace("''", "'").Replace('$$', '$')) } }
  if ($chosen.Count) {
    Write-Host "MindSearch reads these folders now:"; $chosen | ForEach-Object { Write-Host "  $_" }
    if ((Read-Host "Keep them and add more? (Y/n)") -match '^[nN]') { $chosen.Clear() }
  }
}
if ($Paths) { $Paths | ForEach-Object { Add-Folder $_ } }
else {
  Add-Type -AssemblyName System.Windows.Forms
  do {
    $d = New-Object System.Windows.Forms.FolderBrowserDialog
    $d.Description = 'Choose a folder that MindSearch may read. It cannot change anything in it.'
    $d.ShowNewFolderButton = $false
    $owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }
    $picked = $d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK
    $owner.Dispose()
    if ($picked) { Add-Folder $d.SelectedPath; Write-Host "Chosen: $($d.SelectedPath)" }
  } while ($picked -and (Read-Host "Add another folder? (y/N)") -match '^[yY]')
}
if (-not $chosen.Count) { Write-Host "No folder chosen. Nothing was changed."; exit 0 }

$names = @{}
$mounts = foreach ($p in $chosen) {
  # The name inside the container: letters, digits, spaces and a few signs.
  $n = ([IO.Path]::GetFileName($p) -replace '[^\p{L}\p{Nd} ._-]', ' ' -replace ' +', ' ').Trim(' ', '.')
  if (-not $n) { $n = 'Drive ' + $p.Substring(0, 1).ToUpper() }
  $base = $n; $i = 2
  while ($names.ContainsKey($n.ToLowerInvariant())) { $n = "$base $i"; $i++ }
  $names[$n.ToLowerInvariant()] = $true
  [pscustomobject]@{ Source = $p; Target = "/data/folders/$n" }
}
# In YAML a quote inside quotes is doubled, and Compose wants $ doubled.
function Quoted([string]$t) { "'" + $t.Replace("'", "''").Replace('$', '$$') + "'" }
$roots = (@('/data/library') + @($mounts | ForEach-Object { $_.Target })) -join ','
$out = @($mark, 'services:', '  mindsearch:', '    environment:', "      MINDSEARCH_LIBRARY_ROOTS: $(Quoted $roots)", '    volumes:')
foreach ($m in $mounts) { $out += @('      - type: bind', "        source: $(Quoted $m.Source)", "        target: $(Quoted $m.Target)", '        read_only: true') }
[IO.File]::WriteAllText($file, (($out -join "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))
Write-Host "`nMindSearch may now read, but not change:"; $mounts | ForEach-Object { Write-Host "  $($_.Source)" }

if ($NoStart) { exit 0 }
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { Write-Host "Docker was not found. Start Docker Desktop, then run: docker compose up -d"; exit 1 }
Push-Location $root
try { docker compose up -d; $ok = $LASTEXITCODE -eq 0 } finally { Pop-Location }
if ($ok) { Write-Host "`nDone. The folders are being indexed: http://localhost:8083/indexing" } else { Write-Host "`nDocker reported a problem, see above. Is Docker Desktop running?"; exit 1 }
