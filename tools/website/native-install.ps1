# Private preview. The helper verifies the application independently.
& {
    $ErrorActionPreference = 'Stop'
    if ($env:OS -ne 'Windows_NT') { throw 'Use the macOS or Linux installer on this OS.' }
    $cpu = $env:PROCESSOR_ARCHITEW6432
    if (-not $cpu) { $cpu = $env:PROCESSOR_ARCHITECTURE }
    switch ($cpu) {
        'AMD64' { $target = 'x86_64-pc-windows-msvc' }
        'ARM64' { $target = 'aarch64-pc-windows-msvc' }
        default { throw 'Relavium needs 64-bit Windows on x64 or ARM64.' }
    }
    switch ($target) {
@PINS@
        default { throw 'No approved build for this platform. See the installation guide.' }
    }
    $user = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
    if ($user.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Open a terminal without administrator privileges and run setup again.'
    }
    $url = "https://downloads.rehearsal.invalid/targets/$hash.relavium-installer-1-$target.exe"
    $name = 'relavium-' + [Guid]::NewGuid().ToString('N') + '.exe'
    $file = [IO.Path]::Combine([IO.Path]::GetTempPath(), $name)
    $output = [IO.File]::Open($file, 'CreateNew', 'Write', 'None')
    try {
        try {
            $request = [Net.WebRequest]::Create($url)
            $request.AllowAutoRedirect = $false
            $request.Timeout = 30000
            $request.ReadWriteTimeout = 30000
            $reply = $request.GetResponse()
            try {
                if ([int]$reply.StatusCode -ne 200 -or $reply.ContentLength -ne $size) {
                    throw 'Unexpected installer response. Download the installer again.'
                }
                $stream = $reply.GetResponseStream()
                $block = [byte[]]::new(65536)
                while (($count = $stream.Read($block, 0, $block.Length)) -gt 0) {
                    if ($output.Length + $count -gt $size) { throw 'Unexpected installer length.' }
                    $output.Write($block, 0, $count)
                }
            } finally { $reply.Dispose() }
        } catch {
            throw 'Installer download failed. Check your connection or use an offline kit.'
        } finally { $output.Dispose() }
        $inputFile = [IO.File]::Open($file, 'Open', 'Read', 'Read')
        try {
            if ($inputFile.Length -ne $size -or (Get-FileHash -InputStream $inputFile -Algorithm SHA256).Hash -ne $hash) {
                throw 'Verification failed. Get a fresh installer from the official site.'
            }
            & $file setup
            if ($LASTEXITCODE -ne 0) { throw 'Relavium setup did not finish.' }
        } finally { $inputFile.Dispose() }
    } finally { [IO.File]::Delete($file) }
}
