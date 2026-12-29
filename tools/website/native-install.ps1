# Private preview. The helper verifies the application independently.
& {
    $ErrorActionPreference = 'Stop'
    if ($env:OS -ne 'Windows_NT') { throw 'Use the macOS or Linux installer on this OS.' }
    # An emulated PowerShell process can report AMD64 on an ARM64 device.
    # Query the local processor, including when this is a 32-bit shell.
    $cpu = @(Get-CimInstance -ClassName Win32_Processor -Property Architecture -OperationTimeoutSec 10 |
        Select-Object -ExpandProperty Architecture -Unique)
    if ($cpu.Count -ne 1 -or -not [Environment]::Is64BitOperatingSystem) {
        throw 'Cannot identify a supported 64-bit Windows host. Check the installation guide.'
    }
    switch ($cpu[0]) {
        9 { $target = 'x86_64-pc-windows-msvc' }
        12 { $target = 'aarch64-pc-windows-msvc' }
        default { throw 'Relavium needs 64-bit Windows on x64 or ARM64.' }
    }
    $publisher = $null
    switch ($target) {
# @PINS@
        default { throw 'No approved build for this platform. See the installation guide.' }
    }
    $user = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
    if ($user.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Open a terminal without administrator privileges and run setup again.'
    }
    $url = "@DOWNLOADS@/targets/$hash.relavium-installer-1-$target.exe"
    $name = 'relavium-' + [Guid]::NewGuid().ToString('N') + '.exe'
    $file = [IO.Path]::Combine([IO.Path]::GetTempPath(), $name)
    $output = [IO.File]::Open($file, 'CreateNew', 'Write', 'None')
    try {
        try {
            Add-Type -AssemblyName System.Net.Http
            $handler = [Net.Http.HttpClientHandler]::new()
            $handler.AllowAutoRedirect = $false
            $client = [Net.Http.HttpClient]::new($handler)
            try {
                # Default GetAsync completion includes the body. Cap the whole
                # transfer, including chunked responses and slow partial reads.
                $client.MaxResponseContentBufferSize = $size
                $client.Timeout = [TimeSpan]::FromSeconds(180)
                $reply = $client.GetAsync($url).GetAwaiter().GetResult()
                try {
                    if ([int]$reply.StatusCode -ne 200) { throw 'Unexpected installer response.' }
                    $bytes = $reply.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()
                    if ($bytes.Length -ne $size) { throw 'Unexpected installer length.' }
                    $output.Write($bytes, 0, $size)
                } finally { $reply.Dispose() }
            } finally { $client.Dispose() }
        } catch {
            throw 'Installer download failed. Check your connection or use an offline kit.'
        } finally { $output.Dispose() }
        $inputFile = [IO.File]::Open($file, 'Open', 'Read', 'Read')
        try {
            if ($inputFile.Length -ne $size -or (Get-FileHash -InputStream $inputFile -Algorithm SHA256).Hash -ne $hash) {
                throw 'Verification failed. Get a fresh installer from the official site.'
            }
            if ($publisher) {
                $signature = Microsoft.PowerShell.Security\Get-AuthenticodeSignature -LiteralPath $file
                if ($signature.Status -ne 'Valid' -or $signature.SignatureType -ne 'Authenticode' -or
                    $null -eq $signature.TimeStamperCertificate -or $null -eq $signature.SignerCertificate) {
                    throw 'Cannot verify the signed Relavium installer.'
                }
                $sha = [Security.Cryptography.SHA256]::Create()
                try {
                    $actual = [BitConverter]::ToString($sha.ComputeHash($signature.SignerCertificate.RawData)).Replace('-', '')
                    if ($actual -ne $publisher) { throw 'Unexpected Relavium publisher.' }
                } finally { $sha.Dispose() }
            }
            & $file setup
            if ($LASTEXITCODE -ne 0) { throw 'Relavium setup did not finish.' }
        } finally { $inputFile.Dispose() }
    } finally { [IO.File]::Delete($file) }
}
