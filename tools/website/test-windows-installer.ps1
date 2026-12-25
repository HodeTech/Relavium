# Exercise the real public CLI from a disposable user profile on a Windows runner.
$ErrorActionPreference = 'Stop'
$root = Join-Path ([IO.Path]::GetTempPath()) ('Relavium install ' + [guid]::NewGuid().ToString('N'))
$installer = (Resolve-Path 'site/install.ps1').Path
$sample = (Resolve-Path 'site/hello.relavium.yaml').Path
$source = [IO.File]::ReadAllText($installer)
$expected = (Invoke-RestMethod -Uri 'https://registry.npmjs.org/relavium/latest').version
if ($expected -notmatch '^\d+\.\d+\.\d+$') { throw 'Missing latest npm release' }
$bootstrap = [IO.File]::ReadAllText((Resolve-Path 'site/install.cmd').Path)
# Exercise the downloaded CMD entry point before the new site is live.
$download = "(New-Object Net.WebClient).DownloadData('https://relavium.ai/install.ps1')"
if (-not $bootstrap.Contains($download)) { throw 'Unexpected CMD transport' }
$bootstrap = $bootstrap.Replace($download, "[IO.File]::ReadAllBytes('candidate.ps1')")
$url = 'https://relavium.ai/install.cmd'
$command = 'for %f in ("%TEMP%\relavium-%RANDOM%-%RANDOM%.cmd") do @if not exist %f (curl.exe -q -fsS https://relavium.ai/install.cmd -o %f && %f && del %f)'
if ((Get-Content -LiteralPath 'README.md') -cnotcontains $command) { throw 'CMD command drifted from README' }

# Use CMD's interactive syntax (single %), with the reviewed file in place of the live URL.
function Invoke-CmdInstall([string]$file) {
  $local = [uri]::new((Join-Path $root $file)).AbsoluteUri
  $info = [Diagnostics.ProcessStartInfo]::new()
  $info.FileName = $env:ComSpec
  $info.WorkingDirectory = $root
  $info.UseShellExecute = $false
  $info.EnvironmentVariables['TEMP'] = $root
  $info.Arguments = '/d /s /c "' + $command.Replace($url, $local) + '"'
  $process = [Diagnostics.Process]::Start($info)
  try {
    $process.WaitForExit()
    return $process.ExitCode
  } finally { $process.Dispose() }
}

