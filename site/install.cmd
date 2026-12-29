@echo off
setlocal DisableDelayedExpansion
rem Download the matching PowerShell installer and check its exact bytes before execution.
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $data=(New-Object Net.WebClient).DownloadData('https://relavium.ai/install.ps1'); $hash=[BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($data)).Replace('-',''); if ($hash -ne '7c5b1c02d3d22e949e2259785c059b64ea7ba9d8929d52ce98fd27106de2401f') { throw 'Installer changed. Download install.cmd again from https://relavium.ai/' }; & ([ScriptBlock]::Create([Text.Encoding]::UTF8.GetString($data)))"
exit /b %errorlevel%
