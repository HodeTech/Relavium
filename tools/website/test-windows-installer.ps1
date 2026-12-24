# Exercise the real public CLI from a disposable user profile on a Windows runner.
$ErrorActionPreference = 'Stop'
$root = Join-Path ([IO.Path]::GetTempPath()) ('Relavium install ' + [guid]::NewGuid().ToString('N'))
$installer = (Resolve-Path 'site/install.ps1').Path
$sample = (Resolve-Path 'site/hello.relavium.yaml').Path
$source = [IO.File]::ReadAllText($installer)
$bootstrap = [IO.File]::ReadAllText((Resolve-Path 'site/install.cmd').Path)
# Exercise the downloaded CMD entry point before the new site is live.
$download = "(New-Object Net.WebClient).DownloadData('https://relavium.ai/install.ps1')"
if (!$bootstrap.Contains($download)) { throw 'Unexpected CMD transport' }
$bootstrap = $bootstrap.Replace($download, "[IO.File]::ReadAllBytes('candidate.ps1')")
$keys = 'APPDATA','LOCALAPPDATA','USERPROFILE','HOME','NPM_CONFIG_IGNORE_SCRIPTS','NODE_OPTIONS'
$original = @{}
foreach ($key in $keys) { $original[$key] = [Environment]::GetEnvironmentVariable($key) }
$null = New-Item -ItemType Directory -Path $root
Push-Location $root
try {
  $env:USERPROFILE = $env:HOME = $root
  $env:APPDATA = $env:LOCALAPPDATA = $root
  $bin = Join-Path $root 'npm\relavium.cmd'
  $env:NODE_OPTIONS = '--invalid-option-for-isolation'
  & ([scriptblock]::Create($source))
  if ($env:NODE_OPTIONS -ne '--invalid-option-for-isolation') { throw 'Changed the parent environment' }
  $env:NODE_OPTIONS = $null
  $version = & $bin --version
  if ($LASTEXITCODE -ne 0 -or $version -notmatch '^\d+\.\d+\.\d+$') { throw 'Unexpected CLI version' }
  Copy-Item -LiteralPath $sample -Destination 'sample.relavium.yaml'
  $result = & $bin run ./sample.relavium.yaml --input who=Ada --input times=3 --json
  if ($LASTEXITCODE -ne 0 -or ($result -join '') -notmatch 'Hello, Ada!') { throw 'Sample failed' }
  $run = ($result | Select-Object -Last 1 | ConvertFrom-Json).runId
  $log = & $bin logs $run --json
  if ($LASTEXITCODE -ne 0 -or ($log -join '') -notmatch 'Hello, Ada!') { throw 'History failed' }
  $first = [IO.File]::ReadAllText($bin)
  [IO.File]::WriteAllText((Join-Path $root 'install.cmd'), $bootstrap, [Text.Encoding]::ASCII)
  [IO.File]::WriteAllText((Join-Path $root 'candidate.ps1'), 'exit 0')
  & .\install.cmd
  if ($LASTEXITCODE -eq 0 -or [IO.File]::ReadAllText($bin) -ne $first) { throw 'CMD accepted mismatched content' }
  Copy-Item -LiteralPath $installer -Destination 'candidate.ps1' -Force
  & .\install.cmd
  if ($LASTEXITCODE -ne 0) { throw 'CMD update failed' }
  $launcher = [IO.File]::ReadAllText($bin)
  if ($first -eq $launcher -or (& $bin --version) -ne $version) { throw 'Update did not activate' }
  $log = & $bin logs $run --json
  if ($LASTEXITCODE -ne 0 -or ($log -join '') -notmatch 'Hello, Ada!') { throw 'Lost prior history' }
  $env:NPM_CONFIG_IGNORE_SCRIPTS = 'true'
  $refused = $false
  try { & ([scriptblock]::Create($source)) } catch { $refused = $true }
  if (!$refused -or [IO.File]::ReadAllText($bin) -ne $launcher) { throw 'Policy or update failure' }
  $env:NPM_CONFIG_IGNORE_SCRIPTS = $null
  if ((& $bin --version) -ne $version) { throw 'Failed update broke the launcher' }
  [IO.File]::WriteAllText($bin, 'another installation')
  $refused = $false
  try { & ([scriptblock]::Create($source)) } catch { $refused = $true }
  if (!$refused -or [IO.File]::ReadAllText($bin) -ne 'another installation') { throw 'Overwrote an unrelated launcher' }
  Write-Host "Windows installation, sample, history, policy and collision checks passed for $version"
} finally {
  Pop-Location
  foreach ($key in $keys) { [Environment]::SetEnvironmentVariable($key, $original[$key]) }
  Remove-Item -LiteralPath $root -Recurse -Force
}
exit 0