$keys = 'Path','APPDATA','LOCALAPPDATA','USERPROFILE','HOME','NPM_CONFIG_IGNORE_SCRIPTS','NODE_OPTIONS'
$original = @{}
foreach ($key in $keys) { $original[$key] = [Environment]::GetEnvironmentVariable($key) }
$null = New-Item -ItemType Directory -Path $root
Push-Location $root
try {
  $env:USERPROFILE = $env:HOME = $root
  $env:APPDATA = $env:LOCALAPPDATA = $root
  $bin = Join-Path $root 'npm\relavium.cmd'
  [IO.File]::WriteAllText((Join-Path $root 'install.cmd'), $bootstrap, [Text.Encoding]::ASCII)
  if ((Invoke-CmdInstall 'missing.cmd') -eq 0) { throw 'CMD ignored a failed download' }
  Copy-Item -LiteralPath $installer -Destination 'candidate.ps1' -Force
  $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $mutex = [Threading.Mutex]::new($true, "Global\RelaviumInstaller-$sid")
  try {
    $before = & $env:ComSpec /D /C '.\install.cmd 2>&1'
    if ($LASTEXITCODE -eq 0 -or ($before -join '') -notmatch 'Another Relavium installation') {
      throw 'Competing installation was not refused'
    }
  } finally { $mutex.ReleaseMutex(); $mutex.Dispose() }
  $env:NODE_OPTIONS = '--invalid-option-for-isolation'
  & ([scriptblock]::Create($source))
  if ($env:NODE_OPTIONS -ne '--invalid-option-for-isolation') { throw 'Changed the parent environment' }
  $env:NODE_OPTIONS = $null
  $version = & $bin --version
  if ($LASTEXITCODE -ne 0 -or $version -ne $expected) { throw 'Unexpected CLI version' }
  Copy-Item -LiteralPath $sample -Destination 'sample.relavium.yaml'
  $result = & $bin run ./sample.relavium.yaml --input who=Ada --input times=3 --json
  if ($LASTEXITCODE -ne 0 -or ($result -join '') -notmatch 'Hello, Ada!') { throw 'Sample failed' }
  $run = ($result | Select-Object -Last 1 | ConvertFrom-Json).runId
  $log = & $bin logs $run --json
  if ($LASTEXITCODE -ne 0 -or ($log -join '') -notmatch 'Hello, Ada!') { throw 'History failed' }
  $first = [IO.File]::ReadAllText($bin)
  [IO.File]::WriteAllText((Join-Path $root 'candidate.ps1'), 'exit 0')
  if ((Invoke-CmdInstall 'install.cmd') -eq 0 -or [IO.File]::ReadAllText($bin) -ne $first) { throw 'CMD accepted mismatched content' }
  Copy-Item -LiteralPath $installer -Destination 'candidate.ps1' -Force
  # Exercise a real Node executable whose path cannot be stored in an ASCII batch file.
  $runtime = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
  $unicodeDir = Join-Path $root ('node ' + [char]0x0130 + [char]0x4E2D)
  $null = New-Item -ItemType Directory -Path $unicodeDir
  Copy-Item -LiteralPath $runtime -Destination $unicodeDir
  $npm = Join-Path (Split-Path $runtime) 'node_modules\npm'
  robocopy.exe $npm (Join-Path $unicodeDir 'node_modules\npm') /E /NJH /NJS /NFL /NDL /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw 'Could not stage npm under a Unicode path' }
  $env:Path = "$unicodeDir;$env:Path"
  $beforeUpdate = @(Get-ChildItem -LiteralPath $root -Filter 'relavium-*.cmd')
  if ((Invoke-CmdInstall 'install.cmd') -ne 0) { throw 'CMD update failed' }
  if ([IO.File]::ReadAllText((Join-Path $root 'install.cmd')) -ne $bootstrap -or
      @(Get-ChildItem -LiteralPath $root -Filter 'relavium-*.cmd').Count -ne $beforeUpdate.Count) {
    throw 'CMD overwrote a local file or left its successful download behind'
  }
  $launcher = [IO.File]::ReadAllText($bin)
  if (-not $launcher.Contains('%%~$PATH:N') -or $launcher -match '[^\x00-\x7F]') { throw 'Unsafe Unicode launcher' }
  $updated = & $bin --version
  if ($LASTEXITCODE -ne 0 -or $first -eq $launcher -or $updated -ne $version) { throw 'Update did not activate' }
  $log = & $bin logs $run --json
  if ($LASTEXITCODE -ne 0 -or ($log -join '') -notmatch 'Hello, Ada!') { throw 'Lost prior history' }
  $env:NPM_CONFIG_IGNORE_SCRIPTS = 'true'
  $refused = $false
  try { & ([scriptblock]::Create($source)) } catch { $refused = $true }
  if (-not $refused -or [IO.File]::ReadAllText($bin) -ne $launcher) { throw 'Policy or update failure' }
  $env:NPM_CONFIG_IGNORE_SCRIPTS = $null
  $retained = & $bin --version
  if ($LASTEXITCODE -ne 0 -or $retained -ne $version) { throw 'Failed update broke the launcher' }
  [IO.File]::WriteAllText($bin, 'another installation')
  $refused = $false
  try { & ([scriptblock]::Create($source)) } catch { $refused = $true }
  if (-not $refused -or [IO.File]::ReadAllText($bin) -ne 'another installation') { throw 'Overwrote an unrelated launcher' }
  Write-Host "Windows installation, sample, history, policy and collision checks passed for $version"
} finally {
  Pop-Location
  foreach ($key in $keys) { [Environment]::SetEnvironmentVariable($key, $original[$key]) }
  Remove-Item -LiteralPath $root -Recurse -Force
}
exit 0
